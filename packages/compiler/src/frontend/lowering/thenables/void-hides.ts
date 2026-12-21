/* Reads of a `() => void` function's result that cannot see what it
 * returned (SEMANTICS.md S083, #686).
 *
 * In void mode a void call's value is a voidResult, laid out as the given
 * union (undefined | Promise<void> | a void thenable, given-value.ts). The
 * union has no place for a number, a string, a boolean, null or an object
 * that cannot be a thenable: where a function returns one of those through
 * a void type, the register gets undefined (asGiven). So every observer of
 * a voidResult (a tag test: `===`, `== null`, truthiness, `typeof`,
 * `Object.is`; and every reader of undefined: printing, templates,
 * `String`, `Number`, `??`, operators, a cast or coercion to `undefined` or
 * `never`) would read undefined where Node reads the value.
 *
 * Where that can happen is decided on the lowered program, by the IR, not
 * by the syntax that got the value somewhere:
 *
 *   the observers   void-narrow.ts notes every observer's read of a
 *                   voidResult while lowering (`noteObservedVoid`),
 *                   whatever the value came from: a call, a variable, a
 *                   parameter, a ternary, a capture
 *   the loss        the register's reach (void-results.ts
 *                   `keptCallsMayHide`) follows every kept void call to
 *                   the void functions it can call, and asks whether one
 *                   of them returns (its `return`s, its `gives`
 *                   statements: a dropped concise body, a function
 *                   adapter's call) a value the given union has no place
 *                   for, or is a generator, or may be dynamic code's;
 *                   in void mode a dropped `null` is such a statement too
 *                   (`droppedUnit`)
 *
 * When both are there, every noted read is refused by name at compile time
 * (SC1090). Adoption (`await`, an async `return`, a then callback), stores
 * into another voidResult or a given-type place, the dynamic crossing and
 * a `Promise<void>` read are not observers; a hidden value reaching one of
 * those is the registered #686 divergence. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrFunction, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { unitEffects } from "../unit-values.js";
import { keptCallsMayHide } from "./void-results.js";

/** The refusal of an observer's read where a value may be hidden. */
export const HIDDEN_READ =
  "reading a '() => void' function's result as a value, in a program where such a function may return a value that is not kept (a number, a string, a boolean, null, an object that is no promise; #686)";
const HIDDEN_HINT = "a function typed as returning void may still return a value, which is not kept (declare the return type undefined, or compare a value)";

/** The observers' reads of a voidResult, per lowering, by place. */
const observedReads = new WeakMap<Lowerer, Map<string, SrcLoc>>();

/** Notes an observer's read of a voidResult at `loc`. */
export function noteObservedVoid(L: Lowerer, loc: SrcLoc): void {
  let reads = observedReads.get(L);
  if (reads === undefined) observedReads.set(L, (reads = new Map()));
  reads.set(`${loc.file}:${loc.start}:${loc.end}`, loc);
}

/** Refuses each noted read by name where a kept void call may hide a value
 * (`functions`: the whole lowered program, voidResult not yet erased). */
export function refuseHiddenReads(L: Lowerer, functions: readonly IrFunction[]): void {
  const reads = observedReads.get(L);
  if (reads === undefined || reads.size === 0 || !keptCallsMayHide(L, functions)) return;
  for (const loc of reads.values()) L.pushDiag(unsupportedDiag("SC1090", loc, HIDDEN_READ, HIDDEN_HINT));
}

/** The statements a void function's dropped unit result `value` becomes
 * (`() => null` seen as `() => void`): its effects. In void mode a null is
 * kept as what the function gives (an exprStmt marked `gives`), so the
 * reach above sees the value the given union has no place for. */
export function droppedUnit(L: Lowerer, value: IrExpr, loc: SrcLoc): IrStmt[] {
  if (value.type.kind === "nullT" && L.typeCtx.voidMode === true) return [{ kind: "exprStmt", expr: value, gives: true, loc }];
  return unitEffects(value, loc);
}
