/* %w.path.w32NormalizeRaw's tail (pathb/win32-normalize-raw.ts runs these
 * after the root steps): the normalized rest of the path and its fix-ups. */
import { CH_BACKSLASH, CH_DOT } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32NormalizeRawFrame } from "./frame.js";

/** TAIL = the normalized rest of the path after the root. */
export function emitNormalizeTail(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, LEN, ROOTEND, ISABS, TAIL, NORM } = f;
  // tail = root_end<len ? normalizeString(path[root_end,len), !is_absolute, true) : ""
  c.i32Const(0);
  c.arrayNewDefault(strT);
  c.localSet(TAIL);
  c.localGet(ROOTEND);
  c.localGet(LEN);
  c.i32LtS();
  c.ifVoid();
  c.localGet(LEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.arrayNewDefault(strT);
  c.localSet(NORM);
  c.localGet(NORM);
  c.i32Const(0);
  c.localGet(PATH);
  c.localGet(ROOTEND);
  c.localGet(LEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.arrayCopy(strT, strT);
  c.localGet(NORM);
  c.localGet(ISABS);
  c.i32Eqz();
  c.i32Const(1);
  c.call(this.normalizeStringHelper());
  c.localSet(TAIL);
  c.end();
}

/** An empty relative tail becomes "."; a trailing separator is kept. */
export function emitTailFixups(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, LEN, ISABS, TAIL, NORM } = f;

  c.localGet(TAIL);
  c.arrayLen();
  c.i32Eqz();
  c.localGet(ISABS);
  c.i32Eqz();
  c.i32And();
  c.ifVoid();
  c.i32Const(1);
  c.arrayNewDefault(strT);
  c.localSet(TAIL);
  c.localGet(TAIL);
  c.i32Const(0);
  c.i32Const(CH_DOT);
  c.arraySet(strT);
  c.end();
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();
  c.localGet(PATH);
  c.localGet(LEN);
  c.i32Const(1);
  c.i32Sub();
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.ifVoid();
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Const(1);
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(NORM);
  c.localGet(NORM);
  c.i32Const(0);
  c.localGet(TAIL);
  c.i32Const(0);
  c.localGet(TAIL);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(NORM);
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(NORM);
  c.localSet(TAIL);
  c.end();
  c.end();
}
