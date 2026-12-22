/* What a `() => void` function gave, where no place kept it.
 *
 * A promise that adopts such a result asks the object in it for a `then`
 * when it adopts it, so the result has to travel in the given type
 * (undefined | Promise<void> | a void thenable) from the call to the
 * adoption. The places it may be kept in are found by following each
 * adoption back (void-places.ts). Every other place holds undefined: a void
 * call's value wrapped into a union by its undefined arm drops what the
 * function gave.
 *
 * Following values back can miss a flow (a rest element, the same object
 * seen through a wider type, …). This guard makes every miss loud instead
 * of a silent `undefined`:
 *
 *   a value whose TypeScript type has `void` in it (or the declared type
 *   of the variable, field or element it is read from: flow narrowing reads
 *   a void field as `never` inside `if (o.r !== undefined)`), adopted
 *   (awaited, returned from an async function, given back by a then
 *   callback) or copied into a place of the given type, while its own
 *   representation keeps no void thenable,
 *
 * is refused by name where it is written, in a program that drops what a
 * void function returning something a promise adopts gave (void-results.ts
 * follows the dropped calls to the functions they reach), or that copies a
 * value of the given type into a place that does not keep it. TypeScript
 * lets a void result into no type without `void` but `unknown` and `any`
 * (dynamic values, which keep it), so a dropped result reaches a promise
 * only through such a value. In a program that drops nothing a promise
 * adopts, every such value is undefined, and nothing is refused.
 *
 * A cast out of `void` (`f() as undefined`) hides the value from both: its
 * type has no `void` left. Such casts are noted too (noteVoidCast), and
 * refused under the same condition. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrType, SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { locOf } from "../../program.js";
import { thenableSlotOf } from "../../types/thenable-slot.js";
import { isVoidPromiseUnion, keptTypeOf, storedInGiven } from "./void-places.js";
import { isUnitOnly } from "./void-mode.js";

type Notes = { sites: { loc: SrcLoc; feature: string }[]; fromGiven: boolean };
const notes = new WeakMap<Lowerer, Notes>();
function notesOf(L: Lowerer): Notes {
  let n = notes.get(L);
  if (n === undefined) notes.set(L, (n = { sites: [], fromGiven: false }));
  return n;
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
const isVoidThenable = (L: Lowerer, t: IrType): boolean => t.kind === "record" && thenableSlotOf(L, t)?.inner.kind === "void";

/** Whether a value of `t` keeps what a void function gave: one of the given
 * type (it has the void thenable's arm), a void call's own value (void-
 * results.ts reads it beside the call), the promise a given value is
 * awaited as (settle.ts), or a dynamic value. */
function keepsGiven(L: Lowerer, t: IrType): boolean {
  if (t.kind === "void" || t.kind === "voidResult" || t.kind === "promise" || t.kind === "dyn" || t.kind === "jsval") return true;
  return armsOf(L, t).some((a) => isVoidThenable(L, a));
}

const hasVoid = (t: ts.Type): boolean => (t.isUnionType() ? t.getTypes() : [t]).some((p) => (p.flags & ts.TypeFlags.Void) !== 0);

/** The type of the place the value adopted at `node` is read from (a
 * then callback's: its concise body's), before flow narrowing: inside
 * `if (o.r !== undefined)` TypeScript reads a void field as `never`. */
function keptTypeAt(L: Lowerer, node: ts.Node): ts.Type | undefined {
  const e = ts.isArrowFunction(node) && !ts.isBlock(node.body) ? node.body : node;
  return ts.isExpression(e) ? keptTypeOf(L.checker, e) : undefined;
}

/** `value`, of the TypeScript type `type`, adopted at `node` (`where` says
 * how: "awaiting", …). A value whose own type has no `void` is checked by
 * the type of the place it is read from. */
export function noteAdoptedVoid(L: Lowerer, node: ts.Node, type: ts.Type, value: IrExpr, where: string): void {
  const kept = hasVoid(type) ? type : keptTypeAt(L, node);
  if (kept === undefined || !hasVoid(kept) || keepsGiven(L, value.type)) return;
  notesOf(L).sites.push({
    loc: locOf(node),
    feature: `${where} a '${L.checker.typeToString(kept)}' that may hold what a '() => void' function returned, from a place that does not keep it (a promise asks the object it returned for a 'then'; keep it in a 'void' variable, field or element, or a 'void | Promise<void>', and adopt it from there)`,
  });
}

/** A union coerced into another (coerce.ts): into a place of the given type
 * from one that does not keep it, or the other way. */
export function noteVoidCoercion(L: Lowerer, value: IrExpr, to: IrType): void {
  const from = keepsGiven(L, value.type);
  if (from === keepsGiven(L, to)) return;
  if (from) {
    notesOf(L).fromGiven = true;
    return;
  }
  if (!armsOf(L, value.type).some((a) => a.kind === "undefinedT")) return;
  notesOf(L).sites.push({
    loc: value.loc,
    feature: `a void value copied into a place a promise may adopt it from, out of a place that does not keep what a '() => void' function returned (a promise asks the object it returned for a 'then'; keep it in a 'void' variable, field or element, or a 'void | Promise<void>', and adopt it from there)`,
  });
}

/** Whether a value of the given type went into a place that does not keep
 * it. */
export const droppedGiven = (L: Lowerer): boolean => notes.get(L)?.fromGiven === true;

/** Refuses each noted site where `drops`: the program drops what a void
 * function returning something a promise adopts gave. */
export function refuseLostVoid(L: Lowerer, drops: boolean): void {
  const n = notes.get(L);
  if (n === undefined || !drops) return;
  L.voidReads.lost ||= n.sites.length > 0;
  for (const s of n.sites) L.pushDiag(unsupportedDiag("SC1090", s.loc, s.feature));
}

/** Notes `e as T` and `<T>e` whose operand holds what a `() => void` function
 * returned (its innermost operand's type, under parentheses, `as`, `!` and
 * `satisfies`, has `void` in it) and whose target has no `void`: the cast's
 * value is no void value, so nothing above sees it again, and a promise
 * that adopts it would ask the object for a `then`. Refused by name, unless
 * the cast's value goes into a place of the given type (a
 * `void | Promise<void>` the program maps so, or a void slot a promise
 * adopts from), which keeps it. `undefined as void as undefined` has no
 * void operand and passes; `unknown` and `any` targets are dynamic values,
 * which keep it (#795). */
export function noteVoidCast(L: Lowerer, expr: ts.AsExpression | ts.TypeAssertion): void {
  let operand = expr.expression;
  while (ts.isParenthesizedExpression(operand) || ts.isAsExpression(operand) || ts.isTypeAssertion(operand) || ts.isNonNullExpression(operand) || ts.isSatisfiesExpression(operand)) operand = operand.expression;
  const from = keptTypeOf(L.checker, operand);
  if (!hasVoid(from)) return;
  const to = L.checker.getTypeFromTypeNode(expr.type);
  if (hasVoid(to) || (to.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return;
  // In void mode a call's or a variable's value read as undefined is
  // checked where it is read (void-narrow.ts): a run-time stop by name
  // when it was more than undefined, not this compile-time one.
  // (In a checked program a call's only: a variable has develop's type.)
  if (L.typeCtx.voidMode === true && isUnitOnly(to) && (ts.isCallExpression(operand) || (!L.voidChecked && ts.isIdentifier(operand)))) return;
  const places = L.typeCtx.voidPlaces;
  if (storedInGiven(L.checker, places, expr) || (places?.unions === true && isVoidPromiseUnion(L.checker, to))) return;
  notesOf(L).sites.push({
    loc: locOf(expr),
    feature: `a cast of a '${L.checker.typeToString(from)}' to '${L.checker.typeToString(to)}', which may hold what a '() => void' function returned and keeps no place for it (a promise asks the object it returned for a 'then'; keep it in a 'void' variable, field or element, or a 'void | Promise<void>', and adopt it from there)`,
  });
}
