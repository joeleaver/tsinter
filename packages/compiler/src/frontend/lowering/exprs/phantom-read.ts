/* Reading a phantom field (GH #1166, ../../types/phantom-fields.ts).
 *
 * Such a field has the slot of undefined alone, in every instantiation, and
 * the checker goes on calling it `number | undefined`. No use of the value may
 * see the difference: a comparison, a `??` or a call would meet a type with no
 * arm for its other operand. So the read itself answers undefined at the type
 * the checker believes in, and every use lowers as it does where the field has
 * a slot of its own. The slot's type stays inside the records; a read that
 * does not come by here is found in the finished module (../phantom-slots.ts),
 * and the program is built without the form.
 *
 * The read still runs (a receiver that is missing throws), as the argument of
 * a helper whose name says that evaluating it is evaluating that read
 * (operands.ts phantomReadOf). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, NULL_T, UNDEFINED_T, isUnitType, typeKey, type IrExpr, type IrStmt, type IrType } from "../../../ir/nodes.js";
import { undefinedIn } from "./other-key.js";
import { unitIn } from "./other-key-answer.js";
import { PHANTOM_READ } from "./operands.js";

/** Is `t` null, undefined or both, and nothing else? */
const unitsOnly = (L: Lowerer, t: IrType): boolean =>
  isUnitType(t) || (t.kind === "union" && (L.unions.get(t.unionId)?.arms.every(isUnitType) ?? false));

/** How `e` reads a phantom field's slot: "alone", or "mixed" with real fields
 * of null and undefined, by a key known at run time only; null: not at all. */
function readsSlot(L: Lowerer, e: IrExpr): "alone" | "mixed" | null {
  const names = L.typeCtx.phantoms;
  if (names === undefined || names.size === 0 || !unitsOnly(L, e.type)) return null;
  if (e.kind === "recordGet" || e.kind === "unionDisc") return names.has(e.field) ? "alone" : null;
  if (e.kind !== "recordKeyGet") return null;
  const fields = L.shapes.get(e.shapeId)?.fields ?? [];
  if (!fields.some((f) => names.has(f.name))) return null;
  return fields.every((f) => names.has(f.name)) ? "alone" : "mixed";
}

/** The read `e` at the type `believed` answers; `e` itself where it reads no
 * phantom field, or where that type has no representation. */
export function phantomRead(L: Lowerer, e: IrExpr, believed: () => IrType | null): IrExpr {
  const reads = readsSlot(L, e);
  if (reads === null) return e;
  const type = believed();
  if (type === null || type.kind === "void" || unitsOnly(L, type)) return e;
  const { loc } = e;
  const v: IrExpr = { kind: "varRef", localId: "v.0", type: e.type, loc };
  const body: IrStmt[] = [{ kind: "return", value: undefinedIn(L, type, loc), loc }];
  if (reads === "mixed") {
    // A real field's null stays null.
    const unionId = e.type.kind === "union" ? e.type.unionId : null;
    const asNull = unitIn(L, NULL_T, type, loc);
    if (unionId === null || asNull === null) return e;
    const isNull: IrExpr = { kind: "unionIsTag", unionId, tag: L.armTag(unionId, NULL_T), negated: false, value: v, type: BOOL, loc };
    body.unshift({ kind: "if", cond: isNull, then: [{ kind: "return", value: asNull, loc }], else_: null, loc });
  }
  const key = `phantom:${reads}:${typeKey(e.type)}:${typeKey(type)}`;
  let callee = L.retagHelpers.get(key);
  if (callee === undefined) {
    callee = `${PHANTOM_READ}${L.retagHelpers.size}`;
    L.retagHelpers.set(key, callee);
    L.liftedFns.push({
      name: callee,
      params: [{ localId: "v.0", name: "v", type: e.type }],
      returnType: type,
      locals: [{ id: "v.0", name: "v", type: e.type, mutable: false }],
      body,
      loc,
    });
  }
  return { kind: "call", callee, args: [e], type, loc };
}

/** phantomRead for the member access `node`: the type its member is declared
 * with there, whatever the checker narrowed this use to. */
export function phantomMemberRead(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
  return phantomRead(L, e, () => {
    if (ts.isPropertyAccessExpression(node)) {
      const member = L.checker.getPropertyOfType(L.checker.getNonNullableType(L.typeOf(node.expression)), node.name.text);
      if (member !== undefined) return L.mapTypeOf(L.checker.getTypeOfSymbol(member));
    }
    return ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) ? L.mapTypeOf(L.typeOf(node)) : null;
  });
}

/** What the member access `expr` answers, by the checker, in the arms of its
 * receiver's union that hold the phantom field `field` in a slot: the types it
 * is declared with there, and undefined. Null where `field` is no phantom, or
 * where the checker does not tell. */
export function phantomAnswers(L: Lowerer, expr: ts.Node, field: string): readonly IrType[] | null {
  if (L.typeCtx.phantoms?.has(field) !== true || !ts.isPropertyAccessExpression(expr)) return null;
  const receiver = L.checker.getNonNullableType(L.typeOf(expr.expression));
  const types: IrType[] = [UNDEFINED_T];
  for (const part of receiver.isUnionType() ? receiver.getTypes() : [receiver]) {
    const member = L.checker.getPropertyOfType(part, field);
    if (member === undefined) continue;
    const type = L.mapTypeOf(L.checker.getTypeOfSymbol(member));
    if (type === null) return null;
    types.push(type);
  }
  return types;
}
