/* A Readable.from stream's string element at a slot typed Buffer
 * (STREAM_TEXT's note, dynb/layout.ts): the test both dyn walkers make,
 * the bytes the checked copy builds, and the order a union tries its arms
 * in, so that one with a string arm keeps the string. */
import type { IrType } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import type { DynBuilder } from "../../dyn.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, STREAM_TEXT } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import { emitFlatCast } from "../../stringsb/flat.js";

/** With the walker's `$dyn` in local 0 (non-null), leaves i32: is it a
 * string a Readable.from stream handed over. */
export function emitStreamTextIs(c: Code, dyn: DynBuilder): void {
  c.localGet(0);
  c.structGet(dyn.dynT(), DYN_KIND);
  c.i32Const(DK.STR);
  c.i32Eq();
  c.ifResult(I32);
  c.localGet(0);
  c.structGet(dyn.dynT(), DYN_NUM);
  c.f64Const(STREAM_TEXT);
  c.f64Eq();
  c.else_();
  c.i32Const(0);
  c.end();
}

/** Returns the utf8 bytes of such a string from the walker being emitted;
 * falls through for any other value. `fromStrUtf8` is `(str) -> bytes`. */
export function emitStreamTextExit(c: Code, dyn: DynBuilder, strType: number, fromStrUtf8: number): void {
  emitStreamTextIs(c, dyn);
  c.ifVoid();
  c.localGet(0);
  c.structGet(dyn.dynT(), DYN_REF);
  emitFlatCast(c, strType);
  c.call(fromStrUtf8);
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
