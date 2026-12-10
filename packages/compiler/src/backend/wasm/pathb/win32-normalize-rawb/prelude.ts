/* %w.path.w32NormalizeRaw's first steps (pathb/win32-normalize-raw.ts runs
 * them in order before unc-root.ts): the short inputs and the root state. */
import { CH_SLASH, CH_BACKSLASH, CH_DOT } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32NormalizeRawFrame } from "./frame.js";

/** The empty and one-character inputs, each answered and returned at once. */
export function emitShortPath(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, LEN } = f;
  c.localGet(PATH);
  c.arrayLen();
  c.localSet(LEN);
  // len==0 -> "." (scr_path.c:552-555). THE 3D THREE-WAY ORACLE
  // CAUGHT A REAL BUG HERE: this pushed CH_BACKSLASH ('\\') instead
  // of CH_DOT ('.'), so path.win32.normalize("") answered "\\"
  // instead of Node's "." — none of the 9-program differential tier
  // nor the committed path-cases.txt fuzz corpus calls normalize on
  // a bare empty string (the len==1 case right below, "a single
  // FORWARD slash normalizes", is a different branch entirely and
  // was already correct).
  c.localGet(LEN);
  c.i32Eqz();
  c.ifVoid();
  c.i32Const(CH_DOT);
  c.arrayNewFixed(strT, 1);
  c.return_();
  c.end();
  c.localGet(LEN);
  c.i32Const(1);
  c.i32Eq();
  c.ifVoid();
  c.localGet(PATH);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.i32Const(CH_SLASH);
  c.i32Eq();
  c.ifResult(this.strRef());
  c.i32Const(CH_BACKSLASH);
  c.arrayNewFixed(strT, 1);
  c.else_();
  c.localGet(PATH);
  c.end();
  c.return_();
  c.end();
}

/** Resets root_end / has_dev / is_absolute / dev and reads path[0] into CODE. */
export function emitRootReset(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, ROOTEND, HASDEV, ISABS, CODE, DEV } = f;
  c.i32Const(0);
  c.localSet(ROOTEND);
  c.i32Const(0);
  c.localSet(HASDEV);
  c.i32Const(0);
  c.localSet(ISABS);
  c.i32Const(0);
  c.arrayNewDefault(strT);
  c.localSet(DEV);
  c.localGet(PATH);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.localSet(CODE);
}
