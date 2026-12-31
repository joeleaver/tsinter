/* What a missing string does as the value of Buffer's `fill` and `alloc`
 * (GH #1199, SEMANTICS.md S119): undefined fills with zeros. */
import * as ts from "../../ts7/adapter.js";
import type { Missing } from "../../../ir/nodes.js";

/** A text that is one or two bytes of zero in `encoding`. */
export function zeroText(encoding: string): string {
  return encoding === "hex" ? "00" : encoding === "base64" || encoding === "base64url" ? "AA" : "\0";
}

/** `buf.fill(undefined, …)` with `numbers` numbers before the encoding (null:
 * none given). Node takes a string there for an encoding only behind a string
 * value, so with fewer than two it is the offset or the end, and refused.
 * `literal`: is the encoding `canonical`, whatever the source says? */
export function missingFill(encoding: ts.Expression | undefined, literal: boolean, canonical: string, numbers: number): Missing {
  if (encoding === undefined || numbers === 2) return { str: zeroText(canonical) };
  if (!literal || !ts.isStringLiteral(encoding)) {
    return { stop: "filling with a string holding undefined, the encoding where a number goes (Node throws a catchable TypeError — SEMANTICS.md S119 (a))" };
  }
  return { arg: `The "${numbers === 0 ? "offset" : "end"}" argument must be of type number. Received type string ('${encoding.text}')` };
}
