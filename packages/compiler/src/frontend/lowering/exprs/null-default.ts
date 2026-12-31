/* `xs[i] ?? null` in a slot that takes null (GH #1132).
 *
 * The checker types `xs[i]` as a plain T, so the `??` too, and the lowering
 * builds it as a T: past the end its null has no place there and stops
 * (SEMANTICS.md S119, S122). Where the value then enters a slot whose own type
 * has null (`let h: H | null = xs[i] ?? null`), intoNullSlot (non-null.ts) asks
 * here, and the value is built once more, in the slot's type: null goes in as
 * null, and the left as it always did. The null notes that it was stored
 * (carried-tests.ts): no stop for one runs before.
 *
 * Only the branch that stopped changes. In a slot without null nothing is
 * asked, and the value stays as it was built. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, NULL_T, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { endsOnNull } from "../lowererb/union-retag.js";
import { notingStored } from "./carried-tests.js";
import { isNullLiteral } from "./null-stores.js";

/** How a part of the value enters the slot; `node`: the part's own source. */
export type IntoSlot = (value: IrExpr, node?: ts.Node) => IrExpr;

/** The values with a null that found no place, each with how it is built in a
 * slot that has one. The expressions are one lowering's own. */
const homelessNulls = new WeakMap<IrExpr, (into: IntoSlot) => IrExpr>();

/** The default `right` of a `??`, lowered from `node` for the type of the
 * whole, as its slot takes it. Null where no null is lost in it: only one that
 * ends the program there may note that it was stored (carried-tests.ts). */
function defaultInto(node: ts.Expression, right: IrExpr): ((into: IntoSlot) => IrExpr) | null {
  if (isNullLiteral(node) && endsOnNull(right)) return (into) => notingStored(into({ kind: "unitLit", unit: "null", type: NULL_T, loc: right.loc }, node));
  return homelessNulls.has(right) ? (into) => into(right, node) : null;
}

/** `built` is `left ?? right`, a test of the left's value that answers it or
 * the default, behind the statement that holds the value where there is one. */
export function noteNullDefault(built: IrExpr, node: ts.BinaryExpression, right: IrExpr): void {
  const fallback = defaultInto(node.right, right);
  const pick = built.kind === "seqExpr" ? built.result : built;
  if (fallback === null || pick.kind !== "ternary") return;
  homelessNulls.set(built, (into) => {
    const then = fallback(into);
    const result: IrExpr = { ...pick, then, else_: into(pick.else_), type: then.type };
    return built.kind === "seqExpr" ? { ...built, result, type: result.type } : result;
  });
}

/** The same for `left ?? right` over a `left` with an undefined of its own
 * (`xs[i]?.[j] ?? null`), whose one other arm is the type of the whole. */
export function noteNullOverUnion(built: IrExpr, node: ts.BinaryExpression, left: IrExpr & { type: IrType & { kind: "union" } }, tag: number, right: IrExpr,
  bind: (left: IrExpr, f: (read: IrExpr) => IrExpr) => IrExpr): void {
  const fallback = defaultInto(node.right, right);
  if (fallback === null) return;
  const { loc, type } = built;
  const { unionId } = left.type;
  homelessNulls.set(built, (into) => bind(left, (value) => {
    const then = into({ kind: "unionNarrow", unionId, tag, value, type, loc });
    return { kind: "ternary", cond: { kind: "unionIsTag", unionId, tag, negated: false, value, type: BOOL, loc }, then, else_: fallback(into), type: then.type, loc };
  }));
}

/** `built` is `cond ? then : else_`, the arms lowered from those of `node`:
 * the slot takes each arm on its own where one has such a null. */
export function noteNullArms(built: IrExpr, node: ts.ConditionalExpression, cond: IrExpr, then: IrExpr, else_: IrExpr, loc: SrcLoc): void {
  if (!homelessNulls.has(then) && !homelessNulls.has(else_)) return;
  homelessNulls.set(built, (into) => {
    const yes = into(then, node.whenTrue);
    return { kind: "ternary", cond, then: yes, else_: into(else_, node.whenFalse), type: yes.type, loc };
  });
}

/** `e`, on its way into the type `expected`, which has null, built in that
 * type. Null where no null is lost in `e`, or a part of it does not become one
 * of that type. */
export function nullDefaultInto(e: IrExpr, expected: IrType, into: IntoSlot): IrExpr | null {
  const build = homelessNulls.get(e);
  if (build === undefined) return null;
  let converted = true;
  const out = build((value, node) => {
    const v = into(value, node);
    converted &&= typeEquals(v.type, expected);
    return v;
  });
  return converted ? out : null;
}
