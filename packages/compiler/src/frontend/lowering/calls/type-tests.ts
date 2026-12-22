/* Type-test calls: Array.isArray, ArrayBuffer.isView, and inlined
 * type-guard predicates over a caught value. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, BYTES_U8, DYN, IrExpr, IrLocal, IrType, SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { holdGetterRead } from "../exprs/operands.js";
import { isArrayKind } from "../isarray-narrowing.js";
import { streamTextTest, unlessStreamText } from "../stream/text-buffer.js";

/** `Array.isArray(v)` — a real runtime test on `unknown` values (the checked-dynamic tree's
 * array kind: dyn arrays answer true, bytes/objects/scalars false — exactly
 * JS, Uint8Array included), a compile-time constant on statically-typed
 * ones (an `T[]` value IS an array, and so is a tuple, a record here; every other static kind is not; folded
 * only over side-effect-free reads, the `in`-operator discipline; unions
 * fence with the narrow-first hint). Null when the callee isn't THE
 * stdlib Array.isArray, so the chain keeps trying. */
  export function lowerArrayIsArrayCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (L.stdlibGlobalMember(access, "Array") !== "isArray") return null;
    if (call.arguments.length !== 1) return null; // the stdlib chokepoint fences
    const argNode = call.arguments[0]!;
    const loc = locOf(call);
    return holdGetterRead(L, L.lowerExpr(argNode), loc, (arg) => isArrayTest(L, call, argNode, arg, loc));
  }

/** lowerArrayIsArrayCall's test of the lowered argument `arg`. */
  function isArrayTest(L: Lowerer, call: ts.CallExpression, argNode: ts.Expression, arg: IrExpr, loc: SrcLoc): IrExpr | null {
    if (arg.type.kind === "dyn") {
      return { kind: "dynTest", test: "array", value: arg, type: BOOL, loc };
    }
    // An island value (an `any[]` IS the island array — SEMANTICS.md
    // S014's unit-H amendment): the engine's own answer through the
    // by-reference jsval→dyn wrap (Array.isArray engine-side natively).
    if (arg.type.kind === "jsval") {
      return { kind: "dynTest", test: "array", value: { kind: "dynFromJsval", value: arg, type: DYN, loc }, type: BOOL, loc };
    }
    if (arg.type.kind === "union") {
      // A union answers by its RUNTIME TAG: true iff the active arm is an
      // array kind, a tuple among them (bytes arms answer false — Array.isArray(new Uint8Array)
      // is false in JS too). One array arm compiles to the plain tag test
      // (`Array.isArray(tlds)` on `string | readonly string[]` — the
      // narrowing test tsc's control flow then builds on); several array
      // arms OR their tag tests, and zero arms fold to false — both only
      // over side-effect-free reads (the operand re-evaluates/drops, the
      // `in`-operator fold discipline). dyn/caught/jsval arms have no
      // static tag answer and keep the narrow-first fence.
      const def = L.unions.get(arg.type.unionId);
      const opaque = !def || def.arms.some((a) => a.kind === "dyn" || a.kind === "caught" || a.kind === "jsval");
      const arrayTags = def ? def.arms.flatMap((a, i) => (isArrayKind(L, a) ? [i] : [])) : [];
      const freeRead = arg.kind === "varRef" || arg.kind === "recordGet" || arg.kind === "fieldGet";
      if (!opaque && arrayTags.length === 1) {
        return { kind: "unionIsTag", unionId: arg.type.unionId, tag: arrayTags[0]!, negated: false, value: arg, type: BOOL, loc };
      }
      if (!opaque && freeRead && arrayTags.length === 0) {
        return { kind: "boolLit", value: false, type: BOOL, loc };
      }
      if (!opaque && freeRead && arrayTags.length > 1) {
        return arrayTags
          .map((tag): IrExpr => ({ kind: "unionIsTag", unionId: (arg.type as { unionId: string }).unionId, tag, negated: false, value: arg, type: BOOL, loc }))
          .reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
      }
      L.unsupported(
        "SC1090",
        argNode,
        `Array.isArray on '${L.fmt(arg.type)}' values (narrow first: check a discriminant field, or compare with '!== undefined'/'!== null' for unit arms)`,
      );
    }
    if (arg.type.kind === "caught") return null;
    // GH #101 (SEMANTICS.md S119): an array slot holding undefined is no
    // array — the test is on the value, evaluated once.
    const isArray = isArrayKind(L, arg.type);
    if (isArray && mayHoldSlotUndef(arg)) return isUndefExpr(arg, true, loc);
    if (arg.kind === "varRef" || arg.kind === "recordGet" || arg.kind === "fieldGet") {
      return { kind: "boolLit", value: isArray, type: BOOL, loc };
    }
    L.unsupported(
      "SC1090",
      call,
      "statically-decided Array.isArray on computed arguments (bind the value to a variable first)",
    );
  }

/** `ArrayBuffer.isView(v)` on the WasmGC lanes (docs/design/
 * arraybuffer.md step 2): true for a typed array, Buffer or DataView (one
 * bytes representation), false for an ArrayBuffer and every other static
 * kind; a union answers by its runtime tag (staticKindTest). */
  export function lowerArrayBufferIsViewCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken || !L.sharedDynamic) return null;
    if (L.stdlibGlobalMember(access, "ArrayBuffer") !== "isView") return null;
    if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) return null;
    const argNode = call.arguments[0]!;
    const arg = L.lowerExpr(argNode);
    // A dynamic ('any'/'unknown') value: the checked-dynamic tree's bytes
    // kind or a dynamic typed array of any element kind (an ArrayBuffer
    // never enters it — that crossing refuses). An
    // island value reads through the by-reference jsval→dyn wrap (the
    // Array.isArray rule).
    if (arg.type.kind === "dyn") return { kind: "dynTest", test: "view", value: arg, type: BOOL, loc: locOf(call) };
    if (arg.type.kind === "jsval") {
      const loc = locOf(call);
      return { kind: "dynTest", test: "view", value: { kind: "dynFromJsval", value: arg, type: DYN, loc }, type: BOOL, loc };
    }
    return staticKindTest(L, arg, argNode, (t) => t.kind === "bytes", "ArrayBuffer.isView", locOf(call));
  }

/** A test answered by the operand's STATIC kind (`pred` over each kind):
 * a union by its runtime tag — one matching arm the plain tag test,
 * several OR'd, none false (over side-effect-free reads, the
 * Array.isArray discipline); a plain value folds over a side-effect-free
 * read (a slot that may hold undefined answers false then). Opaque
 * operands (dyn, jsval, caught arms) refuse with the narrow-first hint. */
  export function staticKindTest(L: Lowerer, value: IrExpr, argNode: ts.Node,
    pred: (t: IrType) => boolean, what: string, loc: SrcLoc,): IrExpr {
    const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
    if (pred(BYTES_U8) && streamTextTest(L, value, loc) !== null) {
      return unlessStreamText(L, value, loc, () => no, (arg) => staticKindOf(L, arg, argNode, pred, what, loc));
    }
    return holdGetterRead(L, value, loc, (arg) => staticKindOf(L, arg, argNode, pred, what, loc));
  }

  function staticKindOf(L: Lowerer, arg: IrExpr, argNode: ts.Node,
    pred: (t: IrType) => boolean, what: string, loc: SrcLoc,): IrExpr {
    const freeRead = arg.kind === "varRef" || arg.kind === "recordGet" || arg.kind === "fieldGet";
    const opaqueKind = (t: IrType): boolean => t.kind === "dyn" || t.kind === "caught" || t.kind === "jsval";
    if (arg.type.kind === "union") {
      const unionId = arg.type.unionId;
      const def = L.unions.get(unionId);
      const opaque = !def || def.arms.some(opaqueKind);
      const tags = def ? def.arms.flatMap((a, i) => (pred(a) ? [i] : [])) : [];
      if (!opaque && tags.length === 1) {
        return { kind: "unionIsTag", unionId, tag: tags[0]!, negated: false, value: arg, type: BOOL, loc };
      }
      if (!opaque && freeRead && tags.length === 0) return { kind: "boolLit", value: false, type: BOOL, loc };
      if (!opaque && freeRead) {
        return tags
          .map((tag): IrExpr => ({ kind: "unionIsTag", unionId, tag, negated: false, value: arg, type: BOOL, loc }))
          .reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
      }
      L.unsupported("SC1090", argNode, `${what} on '${L.fmt(arg.type)}' values (narrow first, or bind the value to a variable)`);
    }
    if (opaqueKind(arg.type)) {
      L.unsupported("SC1090", argNode, `${what} on '${L.fmt(arg.type)}' values (narrow first)`);
    }
    const answer = pred(arg.type);
    if (answer && mayHoldSlotUndef(arg)) return isUndefExpr(arg, true, loc);
    if (freeRead) return { kind: "boolLit", value: answer, type: BOOL, loc };
    return {
      kind: "seqExpr",
      stmts: [{ kind: "exprStmt", expr: arg, loc }],
      result: { kind: "boolLit", value: answer, type: BOOL, loc },
      type: BOOL,
      loc,
    };
  }

/** Predicate declarations currently being inlined — re-entrancy guard
 * (a self-recursive guard body would otherwise inline forever). */
const inliningPredicates = new Set<ts.Symbol>();

/** `p(err)` where err is a CATCH BINDING and p a top-level type-guard
 * `(x: unknown) => x is T` whose body is a single `return <expr>;`: lowers
 * <expr> in the caller with the parameter aliased to the caught local.
 * Null when the callee isn't that shape (ordinary paths — and their
 * caught-argument fences — apply). */
  export function lowerCaughtPredicateCall(L: Lowerer, call: ts.CallExpression,
    caughtLocal: IrLocal,): IrExpr | null {
    if (call.questionDotToken) return null;
    const callee = call.expression;
    if (!ts.isIdentifier(callee)) return null;
    const symbol = L.resolveValueSymbol(callee);
    const decl = symbol ? L.checker.declarationsOf(symbol).find(ts.isFunctionDeclaration) : undefined;
    if (!symbol || !decl || !decl.body) return null;
    if (!decl.type || !ts.isTypePredicateNode(decl.type)) return null;
    if (decl.parameters.length !== 1) return null;
    const param = decl.parameters[0]!;
    if (!ts.isIdentifier(param.name) || param.initializer || param.dotDotDotToken) return null;
    const paramSymbol = L.checker.getSymbolAtLocation(param.name);
    if (!paramSymbol) return null;
    const ret = decl.body.statements.length === 1 ? decl.body.statements[0] : undefined;
    if (!ret || !ts.isReturnStatement(ret) || !ret.expression) {
      L.unsupported(
        "SC1090",
        call,
        `the type-guard '${callee.text}' on a catch binding (only single-'return' guard bodies inline over the caught value)`,
      );
    }
    if (inliningPredicates.has(symbol)) {
      L.unsupported("SC1090", call, `the self-recursive type-guard '${callee.text}' on a catch binding`);
    }
    inliningPredicates.add(symbol);
    L.scopes.push(new Map([[paramSymbol, caughtLocal]]));
    try {
      const result = L.lowerExpr(ret.expression);
      return L.ensureBool(result, ret.expression);
    } finally {
      L.scopes.pop();
      inliningPredicates.delete(symbol);
    }
  }
