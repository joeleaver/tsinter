/* GH #1199 (SEMANTICS.md S119): the checks whose text or place only the
 * source tells. The others are put in by backend/shared/missing/add-presence.ts,
 * which also drops one of these around a value it can prove. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { NOT_ITERABLE_MSG, NUMBER_STOP, type IrExpr, type IrType, type Missing } from "../../../ir/nodes.js";
import { isThere } from "./surely-there.js";
import { mayHoldSlotUndef } from "./undef-values.js";

/** May a test for a missing value of the kinds S119 lists be added here? Not in a
 * lowering without them. Everything that adds one, or lowers anything
 * otherwise for one, asks here, most of it by mayBeMissing: the lowering then
 * counts as one that has some (MissingTests). */
export function testsMissing(L: Lowerer): boolean {
  if (L.uncheckedMissing) return false;
  L.missingTests.added = true;
  return true;
}

/** Might `e` be missing, and is that tested? */
export function mayBeMissing(L: Lowerer, e: IrExpr): boolean {
  // (A caught value narrowed to a class is one: backend/shared/missing/proof.ts.)
  if (e.kind === "caughtNarrow" && e.type.kind === "object") return false;
  if (e.kind === "mapNew" || e.kind === "setNew" || (e.kind === "libCall" && e.fn.startsWith("big."))) return false;
  return mayHoldSlotUndef(e) && !isThere(e) && testsMissing(L);
}

/** `e`, or what `why` says where it is missing. */
export function present(L: Lowerer, e: IrExpr, why: Missing): IrExpr {
  return mayBeMissing(L, e) ? { kind: "present", value: e, why, type: e.type, loc: e.loc } : e;
}

/** The receiver of `access`, whose member the program reads; `?.` has
 * tested it already. */
export function presentRecv(L: Lowerer, access: ts.PropertyAccessExpression, receiver: IrExpr): IrExpr {
  return access.questionDotToken ? receiver : present(L, receiver, { read: access.name.text });
}

/** The array or typed array behind a call that makes its iterator (`a.values()`,
 * `a[Symbol.iterator]()`): `node` is its expression, `e` its value. */
export function presentIterated(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (e.type.kind !== "array" && e.type.kind !== "bytes") return e;
  const access = node.parent;
  return present(L, e, ts.isPropertyAccessExpression(access) ? { read: access.name.text } : { text: NOT_ITERABLE_MSG });
}

/** `x in e` with `e` missing: V8's TypeError. */
export const presentForIn = (L: Lowerer, e: IrExpr, key: string): IrExpr =>
  present(L, e, { text: `Cannot use 'in' operator to search for '${key}' in undefined` });

/** ToObject of `e`, which Object.keys and its kin begin with. */
export const presentObject = (L: Lowerer, e: IrExpr): IrExpr => present(L, e, { text: "Cannot convert undefined or null to object" });

const ITERATING = "iterating a value holding undefined (Node throws a catchable TypeError: <the source> is not iterable — SEMANTICS.md S119 (a))";

/** A Map or Set being iterated: V8's `message`, or a named stop where V8's
 * spelling of the source is not rendered (null). */
export function presentIterable(L: Lowerer, e: IrExpr, message: string | null): IrExpr {
  return present(L, e, message === null ? { stop: ITERATING } : { text: message });
}

/** A tuple, class instance or record being iterated: V8's `message`, or the
 * one that names no source where its spelling is not rendered (null). */
export const presentIterableObject = (L: Lowerer, e: IrExpr, message: string | null): IrExpr => present(L, e, { text: message ?? NOT_ITERABLE_MSG });

/** The generator a loop drives: one that a `[Symbol.iterator]()` answered is
 * no iterator; one the source names is not iterable (`message`, as
 * presentIterable's). */
export function presentGenerator<T extends IrExpr>(L: Lowerer, e: T, message: string | null | { opened: true }): T {
  if (message !== null && typeof message === "object") return present(L, e, { text: "Result of the Symbol.iterator method is not an object" }) as T;
  return presentIterable(L, e, message) as T;
}

const DESTRUCTURING =
  "destructuring a value holding undefined (Node throws a catchable TypeError naming the source, which this tier does not spell here — SEMANTICS.md S119 (a))";
const PASS_TESTED: ReadonlySet<IrType["kind"]> = new Set(["bytes", "arraybuffer", "url", "searchParams"]);

/** The source of a pattern: V8's `message`, or a named stop where V8's
 * spelling of it is not rendered (null). The kinds unit U of S119 tests
 * have their own test. */
export function presentPattern(L: Lowerer, e: IrExpr, message: string | null): IrExpr {
  const tuple = e.type.kind === "record" && L.shapes.get(e.type.shapeId)?.tuple === true;
  return tuple || PASS_TESTED.has(e.type.kind) ? present(L, e, message === null ? { stop: DESTRUCTURING } : { text: message }) : e;
}

/** The source of `[a, b] = e`, whose array or string has no other test. */
export function presentArraySource(L: Lowerer, e: IrExpr, message: string): IrExpr {
  return e.type.kind === "array" || e.type.kind === "string" ? present(L, e, { text: message }) : presentPattern(L, e, message);
}

/** A bigint operand whose operator answers a number where it is missing. */
export const presentForNumber = (L: Lowerer, e: IrExpr): IrExpr => present(L, e, { stop: NUMBER_STOP });
