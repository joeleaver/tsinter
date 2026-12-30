/* Reading a phantom field (GH #1166, ../../types/phantom-fields.ts).
 *
 * Such a field has the slot of undefined alone, in every instantiation, and
 * the checker goes on calling it `number | undefined`. No use of the value may
 * see the difference: a comparison, a `??` or a call would meet a type with no
 * arm for its other operand. So the read itself answers undefined at the type
 * the checker believes in, and every use lowers as it does where the field has
 * a slot of its own. The slot's type stays inside the records.
 *
 * The read still runs (a receiver that is missing throws), as the argument of
 * a helper whose name says that evaluating it is evaluating that read
 * (operands.ts phantomReadOf). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isUnitType, typeKey, type IrExpr, type IrType } from "../../../ir/nodes.js";
import { undefinedIn } from "./other-key.js";
import { PHANTOM_READ } from "./operands.js";

/** Is `t` null, undefined or both, and nothing else? */
const unitsOnly = (L: Lowerer, t: IrType): boolean =>
  isUnitType(t) || (t.kind === "union" && (L.unions.get(t.unionId)?.arms.every(isUnitType) ?? false));

/** Does `e` read a phantom field's slot? A key known only at run time reads
 * one where every field of the record has that slot. */
function readsSlot(L: Lowerer, e: IrExpr): boolean {
  const names = L.typeCtx.phantoms;
  if (names === undefined || names.size === 0 || !unitsOnly(L, e.type)) return false;
  if (e.kind === "recordGet" || e.kind === "unionDisc") return names.has(e.field);
  if (e.kind === "recordKeyGet") return L.shapes.get(e.shapeId)?.fields.some((f) => names.has(f.name)) === true;
  if (e.kind === "unionKeyGet") return e.key.kind === "strLit" && names.has(e.key.value);
  return false;
}

/** The read `e` at the type `believed` answers; `e` itself where it reads no
 * phantom field, or where that type has no representation. */
export function phantomRead(L: Lowerer, e: IrExpr, believed: () => IrType | null): IrExpr {
  if (!readsSlot(L, e)) return e;
  const type = believed();
  if (type === null || type.kind === "void" || unitsOnly(L, type)) return e;
  const { loc } = e;
  const key = `phantom:${typeKey(e.type)}:${typeKey(type)}`;
  let callee = L.retagHelpers.get(key);
  if (callee === undefined) {
    callee = `${PHANTOM_READ}${L.retagHelpers.size}`;
    L.retagHelpers.set(key, callee);
    L.liftedFns.push({
      name: callee,
      params: [{ localId: "v.0", name: "v", type: e.type }],
      returnType: type,
      locals: [{ id: "v.0", name: "v", type: e.type, mutable: false }],
      body: [{ kind: "return", value: undefinedIn(L, type, loc), loc }],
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
