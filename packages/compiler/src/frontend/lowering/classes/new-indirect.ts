/* `new` through an indirect callee: a namespace or module member, or a
 * class value (classes/new.ts's lowerNew dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { IrExpr, RUNTIME_EMITTER_CLASS, SrcLoc } from "../../../ir/nodes.js";
import { isCjsJsFile, isModuleExportsAccess } from "../../program.js";
import { lowerStreamNew } from "../stream/construct.js";
import { ambientNsRootOf, ambientUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { v8Callee } from "../calls/call-printer.js";
import { fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { builtinStreamInfoOf } from "./builtin-bases.js";
import { propertyAssignedClassInfoOf } from "./class-expressions.js";
import type { ClassInfo } from "./class-info.js";
import { lowerProgramClassNew } from "./construct.js";
import type { NewThroughMember } from "./new-callee.js";

/** What `new x(...)` does where the class `x` is missing. */
function notAConstructor(expr: ts.NewExpression): Extract<IrExpr, { kind: "newValue" }>["missing"] {
  const callee = v8Callee(expr.expression);
  return callee === null
    ? { stop: "new of a class value holding undefined (Node throws a catchable TypeError naming the source, which this tier does not spell here — SEMANTICS.md S119 (a))" }
    : { text: `${callee} is not a constructor` };
}

// `new a.B(...)` through a member: a builtin emitter or stream class reached
// through its module namespace, a user namespace's class, an ambient
// namespace's undefined read, or a CommonJS export member's class value.
// Undefined when none of those applies.
export function lowerNewThroughMember(L: Lowerer, expr: NewThroughMember, loc: SrcLoc): IrExpr | undefined {
  const memberSym = L.checker.getSymbolAtLocation(expr.expression.name);
  const resolved =
    memberSym && memberSym.flags & ts.SymbolFlags.Alias
      ? L.checker.getAliasedSymbol(memberSym)
      : memberSym;
  const emitterInfo = L.builtinEmitterInfoOf(resolved);
  if (emitterInfo) {
    if ((expr.arguments ?? []).length > 0) {
      L.unsupported("SC1090", expr.arguments![0]!, "EventEmitter constructor options ('captureRejections')");
    }
    return {
      kind: "libCall",
      fn: "emitter.new",
      args: [],
      type: { kind: "object", className: RUNTIME_EMITTER_CLASS },
      loc,
    };
  }
  // `new stream.Readable({...})` — the namespace-member (and CJS
  // `require('stream').Readable`) construction form.
  const streamInfoNs = builtinStreamInfoOf(L, resolved);
  if (streamInfoNs) return lowerStreamNew(L, expr, streamInfoNs);
  // `new N.C(...)` / `new a.Point(...)` — construction through a
  // USER namespace qualifier (import= alias chains included): the
  // member resolves to the registered program class, guarded by the
  // namespace source-order fences (namespaces/order-fences.ts).
  if (!expr.expression.questionDotToken && nsMemberIdentOf(L, expr.expression)) {
    if (memberSym) fenceEarlyNsMemberRef(L, expr.expression, memberSym);
    // resolveValueSymbol (not the bare alias chase): the reference
    // must flush deferred collection diagnostics like any other.
    const classSym = L.resolveValueSymbol(expr.expression.name);
    const info = classSym ? L.classBySymbol.get(classSym) : undefined;
    // Qualified spellings of a rebindable decorated class (an import=
    // alias chain landing on it) cannot construct the declaration
    // directly — the decoration result decides. The bare-name path
    // routes through the class VALUE; the qualified one fences.
    if (info?.classDecorators?.valueGlobalId !== undefined) {
      L.unsupported(
        "SC1090",
        expr,
        "constructing a decorated class through a qualified name (a replacing decorator rebinds the class name — construct through the bare name)",
      );
    }
    if (info) return lowerProgramClassNew(L, expr, info, loc);
    L.unsupported(
      "SC1090",
      expr,
      `constructing '${expr.expression.name.text}' (a namespace member with no class lowering)`,
    );
  }
  // `new B.C()` where B is an AMBIENT namespace (fundule merges
  // included): Node evaluates the callee first and throws
  // ReferenceError before any argument runs — undefRead reproduces it
  // exactly.
  if (!expr.expression.questionDotToken) {
    const ambientRoot = ambientNsRootOf(L, expr.expression.expression);
    if (ambientRoot !== null) {
      const t = ambientUndefReadType(L, expr);
      if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
    }
  }
  // Construction through a CJS export member tsgo types `any`
  // (expando members — `new module.exports.Sub()` / `new
  // exports.Sub()` in-file, `new C.Sub()` through the require
  // binding): the member IS its pre-registered export global —
  // construction dispatches through the class VALUE, the classval
  // path's newValue with the global as the callee. Resolution is the
  // member-export symbol's; the class collects on demand (a body
  // lowering ahead of the assignment statement).
  if (
    !expr.expression.questionDotToken &&
    ((isCjsJsFile(expr.getSourceFile()) &&
      (isModuleExportsAccess(expr.expression.expression) ||
        (ts.isIdentifier(expr.expression.expression) &&
          expr.expression.expression.text === "exports" &&
          !L.peekLocal(expr.expression.expression) &&
          !L.globalOf(expr.expression.expression)))) ||
      L.cjsLocalModuleBindingOf(expr.expression.expression))
  ) {
    // Candidate symbols for the export global: the member symbol as
    // spelled, its alias-chased resolution (resolveValueSymbol carries
    // the dep-module fallback tsgo needs at member-use sites), and the
    // in-file module-export symbol.
    const candidates = [
      memberSym,
      resolved,
      L.resolveValueSymbol(expr.expression.name) ?? undefined,
      L.cjsModuleExportSymbol(expr.getSourceFile(), expr.expression.name.text),
    ];
    const exportSym = candidates.find((s) => s !== undefined);
    const g = candidates
      .map((s) => (s ? L.globalsBySymbol.get(s) : undefined))
      .find((x) => x !== undefined);
    if (g && g.type.kind === "classval") {
      const info =
        L.classes.get(g.type.className) ??
        propertyAssignedClassInfoOf(L, exportSym) ??
        L.classes.get(g.type.className);
      if (info && !info.generic) {
        L.noteEdge(`%${info.def.name}.constructor`);
        const below = (c: ClassInfo): void => {
          for (const s of c.subclasses) {
            L.noteEdge(`%${s.def.name}.constructor`);
            below(s);
          }
        };
        below(info);
        const callee: IrExpr = { kind: "varRef", localId: g.id, type: g.type, loc };
        const args = L.completeArgs(expr.arguments ?? [], info.ctorParams, loc, expr);
        return {
          kind: "newValue",
          callee,
          args,
          missing: notAConstructor(expr),
          type: { kind: "object", className: info.def.name },
          loc,
        };
      }
    }
  }
  return undefined;
}

// `new X(...)` through a class VALUE (a classval-typed binding, array
// element, map read, param): the newValue dispatch through the class
// object's construct thunk. Arguments complete against the STATIC
// class's one constructor signature — exact for every value legally
// in the slot (the classval widening rule pins the ABI). tsc typed
// the site against the slot's construct signature; a UNION-typed
// callee (unannotated heterogeneous registries) keeps a pointed
// fence — annotate the slot with the common constructor type.
export function lowerClassValueNew(L: Lowerer, expr: ts.NewExpression, loc: SrcLoc): IrExpr | undefined {
  const calleeT = L.mapTypeOf(L.typeOf(expr.expression));
  if (calleeT?.kind === "classval") {
    let info = L.classes.get(calleeT.className);
    if (!info && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name)) {
      // A property-assigned class expression not collected yet (this
      // body lowers ahead of the assignment statement — hoisted
      // functions): collect it on demand and retry, keeping the
      // dynamic newValue dispatch below (the runtime field value
      // decides, exactly Node under reassignment-through-aliases).
      propertyAssignedClassInfoOf(L, L.checker.getSymbolAtLocation(expr.expression.name));
      info = L.classes.get(calleeT.className);
    }
    if (!info) {
      // The TYPE world names a class the lowering never registered —
      // a fenced class expression, an abstract/deferred declaration:
      // flush its own diagnostics (they tell the real story) and
      // poison this construction site, never an ICE.
      L.flushDeferredClass(calleeT.className);
      L.unsupported(
        "SC1090",
        expr,
        "constructing through a class value whose class has no lowering (the class declaration itself was rejected — see its own diagnostic)",
      );
    }
    // A classval of a generic FAMILY (`new () => Box<any>` slots): no
    // single constructor ABI exists to complete against. No producer
    // can fill such a slot (family values and widenings both fence),
    // so the construction site is the honest place to name it.
    if (info.generic) {
      L.unsupported(
        "SC1090",
        expr,
        "constructing through a class value of an uninstantiated generic type (annotate the slot with a concrete instantiation — e.g. 'new (v: number) => Box<number>')",
      );
    }
    const callee = L.lowerExpr(expr.expression);
    if (callee.type.kind !== "classval") L.badType(expr.expression, L.typeOf(expr.expression));
    L.noteEdge(`%${info.def.name}.constructor`);
    // Every constructor a value in this slot can dispatch to is a
    // descendant's — mark them reachable like a virtual edge.
    const below = (c: ClassInfo): void => {
      for (const s of c.subclasses) {
        L.noteEdge(`%${s.def.name}.constructor`);
        below(s);
      }
    };
    below(info);
    const args = L.completeArgs(expr.arguments ?? [], info.ctorParams, loc, expr);
    return {
      kind: "newValue",
      callee,
      args,
      missing: notAConstructor(expr),
      type: { kind: "object", className: info.def.name },
      loc,
    };
  }
  if (calleeT?.kind === "union") {
    const def = L.unions.get(calleeT.unionId);
    if (def?.arms.some((a) => a.kind === "classval")) {
      L.unsupported(
        "SC1090",
        expr,
        "constructing through a union of class values (annotate the slot with the common constructor type — e.g. `new () => Base` — or narrow first)",
      );
    }
  }
  return undefined;
}
