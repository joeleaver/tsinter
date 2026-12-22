/* The options of a stream constructor that a `const` holds (`const o =
 * { highWaterMark: f() }; new Readable(o)`). The construction follows the
 * binding to its literal to learn which options there are, but the
 * binding's initializer already evaluated them: each value is read off the
 * binding, at the type the binding holds it, and converted as Node's state
 * constructors read it. It is never evaluated a second time (GH #840). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, F64, STRING, isUnitType, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { readableLater } from "../exprs/operand-hold.js";
import { bindOnce } from "../exprs/operands.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { propWrites } from "./option-writes.js";
import { boolLit, f64Lit } from "./shared.js";

/** The value of the option `name`, whose initializer in the literal is
 * `value` and lowers to `again`: `again` itself where reading it now gives
 * what the initializer gave and nothing writes a member of that name
 * (propWrites: an alias may), else the member of the first of `holders`
 * (the bindings followed, the construction's own argument first: a later
 * one's type may name fewer members) that has it. */
export function heldOption(L: Lowerer, holders: readonly ts.Expression[], name: string, value: ts.Expression, again: IrExpr): IrExpr {
  const settled = readableLater(L, again);
  if (settled && !propWrites(L).names.has(name)) return again;
  const loc = locOf(value);
  for (const holder of holders) {
    const member = memberOf(L, holder, name, loc);
    if (member !== null) return member;
  }
  if (settled) return again;
  L.noLowering(`an options binding whose '${name}' cannot be read off it`, value, "write the option in the options literal at the construction");
}

/** The member `name` of the object `holder` names, or null where its type
 * has none. */
function memberOf(L: Lowerer, holder: ts.Expression, name: string, loc: SrcLoc): IrExpr | null {
  const obj = probeLower(L, holder);
  if (obj === null) return null;
  if (obj.type.kind === "record") {
    const { shapeId } = obj.type;
    const shape = L.shapes.get(shapeId);
    const field = shape?.fields.find((f) => f.name === name);
    if (field !== undefined) return { kind: "recordGet", obj, shapeId, field: name, type: field.type, loc };
    // `{ [k: string]: unknown }`: the member sits under the index signature.
    if (!shape?.indexValue) return null;
    return { kind: "recordKeyGet", obj, shapeId, key: { kind: "strLit", value: name, type: STRING, loc }, overflowOnly: true, type: shape.indexValue, loc };
  }
  const dyn = asDynOperand(obj);
  if (dyn.type.kind !== "dyn") return null;
  return { kind: "dynKeyGet", key: { kind: "strLit", value: name, type: STRING, loc }, value: dyn, type: DYN, loc };
}

const armsOf = (L: Lowerer, t: IrType & { kind: "union" }): readonly IrType[] => L.unions.get(t.unionId)?.arms ?? [];

const isArm = (value: IrExpr, unionId: string, tag: number, loc: SrcLoc): IrExpr =>
  ({ kind: "unionIsTag", unionId, tag, negated: false, value, type: BOOL, loc });

/** The held union `e` as the function type `type` its literal gave it (the
 * narrowing checks its arm), or null where no arm is of that type. */
export function heldArm(L: Lowerer, e: IrExpr, type: IrType): IrExpr | null {
  if (e.type.kind !== "union") return null;
  const tag = armsOf(L, e.type).findIndex((a) => typeEquals(a, type));
  return tag < 0 ? null : { kind: "unionNarrow", unionId: e.type.unionId, tag, value: e, type, loc: e.loc };
}

/** `e` where its slot holds a value, `other` where it holds undefined. */
const slotOr = (L: Lowerer, e: IrExpr, other: IrExpr, loc: SrcLoc): IrExpr =>
  !mayHoldSlotUndef(e) ? e
    : bindOnce(L, e, loc, (value) => ({ kind: "ternary", cond: isUndefExpr(value, false, loc), then: other, else_: value, type: e.type, loc }));

/** A held highWaterMark as the runtime takes it: undefined and null are
 * Node's default (-1), a dynamic value that is no number throws at its
 * check, as it does written in place. */
export function heldNumber(L: Lowerer, held: IrExpr, value: ts.Expression): IrExpr {
  const { loc } = held;
  const byDefault = f64Lit(-1, loc);
  if (held.type.kind === "f64") return slotOr(L, held, byDefault, loc);
  if (held.type.kind === "union" && heldArm(L, held, F64) !== null) {
    const { unionId } = held.type;
    const units = armsOf(L, held.type).flatMap((a, tag) => (isUnitType(a) ? [tag] : []));
    return bindOnce(L, held, loc, (value) => units.reduce<IrExpr>(
      (else_, tag) => ({ kind: "ternary", cond: isArm(value, unionId, tag, loc), then: byDefault, else_, type: F64, loc }),
      heldArm(L, value, F64)!,
    ));
  }
  const dyn = asDynOperand(held);
  if (dyn.type.kind !== "dyn") return L.coerceInto(value, held, F64);
  return bindOnce(L, dyn, loc, (d) => ({
    kind: "ternary",
    cond: { kind: "dynTest", test: "nullish", value: d, type: BOOL, loc },
    then: byDefault,
    else_: { kind: "dynCheck", value: d, type: F64, loc },
    type: F64,
    loc,
  }));
}

/** A held autoDestroy, emitClose or allowHalfOpen: Node turns each off for
 * `false` itself, and for no other value. */
export function heldSwitch(L: Lowerer, held: IrExpr): IrExpr {
  const { loc } = held;
  const on = boolLit(true, loc);
  if (held.type.kind === "bool") return slotOr(L, held, on, loc);
  const dyn = asDynOperand(held);
  if (dyn.type.kind === "dyn") return { kind: "dynScalarEq", negated: true, left: dyn, right: boolLit(false, loc), type: BOOL, loc };
  if (held.type.kind !== "union" || heldArm(L, held, BOOL) === null) return on;
  const { unionId } = held.type;
  const tag = L.armTag(unionId, BOOL);
  return bindOnce(L, held, loc, (value) =>
    ({ kind: "ternary", cond: isArm(value, unionId, tag, loc), then: heldArm(L, value, BOOL)!, else_: on, type: BOOL, loc }));
}
