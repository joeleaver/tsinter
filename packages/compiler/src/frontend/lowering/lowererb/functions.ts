/* Lowerer part: functions: parameter shapes, completed and undefined arguments,
 * unassigned slots, return types, deferred lowering, signatures, and the
 * generic functions' monomorphization.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { checkerPanicDiag, isCheckerPanic } from "../../../diagnostics/registry/process.js";
import {
  type IrExpr,
  type IrFunction,
  type IrType,
  type SrcLoc,
  JSVAL,
  UNDEFINED_T,
  typeKey,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import {
  ParamShape,
  paramShape,
  paramShapes,
  checkDefaultParamBodyType,
  completeArgs,
  wrappedUndefined,
  undefinedArgFor,
} from "../calls/params.js";
import {
  GenericFnInfo,
  GenericInstance,
  genericFnOf,
  lowerGenericCall,
  withInstanceDepth,
} from "../calls/generic-instances.js";
import {
  bodyReturnType,
  declaredReturnType,
  collectSignature,
  collectSignatureInner,
  collectGenericSignature,
} from "../calls/signatures.js";
import { lowerGenericFnValue, lowerGenericInstance } from "../calls/generic-bodies.js";
import { inferTypeParamBindings } from "../calls/generic-bindings.js";
import { admitFunctionValue } from "../fn-value-arity.js";
import { PoisonError } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwFunctionsPart = {
  /* ── functions ────────────────────────────────────────────────────── */

  /** The union without `t`'s undefined arm (unchanged when there is none, or
   * when `t` isn't a union). The body-facing type of a defaulted parameter:
   * tsc types uses of `x: string | undefined = "hi"` as plain `string` inside
   * the body — the default removes exactly the undefined possibility. */
  stripUndefinedArm(t: IrType): IrType {
    if (t.kind !== "union") return t;
    const def = this.unions.get(t.unionId);
    if (!def || !def.arms.some((a) => a.kind === "undefinedT")) return t;
    const rest = def.arms.filter((a) => a.kind !== "undefinedT");
    if (rest.length === 1) return rest[0]!;
    // Removing an arm keeps canonical (typeKey-sorted) order.
    return { kind: "union", unionId: this.unions.intern(rest) };
  },

  /** The interned `T | undefined` union over a non-union arm type — the ABI
   * type of a defaulted parameter, and the result type of lookups that may
   * miss (process.env reads). "undefined" sorts last among all arm typeKeys,
   * so the sorted pair is always [t, undefined]. */
  withUndefinedArm(t: IrType): IrType {
    if (t.kind === "jsval" || t.kind === "dyn") return t;
    const arms = [t, UNDEFINED_T].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    return { kind: "union", unionId: this.unions.intern(arms) };
  },

  paramShape(param: ts.ParameterDeclaration): ParamShape {
    return paramShape(this, param);
  },

  checkDefaultParamBodyType(param: ts.ParameterDeclaration, bodyType: IrType): void {
    return checkDefaultParamBodyType(this, param, bodyType);
  },

  paramShapes(params: readonly ts.ParameterDeclaration[]): ParamShape[] {
    return paramShapes(this, params);
  },

  completeArgs(argNodes: readonly ts.Expression[],
    shapes: readonly ParamShape[],
    loc: SrcLoc,
    blame: ts.Node,): IrExpr[] {
    return completeArgs(this, argNodes, shapes, loc, blame);
  },

  wrappedUndefined(type: IrType, loc: SrcLoc): IrExpr | null {
    return wrappedUndefined(this, type, loc);
  },

  /** The entry value of a binding JS initializes to `undefined` (an
   * initializer-less declaration, a hoisted `var` before its statement):
   * undefined-armed unions hold the interned undefined arm, and 'any'
   * slots hold the ENGINE's undefined — tsc's definite-assignment
   * analysis never guards `any` reads, so a jsval slot IS readable before
   * any assignment and must never stay a C-level NULL (a validated exit
   * or engine op on NULL is memory-unsafe, not a TypeError). Null for
   * every other type: a union's undefined is the backend's to give
   * (unassignedGlobalInit), the rest start as null, their undefined. */
  unassignedSlotInit(type: IrType, loc: SrcLoc): IrExpr | null {
    if (type.kind === "jsval") {
      return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
    }
    // GH #255: on the WasmGC lanes a number or boolean binding with no
    // initializer (`let n!: number`, `var b: boolean`, one a closure reads
    // before the write) starts as its slot's undefined, as in Node — not
    // the zero value 0 / false. (Every other ref-typed slot but a
    // union's starts null, which is already its undefined; S119.)
    if (type.kind === "f64" || type.kind === "bool") return { kind: "slotUndef", type, loc };
    return this.wrappedUndefined(type, loc);
  },

  /** What a module variable without an initializer starts as, or null where
   * its slot's null already is that undefined. A union with no undefined arm
   * holds its undefined too (S119); as a local, one is given it by the
   * backend, where it can be read first (wasm/unassigned-unions.ts). */
  unassignedGlobalInit(type: IrType, loc: SrcLoc): IrExpr | null {
    return this.unassignedSlotInit(type, loc) ?? (type.kind === "union" ? { kind: "slotUndef", type, loc } : null);
  },

  undefinedArgFor(type: IrType, loc: SrcLoc, blame: ts.Node): IrExpr {
    return undefinedArgFor(this, type, loc, blame);
  },

  admitFunctionValue(blame: ts.Node,
    contextual: ts.Expression | null,
    shapes: readonly ParamShape[],
    funcType: IrType,): void {
    return admitFunctionValue(this, blame, contextual, shapes, funcType);
  },

  bodyReturnType(isAsync: boolean, declared: IrType): IrType {
    return bodyReturnType(this, isAsync, declared);
  },

  genBodyReturnType(declared: IrType): IrType {
    return declared.kind === "generator" ? declared.retT : declared;
  },

  declaredReturnType(decl: ts.SignatureDeclaration, blame: ts.Node): IrType {
    return declaredReturnType(this, decl, blame);
  },

  /** Runs one declaration's collection with diagnostics captured: on
   * poison, they DEFER under the declaration's symbol instead of failing
   * the build — an unreached broken declaration costs nothing; the first
   * reference flushes them (flushDeferred). A declaration with no name
   * symbol reports eagerly (nothing could ever reference it). */
  collectDeferring(symbolOf: () => ts.Symbol | undefined, collect: () => void): ts.Symbol | null {
    const sink: ScrDiagnostic[] = [];
    this.diagSink = sink;
    try {
      collect();
      return null;
    } catch (e) {
      this.diagSink = null;
      const symbol = (() => {
        // symbolOf queries the checker too — a second panic must not
        // escape the fence that is handling the first.
        try {
          return symbolOf() ?? null;
        } catch {
          return null;
        }
      })();
      // An upstream tsgo panic reached through this declaration's queries
      // (the 1e999 JSON-marshal signature crossed collectSignature): the
      // declaration poisons under a source-anchored diagnostic, deferred
      // like any collection fence — never a crashed CLI.
      if (isCheckerPanic(e)) {
        const decl = symbol ? this.checker.declarationsOf(symbol)[0] : undefined;
        sink.push(checkerPanicDiag(
          e.message.split("\n", 1)[0]!,
          decl ? locOf(decl) : { file: this.entry.fileName, start: 0, end: 0 },
        ));
      } else if (!(e instanceof PoisonError)) {
        throw e;
      }
      if (!symbol) {
        for (const d of sink) this.pushDiag(d);
        return null;
      }
      const list = this.deferredDiags.get(symbol) ?? [];
      list.push(...sink);
      this.deferredDiags.set(symbol, list);
      return symbol;
    } finally {
      this.diagSink = null;
    }
  },

  /** Pushes a symbol's deferred collection diagnostics: lowering resolved
   * a reference to it, so the declaration is part of what the entry runs.
   * The reference site then proceeds exactly as before (its own rejection
   * may follow) — reached-but-broken declarations report the same set of
   * diagnostics the eager collector historically produced. */
  flushDeferred(symbol: ts.Symbol): void {
    if (this.collecting) return;
    const diags = this.deferredDiags.get(symbol);
    if (!diags) return;
    this.deferredDiags.delete(symbol);
    if (this.alreadyFlushed.has(symbol)) return; // the emit pass reported these
    this.flushedSymbols.add(symbol);
    for (const d of diags) this.pushDiag(d);
  },

  flushDeferredClass(className: string): void {
    const symbol = this.deferredClassByName.get(className);
    if (symbol) this.flushDeferred(symbol);
  },

  collectSignature(decl: ts.FunctionDeclaration): void {
    return collectSignature(this, decl);
  },

  collectSignatureInner(decl: ts.FunctionDeclaration): void {
    return collectSignatureInner(this, decl);
  },

  /* ── generic functions (monomorphization) ─────────────────────────── */

  collectGenericSignature(decl: ts.FunctionDeclaration): void {
    return collectGenericSignature(this, decl);
  },

  genericFnOf(ident: ts.Identifier): GenericFnInfo | null {
    return genericFnOf(this, ident);
  },

  lowerGenericCall(expr: ts.CallExpression, info: GenericFnInfo): IrExpr {
    return lowerGenericCall(this, expr, info);
  },

  lowerGenericFnValue(ref: ts.Expression, info: GenericFnInfo): IrExpr {
    return lowerGenericFnValue(this, ref, info);
  },

  inferTypeParamBindings(expr: ts.CallExpression,
    info: GenericFnInfo,
    rsig: ts.Signature,
    tsBindings?: Map<ts.Symbol, ts.Type>,): Map<ts.Symbol, IrType> {
    return inferTypeParamBindings(this, expr, info, rsig, tsBindings);
  },

  lowerGenericInstance(info: GenericFnInfo, inst: GenericInstance): IrFunction {
    return withInstanceDepth(info, inst, () => lowerGenericInstance(this, info, inst));
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    stripUndefinedArm: (typeof lwFunctionsPart)["stripUndefinedArm"];
    withUndefinedArm: (typeof lwFunctionsPart)["withUndefinedArm"];
    paramShape: (typeof lwFunctionsPart)["paramShape"];
    checkDefaultParamBodyType: (typeof lwFunctionsPart)["checkDefaultParamBodyType"];
    paramShapes: (typeof lwFunctionsPart)["paramShapes"];
    completeArgs: (typeof lwFunctionsPart)["completeArgs"];
    wrappedUndefined: (typeof lwFunctionsPart)["wrappedUndefined"];
    unassignedSlotInit: (typeof lwFunctionsPart)["unassignedSlotInit"];
    unassignedGlobalInit: (typeof lwFunctionsPart)["unassignedGlobalInit"];
    undefinedArgFor: (typeof lwFunctionsPart)["undefinedArgFor"];
    admitFunctionValue: (typeof lwFunctionsPart)["admitFunctionValue"];
    bodyReturnType: (typeof lwFunctionsPart)["bodyReturnType"];
    genBodyReturnType: (typeof lwFunctionsPart)["genBodyReturnType"];
    declaredReturnType: (typeof lwFunctionsPart)["declaredReturnType"];
    collectDeferring: (typeof lwFunctionsPart)["collectDeferring"];
    flushDeferred: (typeof lwFunctionsPart)["flushDeferred"];
    flushDeferredClass: (typeof lwFunctionsPart)["flushDeferredClass"];
    collectSignature: (typeof lwFunctionsPart)["collectSignature"];
    collectSignatureInner: (typeof lwFunctionsPart)["collectSignatureInner"];
    collectGenericSignature: (typeof lwFunctionsPart)["collectGenericSignature"];
    genericFnOf: (typeof lwFunctionsPart)["genericFnOf"];
    lowerGenericCall: (typeof lwFunctionsPart)["lowerGenericCall"];
    lowerGenericFnValue: (typeof lwFunctionsPart)["lowerGenericFnValue"];
    inferTypeParamBindings: (typeof lwFunctionsPart)["inferTypeParamBindings"];
    lowerGenericInstance: (typeof lwFunctionsPart)["lowerGenericInstance"];
  }
}
