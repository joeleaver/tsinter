/* `await x` (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  IrExpr,
  IrType,
  JSVAL,
  SrcLoc,
  VOID,
  isUnitType,
  typeKey,
} from "../../../ir/nodes.js";
import { unitOnlyUnion } from "../../types/type-queries.js";
import { dtsAwaitedResult } from "../lower-dts.js";
import { promiseOfThenable, refuseOtherThenable } from "../thenables/settle.js";
import { noteAdoptedVoid } from "../thenables/lost-void.js";
import { adoptVoid, awaitNever } from "../thenables/void-narrow.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { bindOnce } from "./operands.js";
import { chainGuardedByQuestionDot } from "./optional-chain.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** GH #902: the promise `await f?.()` or `await o?.m()` waits for. A skipped
 * chain leaves its plain promise slot holding undefined (SEMANTICS.md
 * S119): a promise resolved with the inner type's undefined takes its
 * place, one hop as `await undefined` takes. */
function skippedResolved(L: Lowerer, operand: ts.Expression, value: IrExpr, loc: SrcLoc): IrExpr {
  let call = operand;
  while (ts.isParenthesizedExpression(call) || ts.isNonNullExpression(call)) call = call.expression;
  const type = value.type;
  if (type.kind !== "promise" || !chainGuardedByQuestionDot(call) || !mayHoldSlotUndef(value)) return value;
  const inner = type.inner;
  const args: IrExpr[] =
    inner.kind === "void" ? []
    : inner.kind === "dyn" ? [dynUndefinedExpr(loc)]
    : inner.kind === "jsval" ? [{ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }]
    : [{ kind: "slotUndef", type: inner, loc }];
  return bindOnce(L, value, loc, (read) => ({
    kind: "ternary",
    cond: isUndefExpr(read, false, loc),
    then: { kind: "intrinsic", name: "promise.resolve", args, type, loc },
    else_: read,
    type,
    loc,
  }));
}

/** `await x`. Undefined for any other expression. */
export function lowerAwaitExpr(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  if (!ts.isAwaitExpression(expr)) return undefined;
  return awaitNever(L, () => L.lowerExpr(expr.expression), (operand) => awaitOf(L, expr, operand, loc));
}

/** `expr`, an `await` whose operand is lowered to `operand`. */
function awaitOf(L: Lowerer, expr: ts.AwaitExpression, operand: IrExpr, loc: SrcLoc): IrExpr {
  if (!L.ctx.isAsync) {
    // A tsc-clean occurrence here is outside both an async function
    // and an async module initializer. CommonJS/script files are
    // normally rejected by tsc before lowering; keep the defensive
    // boundary for malformed/upstream ASTs.
    L.unsupported("SC1090", expr, "top-level await (await outside async functions)");
  }
  // (A `() => void` call's value kept as a value: the union it is laid
  // out as, which a promise adopts, thenables/void-narrow.ts.)
  let value = adoptVoid(L, operand);
  value = promiseOfThenable(L, expr.expression, value) ?? value;
  if (value.type.kind !== "promise") refuseOtherThenable(L, expr.expression, L.typeOf(expr.expression), value.type, "awaiting");
  noteAdoptedVoid(L, expr.expression, L.typeOf(expr.expression), value, "awaiting");
  value = skippedResolved(L, expr.expression, value, loc);
  // A promise-or-absent union (`Promise<T> | undefined` values, calls
  // of `(...) => Promise<void> | void` callbacks): the await handles
  // both arms — the promise arm parks like any await, a unit arm takes
  // exactly one microtask hop (JS: await of a non-thenable) and yields
  // itself. The result is void when the inner is void and the only
  // unit is undefined; otherwise the union of the inner type and the
  // unit arms — what the checker types the await as.
  if (value.type.kind === "union") {
    const def = L.unions.get(value.type.unionId);
    const promiseTag = def ? def.arms.findIndex((a) => a.kind === "promise") : -1;
    if (
      def &&
      promiseTag >= 0 &&
      def.arms.every((a, i) => i === promiseTag || isUnitType(a))
    ) {
      const promiseArm = def.arms[promiseTag]!;
      const inner = promiseArm.kind === "promise" ? promiseArm.inner : VOID;
      const units = def.arms.filter(isUnitType);
      if (inner.kind === "union" || inner.kind === "dyn" || inner.kind === "jsval") {
        // A union inner would need an arm-wise re-tag into the result
        // union; dyn/jsval inners have their own boundary stories.
        L.unsupported(
          "SC1090",
          expr,
          `awaiting '${L.fmt(value.type)}' (the promise's inner type has no combined result union — await the promise arm after narrowing instead)`,
        );
      }
      let type: IrType;
      if (inner.kind === "void" && units.every((u) => u.kind === "undefinedT")) {
        type = VOID;
      } else if (inner.kind === "void") {
        // `Promise<void> | null`: the result would mix undefined and
        // null units with no non-unit arm — degenerate; keep it out.
        L.unsupported(
          "SC1090",
          expr,
          `awaiting '${L.fmt(value.type)}' (narrow the null away first)`,
        );
      } else {
        const arms = [inner, ...units];
        arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
        type = { kind: "union", unionId: L.unions.intern(arms) };
      }
      return { kind: "awaitUnionExpr", value, promiseTag, type, loc };
    }
  }
  if (value.type.kind !== "promise") {
    // A CHECKED-DYNAMIC operand (`await v` where v rode an untyped
    // binding — a destructured helper's return, a dyn call result):
    // the runtime decides — a dyn promise adopts (rejections
    // re-throw), anything else takes JS's one-hop non-thenable await
    // and answers itself. Thenable adoption stays unmodeled
    // (SEMANTICS.md).
    // One world (U1a): the island bridge below awaits the same \$dyn value
    // (the WasmGC lanes have no async.awaitDyn), its result retyped dyn.
    if (value.type.kind === "dyn" && L.sharedDynamic) {
      const bridged: IrExpr = { kind: "jsBridgePromise", value: { kind: "jsMarshal", value, type: JSVAL, loc }, type: { kind: "promise", inner: JSVAL }, loc };
      return { kind: "dynFromJsval", value: { kind: "awaitExpr", value: bridged, type: JSVAL, loc }, type: DYN, loc };
    }
    if (value.type.kind === "dyn") {
      return { kind: "libCall", fn: "async.awaitDyn", args: [value], type: DYN, loc };
    }
    // A jsval whose CHECKER type is a promise is a package-returned
    // promise: the value lives in the engine. Bridge it — a static
    // promise the engine promise settles (fulfillment = the retained
    // handle or void, rejection = the bridged reason) — and await
    // THAT: the fiber parks like any await, resumes with the settled
    // jsval, or re-throws the crossed rejection.
    if (value.type.kind === "jsval") {
      // ANY island value bridges — the runtime's Promise.resolve(v)
      // .then(...) wiring awaits thenables and non-thenables exactly
      // like JS (`await reg.load()` where the checker only knows
      // 'any' must still park on the returned engine promise).
      const mapped = L.mapTypeOf(L.typeOf(expr.expression));
      const inner: IrType = mapped?.kind === "promise" && mapped.inner.kind === "void" ? VOID : JSVAL;
      const bridged: IrExpr = {
        kind: "jsBridgePromise",
        value,
        type: { kind: "promise", inner },
        loc,
      };
      return { kind: "awaitExpr", value: bridged, type: inner, loc };
    }
    // A TYPED non-promise operand (`await 42`, an awaited record):
    // JS awaits non-thenables through exactly one microtask turn and
    // yields the value itself — evaluate the operand, hop, answer it.
    // Void operands (an awaited void call) hop and stay void.
    if (value.type.kind === "void") {
      return {
        kind: "seqExpr",
        stmts: [{ kind: "exprStmt", expr: value, loc }],
        result: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
        awaitsGiven: true,
        type: VOID,
        loc,
      };
    }
    // A bare-UNIT operand (`await null`, `await undefined` — the
    // async-hooks tests' turn-forcing idiom): same one-hop non-thenable
    // await, but a bare unit has no standalone representation (locals
    // and results may not carry bare unit types) — the value rides the
    // unit-only union, its literal wrapping into the matching arm (the
    // `const x = null` slot rule).
    if (isUnitType(value.type)) {
      const uT = unitOnlyUnion(L.unions);
      const wrapped = L.coerceToExpected(value, uT);
      const vLocal = L.declareHiddenLocal("%awaited", uT);
      return {
        kind: "seqExpr",
        stmts: [
          { kind: "varDecl", localId: vLocal.id, init: wrapped, loc },
          {
            kind: "exprStmt",
            expr: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
            loc,
          },
        ],
        result: { kind: "varRef", localId: vLocal.id, type: uT, loc },
        type: uT,
        loc,
      };
    }
    {
      const vLocal = L.declareHiddenLocal("%awaited", value.type);
      return {
        kind: "seqExpr",
        stmts: [
          { kind: "varDecl", localId: vLocal.id, init: value, loc },
          {
            kind: "exprStmt",
            expr: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
            loc,
          },
        ],
        result: { kind: "varRef", localId: vLocal.id, type: value.type, loc },
        type: value.type,
        loc,
      };
    }
  }
  return dtsAwaitedResult(L, expr, { kind: "awaitExpr", value, type: value.type.inner, loc });
}
