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
 * What the field was declared as is one question (phantomDeclared), with three
 * answers. A read answered at a type carries what the field was declared as,
 * and the search looks whether the type has a place for it. Where a declared
 * type has no representation there is no such type: the slot's value goes on
 * as it is, or, through a union with other arms, as a call that says so. The
 * search lets either only be asked about, printed, tested, made a dynamic value
 * or compared, or be the left side of an `&&` (answeredAt).
 *
 * The read still runs (a receiver that is missing throws), as the argument of
 * a helper whose name says that evaluating it is evaluating that read
 * (operands.ts phantomReadOf). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, NULL_T, UNDEFINED_T, isUnitType, typeEquals, typeKey, type IrExpr, type IrStmt, type IrType } from "../../../ir/nodes.js";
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

/** What a phantom field is declared as, by the checker. */
export type PhantomDeclared =
  | { readonly kind: "no phantom" }
  /** These, with `undefined` where the field is optional. Where a cast says it
   * is not (`Required<Tag<number>>`), undefined is held in the slot of the
   * type, as in every program (SEMANTICS.md S119). `whole`: the one type of the
   * read. */
  | { readonly kind: "types"; readonly types: readonly IrType[]; readonly whole: () => IrType | null }
  /** A phantom, and a type it is declared as has no representation, or the
   * checker does not tell. */
  | { readonly kind: "no type" };

/** The type `t` of a field; `void` alone, which has no slot, is undefined. */
function declaredAs(L: Lowerer, t: ts.Type): IrType | null {
  const none = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
  return (t.isUnionType() ? t.getTypes() : [t]).every((p) => (p.flags & none) !== 0) ? UNDEFINED_T : L.mapTypeOf(t);
}

/** What the fields `fields` are declared as where `at` reads one of them: a
 * member access, or an element of an object pattern. It is the declaration
 * that counts, whatever the checker narrowed this use to. More than one field:
 * the key is known at run time only. */
export function phantomDeclared(L: Lowerer, at: ts.Node, fields: readonly string[]): PhantomDeclared {
  const phantoms = fields.filter((f) => L.typeCtx.phantoms?.has(f) === true);
  if (phantoms.length === 0) return { kind: "no phantom" };
  const access = ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at);
  const source = access ? at.expression : ts.isBindingElement(at) && ts.isObjectBindingPattern(at.parent) ? at.parent : null;
  if (source === null) return { kind: "no type" };
  const receiver = L.checker.getNonNullableType(L.typeOf(source));
  const types: IrType[] = [];
  for (const part of receiver.isUnionType() ? receiver.getTypes() : [receiver]) {
    for (const field of phantoms) {
      const member = L.checker.getPropertyOfType(part, field);
      if (member === undefined) continue;
      if ((member.flags & ts.SymbolFlags.Optional) !== 0) types.push(UNDEFINED_T);
      const type = declaredAs(L, L.checker.getTypeOfSymbol(member));
      if (type === null) return { kind: "no type" };
      types.push(type);
    }
  }
  const member = fields.length === 1 ? L.checker.getPropertyOfType(receiver, fields[0]!) : undefined;
  const read = access ? at : (at as ts.BindingElement).name;
  const whole = member !== undefined ? L.checker.getTypeOfSymbol(member) : read !== undefined && (access || ts.isIdentifier(read)) ? L.typeOf(read) : null;
  // No part of the receiver tells: the read's own type does.
  if (types.length === 0) {
    const type = whole === null ? null : declaredAs(L, whole);
    if (type === null) return { kind: "no type" };
    types.push(type);
  }
  return { kind: "types", types, whole: () => (whole === null ? null : L.mapTypeOf(whole)) };
}

/** The read `e` of a phantom field in the node `at`, answered at the type the
 * field is declared with, or at the one `into` gives: a default can make it
 * wider. `e` itself where it reads no phantom field, and where there is no
 * type to answer at: then its slot is the mark. */
export function phantomRead(L: Lowerer, e: IrExpr, at: ts.Node, into?: () => IrType | null): IrExpr {
  const reads = readsSlot(L, e);
  if (reads === null) return e;
  const fields = e.kind === "recordKeyGet" ? (L.shapes.get(e.shapeId)?.fields ?? []).map((f) => f.name) : [(e as IrExpr & { kind: "recordGet" | "unionDisc" }).field];
  const declared = phantomDeclared(L, at, fields);
  const type = declared.kind !== "types" ? null : into === undefined ? declared.whole() : into();
  return type === null || type.kind === "void" || unitsOnly(L, type) ? e : answerAt(L, e, reads, type, declared);
}

/** The read `e` of an arm of a union, answered at the type `type` that all the
 * arms' reads have. With no declared type to answer for, the call is marked. */
export function phantomArmRead(L: Lowerer, e: IrExpr, declared: PhantomDeclared, type: IrType): IrExpr {
  const reads = declared.kind === "no phantom" ? null : readsSlot(L, e);
  return reads === null || typeEquals(e.type, type) ? e : answerAt(L, e, reads, type, declared);
}

/** The slot's own read in a phantom's answer `e`, for a use that takes no value
 * of the declared type (a text of a Map, a Map as `unknown`) and does take
 * undefined. Null for any other expression. What becomes of the slot's value is
 * then for the search. */
export const slotOfAnswer = (e: IrExpr): IrExpr | null => (e.kind === "call" && e.phantom !== undefined ? e.args[0]! : null);

/** The left side `e` of an `&&`, given the type `type` of its value. That is the
 * checker's type of the whole: from here on it is a value like any other, if
 * that type has a place for undefined and for every falsy value of the other
 * arms, which the search looks up (../phantom-slots.ts keepsAll). A left side
 * that comes here by no such call stays marked, and the whole with it. */
export const answeredAt = (L: Lowerer, e: IrExpr, type: IrType): IrExpr =>
  (L.typeCtx.phantoms?.size ?? 0) > 0 && e.kind === "call" && e.callee.startsWith("%union.retag.") ? { ...e, phantom: { declared: [type] } } : e;

/** The one place that makes such a call, and it says what the field is
 * declared as. */
function answerAt(L: Lowerer, e: IrExpr, reads: "alone" | "mixed", type: IrType, declared: PhantomDeclared): IrExpr {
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
  return { kind: "call", callee, args: [e], type, phantom: { declared: declared.kind === "types" ? declared.types : "no type" }, loc };
}
