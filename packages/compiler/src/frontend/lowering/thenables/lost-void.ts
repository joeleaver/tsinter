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
 *   a value whose TypeScript type has `void` in it, adopted (awaited,
 *   returned from an async function, given back by a then callback) or
 *   copied into a place of the given type, while its own representation
 *   keeps no void thenable,
 *
 * is refused by name where it is written, in a program that drops what a
 * void function returning something a promise adopts gave (void-results.ts
 * follows the dropped calls to the functions they reach), or that copies a
 * value of the given type into a place that does not keep it. TypeScript
 * lets a void result into no type without `void` but `unknown` and `any`
 * (dynamic values, which keep it), so a dropped result reaches a promise
 * only through such a value. In a program that drops nothing a promise
 * adopts, every such value is undefined, and nothing is refused. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrType, SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { locOf } from "../../program.js";
import { thenableSlotOf } from "../../types/thenable-slot.js";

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
  if (t.kind === "void" || t.kind === "promise" || t.kind === "dyn" || t.kind === "jsval") return true;
  return armsOf(L, t).some((a) => isVoidThenable(L, a));
}

const hasVoid = (t: ts.Type): boolean => (t.isUnionType() ? t.getTypes() : [t]).some((p) => (p.flags & ts.TypeFlags.Void) !== 0);

/** `value`, of the TypeScript type `type`, adopted at `node` (`where` says
 * how: "awaiting", …). */
export function noteAdoptedVoid(L: Lowerer, node: ts.Node, type: ts.Type, value: IrExpr, where: string): void {
  if (!hasVoid(type) || keepsGiven(L, value.type)) return;
  notesOf(L).sites.push({
    loc: locOf(node),
    feature: `${where} a '${L.checker.typeToString(type)}' that may hold what a '() => void' function returned, from a place that does not keep it (a promise asks the object it returned for a 'then'; keep it in a 'void' variable, field or element, or a 'void | Promise<void>', and adopt it from there)`,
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
  for (const s of n.sites) L.pushDiag(unsupportedDiag("SC1090", s.loc, s.feature));
}
