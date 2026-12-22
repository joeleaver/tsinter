/* `new Array(...)` into a TYPED array (`number[]`, `(number | undefined)[]`,
 * a union or record element), the forms the dynamic-array producers
 * (dyn-array-make.ts) leave to the typed lowering:
 *
 *   new Array(n)        n statically a number: n HOLES (lowerNewArrayLength,
 *                       SEMANTICS.md S119's representation and fences).
 *   new Array(x)        x may hold a number without being one statically
 *                       (`number | undefined`, an optional `n?: number`,
 *                       `number | string`, an `any`): told apart at run
 *                       time, as the spec's ArrayConstructor does (GH #214
 *                       H3) — a number is the length (the same holes as the
 *                       static form), anything else the one element. That
 *                       element must fit the element type (an `undefined`
 *                       fits `number[]` as the element's undefined, S119);
 *                       when it cannot (`number[]` from `number | string`)
 *                       the site is refused by name, as a non-number
 *                       argument is.
 *   new Array(a, b...)  the elements, like a literal (a lone non-number
 *                       argument is the one element).
 */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { locOf } from "../program.js";
import { BOOL, DYN, F64, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { mayHoldNumber } from "./dyn-array-make.js";
import { voidModeOn } from "./thenables/void-kept.js";
import { isUnitOnly } from "./thenables/void-mode.js";
import { readVoid } from "./thenables/void-narrow.js";
import { lowerNewArrayLength } from "./stdlib-members/array-length-fill.js";

type ArrayT = IrType & { kind: "array" };

const COUNT_HINT =
  "the one-number form allocates HOLES (reads answer undefined, which the element type cannot carry) — build and push, or use the elements form: new Array(a, b)";

/** `new Array(...args)` (no spread argument) into the typed array the
 * site's own type, else its contextual type, names. */
export function lowerTypedNewArray(L: Lowerer, expr: ts.NewExpression, loc: SrcLoc): IrExpr {
  const args = expr.arguments ?? [];
  if (args.length === 1) {
    const argT = L.mapTypeOf(L.typeOf(args[0]!));
    if (argT?.kind === "f64") return lengthForm(L, expr, L.lowerExpr(args[0]!), loc);
    if (argT && mayHoldNumber(L, argT)) return decidedAtRunTime(L, expr, args[0]!, loc);
  }
  const t = typedTarget(L, expr);
  if (t === null) L.badType(expr, L.typeOf(expr));
  if (args.length === 1 && voidModeOn(L) && isUnitOnly(L.typeOf(args[0]!))) {
    // A `() => void` call's value: its type says undefined, and it may be
    // a number (S083).
    const v = L.lowerExpr(args[0]!);
    if (v.type.kind === "voidResult") return decidedAtRunTime(L, expr, args[0]!, loc, v);
    return { kind: "arrayLit", elems: [L.coerceInto(args[0]!, v, t.elem)], type: t, loc };
  }
  const elems = args.map((a) => L.lowerExprExpecting(a, t.elem));
  return { kind: "arrayLit", elems, type: t, loc };
}

/** The array type the site builds: its own type, else (JavaScript's `new
 * Array()` types any[]) the contextual one — the annotation, as `new Map()`
 * takes it. Null when neither is an array. */
function typedTarget(L: Lowerer, expr: ts.NewExpression): ArrayT | null {
  const own = L.mapTypeOf(L.typeOf(expr));
  if (own?.kind === "array") return own;
  const ctx = L.checker.getContextualType(expr);
  const ctxMapped = ctx ? L.mapTypeOf(ctx) : null;
  return ctxMapped?.kind === "array" ? ctxMapped : null;
}

/** The one-number form over the f64 `n`. */
function lengthForm(L: Lowerer, expr: ts.NewExpression, n: IrExpr, loc: SrcLoc): IrExpr {
  const t = typedTarget(L, expr);
  const holes = t ? lowerNewArrayLength(L, n, t, loc) : null;
  return holes ?? L.noLowering("new Array(count)", expr, COUNT_HINT);
}

/** `new Array(x)` with an `x` that may or may not be a number: x (`lowered`,
 * where the caller has it) is evaluated once, then its run-time kind picks
 * the length or the one element. */
function decidedAtRunTime(L: Lowerer, expr: ts.NewExpression, arg: ts.Expression, loc: SrcLoc, lowered?: IrExpr): IrExpr {
  const t = typedTarget(L, expr);
  if (t === null) L.badType(expr, L.typeOf(expr));
  let v = lowered ?? L.lowerExpr(arg);
  if (v.type.kind === "f64") return lengthForm(L, expr, v, loc);
  if (v.type.kind === "jsval" || v.type.kind === "caught") v = L.coerceToExpected(v, DYN);
  const x = L.declareHiddenLocal("%newArrArg", v.type);
  const ref: IrExpr = { kind: "varRef", localId: x.id, type: v.type, loc };
  const probe = numberProbe(L, readVoid(L, ref), loc);
  if (probe === null) {
    L.noLowering(`new Array(x) of a '${L.fmt(v.type)}' value`, arg, "pass a number (the length) or build the array with the elements form");
  }
  const holes = lowerNewArrayLength(L, probe.asNum, t, loc);
  if (holes === null) L.noLowering("new Array(count)", expr, COUNT_HINT);
  const one = oneElement(L, ref, t.elem, loc);
  if (one === null) {
    L.noLowering(
      `new Array(x) of a '${L.fmt(v.type)}' into a '${L.fmt(t)}'`,
      arg,
      "a number x is the length, anything else the array's one element, which this element type cannot hold — give x a number type, or widen the element type",
    );
  }
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: x.id, init: v, loc: locOf(arg) }],
    result: { kind: "ternary", cond: probe.isNum, then: holes, else_: { kind: "arrayLit", elems: [one], type: t, loc }, type: t, loc },
    type: t,
    loc,
  };
}

/** The run-time number test over `ref` and its value as an f64 inside the
 * test's true branch; null for a kind with no such test (a union whose
 * number is nested in another union arm). */
function numberProbe(L: Lowerer, ref: IrExpr, loc: SrcLoc): { isNum: IrExpr; asNum: IrExpr } | null {
  const t = ref.type;
  if (t.kind === "dyn") {
    return {
      isNum: { kind: "dynTest", test: "number", value: ref, type: BOOL, loc },
      asNum: { kind: "dynCheck", value: ref, type: F64, loc },
    };
  }
  if (t.kind !== "union") return null;
  const tag = L.armTag(t.unionId, F64);
  if (tag < 0) return null;
  return {
    isNum: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: ref, type: BOOL, loc },
    asNum: { kind: "unionNarrow", unionId: t.unionId, tag, value: ref, type: F64, loc },
  };
}

/** `ref` (known not to be a number here) as the element type `elem`: the
 * whole value when it converts, else — a union with one other arm — that
 * arm's payload; null when the element type cannot hold it. */
function oneElement(L: Lowerer, ref: IrExpr, elem: IrType, loc: SrcLoc): IrExpr | null {
  const whole = L.coerceToExpected(ref, elem);
  if (typeEquals(whole.type, elem)) return whole;
  if (ref.type.kind !== "union") return null;
  const unionId = ref.type.unionId;
  const others = (L.unions.get(unionId)?.arms ?? []).map((a, tag) => ({ a, tag })).filter(({ a }) => a.kind !== "f64");
  if (others.length !== 1) return null;
  const { a, tag } = others[0]!;
  const arm = L.coerceToExpected({ kind: "unionNarrow", unionId, tag, value: ref, type: a, loc }, elem);
  return typeEquals(arm.type, elem) ? arm : null;
}
