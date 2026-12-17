/* Reads through a union of arrays and tuples: `.length` and the elements
 * of a value the checker admits only as one of its array arms (`readonly
 * [number, number, number] | readonly number[]`, or a wider union an array
 * predicate narrowed). Each admitted arm answers its own read, picked by
 * the run-time tag. A value of another arm is there only because a
 * predicate lied or a write went untracked: null and undefined throw
 * Node's TypeError, anything else ends the program by name (SEMANTICS.md
 * S122). */
import * as ts from "../../ts7/adapter.js";
import { BOOL, F64, isUnitType, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { fencedValue } from "../class-views.js";
import { isArrayKind } from "../isarray-narrowing.js";
import { joinOf } from "../lower-class-unions.js";
import type { Lowerer } from "../lowerer.js";
import { tupleLiteralIndex } from "./element-access.js";
import { assertedRecvGuardFor, unitArmFence } from "./narrowing.js";
import { bindOnce } from "./operands.js";
import { undefIndexRecv, undefRecvGuardFor } from "./undef-guards.js";

type UnionValue = IrExpr & { type: IrType & { kind: "union" } };

const isUnionValue = (e: IrExpr): e is UnionValue => e.type.kind === "union";

/** The arms of the union value `node` reads that the checker admits there,
 * when every one of them is an array or a tuple: their tags. Null when
 * another kind of value is admitted too. */
function admittedArrayArms(L: Lowerer, node: ts.Expression, unionId: string): number[] | null {
  const t = L.typeOf(node);
  const tags = new Set<number>();
  for (const part of t.isUnionType() ? t.getTypes() : [t]) {
    const arm = L.checker.isArrayType(part) || L.checker.isTupleType(part) ? L.mapTypeOf(part) : null;
    const tag = arm === null || !isArrayKind(L, arm) ? -1 : L.armTag(unionId, arm);
    if (tag < 0) return null;
    tags.add(tag);
  }
  return [...tags];
}

/** `read` at whichever of the arms `tags` the value `u` holds. */
function perArm(L: Lowerer, u: UnionValue, tags: readonly number[], type: IrType, what: string, loc: SrcLoc, read: (tag: number) => IrExpr): IrExpr {
  const { unionId } = u.type;
  const arms = L.unions.get(unionId)!.arms;
  const stray = arms.some((a, i) => !tags.includes(i) && !isUnitType(a));
  const last = tags[tags.length - 1]!;
  const rest: IrExpr = stray
    ? fencedValue(
        L,
        { kind: "slotUndef", type, loc },
        "SC1100",
        `${what} of a value narrowed to an array that holds another member of its union (a type predicate ('x is T') answered true for it, or a write the checker did not track replaced it — SEMANTICS.md S122)`,
        loc,
      )
    : read(last);
  return (stray ? tags : tags.slice(0, -1)).reduceRight<IrExpr>(
    (else_, tag) => ({
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc },
      then: read(tag),
      else_,
      type,
      loc,
    }),
    rest,
  );
}

const armOf = (L: Lowerer, u: UnionValue, tag: number, loc: SrcLoc): IrExpr => {
  const { unionId } = u.type;
  return { kind: "unionNarrow", unionId, tag, value: u, type: L.unions.get(unionId)!.arms[tag]!, loc };
};

/** `p.length` over `value`, a union the checker admits only array arms of
 * here. Null for any other member or value. */
export function lowerArrayUnionLength(L: Lowerer, expr: ts.PropertyAccessExpression, value: IrExpr): IrExpr | null {
  if (expr.name.text !== "length" || !isUnionValue(value)) return null;
  const tags = admittedArrayArms(L, expr.expression, value.type.unionId);
  if (tags === null) return null;
  const loc = locOf(expr);
  const arms = L.unions.get(value.type.unionId)!.arms;
  return bindOnce(L, assertedRecvGuardFor(L, value, "length", loc), loc, (u) => {
    if (!isUnionValue(u)) return u;
    return perArm(L, u, tags, F64, "reading 'length'", loc, (tag) => {
      const arm = arms[tag]!;
      if (arm.kind === "record") return { kind: "numLit", value: L.shapes.get(arm.shapeId)!.fields.length, type: F64, loc };
      return { kind: "arrIntrinsic", method: "length", receiver: undefRecvGuardFor(L, expr, armOf(L, u, tag, loc)), args: [], type: F64, loc };
    });
  });
}

/** `p[i]` over `value`, a union the checker admits only array arms of
 * here, at the number `index`: a tuple arm needs a literal position it
 * has, and the arms' element types join. Null where they cannot. */
export function lowerArrayUnionElement(L: Lowerer, expr: ts.ElementAccessExpression, value: IrExpr, index: IrExpr): IrExpr | null {
  if (!isUnionValue(value) || index.type.kind !== "f64") return null;
  const tags = admittedArrayArms(L, expr.expression, value.type.unionId);
  if (tags === null) return null;
  const arms = L.unions.get(value.type.unionId)!.arms;
  const at = tupleLiteralIndex(expr.argumentExpression);
  const types: IrType[] = [];
  for (const tag of tags) {
    const arm = arms[tag]!;
    const t = arm.kind === "array" ? arm.elem
      : arm.kind === "record" && at !== null ? L.shapes.get(arm.shapeId)?.fields.find((f) => f.name === String(at))?.type
      : undefined;
    if (t === undefined) return null;
    types.push(t);
  }
  const type = joinOf(L, types);
  if (type === null) return null;
  const loc = locOf(expr);
  const guarded = at === null ? unitArmFence(L, value, loc) : assertedRecvGuardFor(L, value, String(at), loc);
  let exact = true;
  const result = bindOnce(L, guarded, loc, (u) => bindOnce(L, index, loc, (i) => {
    if (!isUnionValue(u)) return u;
    return perArm(L, u, tags, type, "reading an element", loc, (tag) => {
      const arm = arms[tag]!;
      const recv = armOf(L, u, tag, loc);
      const read: IrExpr = arm.kind === "record"
        ? { kind: "recordGet", obj: recv, shapeId: arm.shapeId, field: String(at), type: types[tags.indexOf(tag)]!, loc }
        : { kind: "arrayGet", arr: undefIndexRecv(L, recv, i, loc), index: i, type: types[tags.indexOf(tag)]!, loc };
      const out = typeEquals(read.type, type) ? read : L.coerceInto(expr, read, type);
      if (!typeEquals(out.type, type)) exact = false;
      return out;
    });
  }));
  return exact ? result : null;
}
