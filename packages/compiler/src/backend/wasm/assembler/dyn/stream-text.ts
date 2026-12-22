/* A Readable.from stream's string element at a slot typed Buffer
 * (bytes-text.ts): the test both dyn walkers make, the Buffer the checked
 * copy answers, and the order a union tries its arms in, so that one with
 * a string arm keeps the string. */
import type { IrType } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import type { DynBuilder } from "../../dyn.js";
import type { BytesText } from "../../bytes-text.js";

/** With the walker's `$dyn` in local 0, leaves i32: is it a string a
 * Readable.from stream handed over. */
export function emitStreamTextIs(c: Code, dyn: DynBuilder): void {
  c.localGet(0);
  c.refTest(dyn.streamTextT());
}

/** Returns such a string's Buffer from the walker being emitted; falls
 * through for any other value. */
export function emitStreamTextExit(c: Code, dyn: DynBuilder, text: BytesText): void {
  emitStreamTextIs(c, dyn);
  c.ifVoid();
  c.localGet(0);
  c.call(text.ofBoxFn());
  c.return_();
  c.end();
}

/** The indices of a union's arms in the order a dyn value is tried against
 * them: canonical, but in a module with Readable.from streams (`live`) the
 * string arm comes first, since such a stream's string also matches a
 * Buffer arm. */
export function armOrder(arms: readonly IrType[], live: boolean): number[] {
  const all = arms.map((_, i) => i);
  if (!live) return all;
  const text = all.filter((i) => arms[i]!.kind === "string");
  return [...text, ...all.filter((i) => !text.includes(i))];
}
