/* The dyn kinds whose ECMA-262 ToNumber throws (7.1.4: a Symbol or a BigInt
 * argument is a TypeError), with V8's messages. %w.dyn.toNumber — the
 * conversion unary `+` and ToLength ride — raises each as a catchable
 * TypeError before it converts anything. The BigInt kind exists only in a
 * module that holds bigints; there Number() (%w.dyn.numberCall) converts a
 * BigInt to a double instead, and only a symbol throws. */
import { DK } from "./dynb/layout.js";

/** [dyn kind, TypeError message] for every kind ToNumber refuses. */
export function toNumberThrowingKinds(bigModule: boolean): ReadonlyArray<readonly [number, string]> {
  const kinds: Array<readonly [number, string]> = [[DK.SYMBOL, "Cannot convert a Symbol value to a number"]];
  if (bigModule) kinds.push([DK.BIGINT, "Cannot convert a BigInt value to a number"]);
  return kinds;
}
