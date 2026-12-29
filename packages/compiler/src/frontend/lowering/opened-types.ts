/* Where a lowering notes the pairs of record types that types/opened-types.ts
 * can open: each at the stop, or the refusal, that opening may remove. And the
 * other refusals that are of such a pair (OpenedTypes.uses): they open nothing
 * themselves, but are gone once it is opened. */
import type { IrModule, IrType, SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import * as ts from "../ts7/adapter.js";
import { placeKey } from "../types/opened-types.js";
import { completeTypes } from "../types/known-optional.js";
import type { Lowerer } from "./lowerer.js";
import { checkedIntoOpened } from "./opened-checks.js";

const recordsOf = (L: Lowerer, t: IrType): string[] =>
  (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]).flatMap((x) => (x.kind === "record" ? [x.shapeId] : []));

/** Notes that a value of type `a` does not convert to `b` at `loc`, where one
 * of the two is a record type and the other holds narrower ones. */
export function noteOpening(L: Lowerer, a: IrType, b: IrType, loc: SrcLoc): void {
  const [from, to] = [recordsOf(L, a), recordsOf(L, b)];
  const shapes = { types: completeTypes(L), typeOf: L.shapes.typeOf };
  if (to.length === 1 && from.length > 0 && L.openedTypes.note(to[0]!, from, loc, shapes)) return;
  if (from.length === 1 && to.length > 0) L.openedTypes.note(from[0]!, to, loc, shapes);
}

/** Notes that no call at `loc` can convert its arguments, where one is of an
 * opened type: such a lowering is not kept. Opening does not lift this stop, so
 * a lowering without opened types notes nothing for it. */
export function noteStrandedParams(L: Lowerer, from: IrType & { kind: "func" }, to: IrType & { kind: "func" }, loc: SrcLoc): void {
  const { opened } = L.shapes;
  if (opened === null) return;
  const isOpened = (t: IrType | undefined): boolean => t?.kind === "union" && opened.holdPair(L.unions.get(t.unionId)?.arms ?? []);
  if (to.params.some((t, i) => i < from.params.length && !L.coercibleValue(t, from.params[i]!) && (isOpened(t) || isOpened(from.params[i])))) L.openedTypes.places.add(placeKey(loc));
}

/** Notes that the program is refused at `loc` for a value of type `a` used
 * with, or as, a `b`. */
export function noteUse(L: Lowerer, a: IrType, b: IrType, loc: SrcLoc): void {
  L.openedTypes.noteUse(recordsOf(L, a), recordsOf(L, b), loc, completeTypes(L));
}

/** What a pass leaves for the choice (opened-choice.ts). */
export function notePassOver(L: Lowerer, m: IrModule | null): void {
  if (m === null) noteRefusedUses(L);
  const { opened } = L.shapes;
  if (opened === null) {
    if (L.openedTypes.found) L.openedTypes.noteIds(m, { shapes: L.shapes.givenIds(), unions: L.unions.givenIds() });
  } else if (m !== null) {
    const at = checkedIntoOpened(m, { shape: (id) => L.shapes.get(id), arms: (id) => L.unions.get(id)?.arms, isOpened: (arms) => opened.holdPair(arms) });
    if (at !== null) L.openedTypes.checked.set(m, at);
  }
}

/** The same for the members that a refused program read, wrote or called on a
 * value the checker had narrowed, or a cast. Once the lowering is over: this
 * maps types, which leaves a trace. */
function noteRefusedUses(L: Lowerer): void {
  for (const node of L.openedTypes.refusedAt) {
    let at = ts.isBinaryExpression(node) ? node.left : ts.isCallExpression(node) ? node.expression : node;
    if (!ts.isPropertyAccessExpression(at) && !ts.isElementAccessExpression(at)) continue;
    const narrow = L.mapTypeOf(L.typeOf(at.expression));
    at = at.expression;
    while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertion(at) || ts.isSatisfiesExpression(at)) at = at.expression;
    const declared = ts.isIdentifier(at) || ts.isPropertyAccessExpression(at) ? L.checker.getSymbolAtLocation(at) : undefined;
    const wide = L.mapTypeOf(declared === undefined ? L.typeOf(at as ts.Expression) : L.checker.getTypeOfSymbol(declared));
    if (narrow !== null && wide !== null) noteUse(L, wide, narrow, locOf(node));
  }
}
