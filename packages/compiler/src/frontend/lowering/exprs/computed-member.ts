/* A computed member of an object literal (`{ [k]: v }`) whose key may not
 * hold the name its type spelled (literal-key.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, type IrExpr, type IrRecordShape, type IrStmt, UNDEFINED_T, accessorSlotProp, isInternalField, typeEquals } from "../../../ir/nodes.js";
import type { ObjectLiteralBuild } from "./object-literal-build.js";
import { foldedStringKeyOf, literalComputedKey, propNameText } from "./object-literal-keys.js";
import { namedByCheckedKey } from "../fn-names.js";
import { elseStop, keyIs, lowerKeyValue, unprovenName } from "./literal-key.js";
import { undefinedIn } from "./other-key.js";

/** The fields another key of this literal may set instead of `name`: the
 * same type, both optional (the one not set must be able to be missing),
 * no other member's, and at the same place among the keys the literal
 * sets, since a record lists its keys in its type's order. */
function otherFields(L: Lowerer, cx: ObjectLiteralBuild, prop: ts.ObjectLiteralElementLike, name: string): IrRecordShape["fields"][number][] {
  const { expr, shape } = cx;
  const optional = (f: IrRecordShape["fields"][number]): boolean =>
    f.optional === true && f.type.kind === "union" && L.armTag(f.type.unionId, UNDEFINED_T) >= 0;
  const own = shape.fields.find((f) => f.name === name);
  if (own === undefined || !optional(own) || shape.indexValue) return [];
  // (a function takes its name from the key it is written under)
  if (L.unions.get(own.type.kind === "union" ? own.type.unionId : "")?.arms.some((a) => a.kind === "func")) return [];
  const set = new Set<string>();
  for (const p of expr.properties) {
    if (p === prop) continue;
    if (ts.isSpreadAssignment(p) || p.name === undefined) return [];
    if (ts.isComputedPropertyName(p.name) && foldedStringKeyOf(L, p.name.expression) === null) return [];
    set.add(propNameText(L, p.name));
  }
  if (set.has(name)) return [];
  const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
  const at = order.indexOf(name);
  return shape.fields.filter((f) => {
    if (f.name === name || set.has(f.name) || isInternalField(shape, f.name) || accessorSlotProp(f.name) !== null) return false;
    const to = order.indexOf(f.name);
    return optional(f) && typeEquals(f.type, own.type) && [...set].every((g) => (order.indexOf(g) < at) === (order.indexOf(g) < to));
  });
}

/** The record fields `[key]: value` fills: `name` where the key holds it,
 * the field the key really names where the literal can take it
 * (otherFields), and a stop by name otherwise (SEMANTICS.md S162). The key
 * is evaluated once, before the value. */
export function computedMember(
  L: Lowerer, cx: ObjectLiteralBuild, prop: Exclude<ts.ObjectLiteralElementLike, ts.SpreadAssignment>, name: string, value: IrExpr,
): { name: string; value: IrExpr }[] {
  const at = prop.name;
  if (at === undefined || !ts.isComputedPropertyName(at) || !unprovenName(L, at, name)) return [{ name, value }];
  const loc = locOf(at);
  const others = otherFields(L, cx, prop, name);
  const stmts: IrStmt[] = [];
  const key = L.declareHiddenLocal("%rkk", { kind: "string" });
  const keyInit = lowerKeyValue(L, at.expression);
  key.type = keyInit.type;
  const k: IrExpr = { kind: "varRef", localId: key.id, type: keyInit.type, loc };
  stmts.push({ kind: "varDecl", localId: key.id, init: keyInit, loc });
  const known = [name, ...others.map((f) => f.name)].map((n) => keyIs(k, n, loc))
    .reduce((left, right): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
  stmts.push({ kind: "exprStmt", expr: elseStop(L, known, `a computed property name whose value is not '${name}'`, loc), loc });
  if (others.length === 0) return [{ name, value: { kind: "seqExpr", stmts, result: namedByCheckedKey(prop, name, value), type: value.type, loc } }];
  const kept = L.declareHiddenLocal("%rkv", value.type);
  stmts.push({ kind: "varDecl", localId: kept.id, init: value, loc });
  const v: IrExpr = { kind: "varRef", localId: kept.id, type: value.type, loc };
  const field = (n: string): IrExpr => ({ kind: "ternary", cond: keyIs(k, n, loc), then: v, else_: undefinedIn(L, v.type, loc), type: v.type, loc });
  return [
    { name, value: { kind: "seqExpr", stmts, result: field(name), type: v.type, loc } },
    ...others.map((f) => ({ name: f.name, value: field(f.name) })),
  ];
}

/** Does the computed name fold to one that is proven? One that is not has
 * a run-time key wherever the literal can take one. */
export function provenComputedKey(L: Lowerer, name: ts.ComputedPropertyName): boolean {
  const folded = literalComputedKey(L, name);
  return folded !== null && !unprovenName(L, name, folded);
}
