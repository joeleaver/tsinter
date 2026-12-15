/* %w.path.win32Resolve's root steps (pathb/win32-resolve.ts runs them in
 * order after pick-pathb.ts): root_end, is_absolute and device of PATHB. */
import { CH_BACKSLASH, CH_DOT, CH_COLON, CH_QUESTION } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32ResolveFrame } from "./frame.js";

/** Opens the empty-argument guard (closed by emitTail), then resets
 * root_end/is_absolute/device for PATHB, settles the one-character case and
 * opens the is_sep(code) arm. */
export function emitRootPrelude(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, strT, PATHB, PLEN, ROOTEND, DEVICE, ISABS, CODE } = f;
  // The C runtime's `if (arg->len == 0) { ...; continue; }` (i>=0 only —
  // a positional argument that is the empty string skips the ENTIRE
  // rest of this iteration, never touching root_end/device/tail; the
  // i==-1 branches (cwd / per-drive env fallback) never produce an
  // empty pathb, so gating the WHOLE remaining body on PATHB being
  // non-empty is a faithful, universal stand-in for that `continue`).
  // THE 3D THREE-WAY ORACLE CAUGHT THIS AS A REAL BUG: this guard was
  // MISSING entirely, so `path.win32.resolve("")` read PATHB[0] on a
  // zero-length array (path.win32.resolve("") skips its only
  // argument via this exact C continue, then falls through to the
  // cwd fast path) -- an out-of-bounds trap, not caught by the 9-
  // program differential tier (1610 never calls resolve with an
  // empty positional argument).
  c.localGet(PATHB);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();

  // compute root_end/is_absolute/device for THIS pathb
  c.localGet(PATHB);
  c.arrayLen();
  c.localSet(PLEN);
  c.i32Const(0);
  c.localSet(ROOTEND);
  c.i32Const(0);
  c.arrayNewDefault(strT);
  c.localSet(DEVICE);
  c.i32Const(0);
  c.localSet(ISABS);
  c.localGet(PATHB);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.localSet(CODE);

  c.localGet(PLEN);
  c.i32Const(1);
  c.i32Eq();
  c.ifVoid();
  c.localGet(CODE);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.ifVoid();
  c.i32Const(1);
  c.localSet(ROOTEND);
  c.i32Const(1);
  c.localSet(ISABS);
  c.end();
  c.else_();
  c.localGet(CODE);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.ifVoid();
  c.i32Const(1);
  c.localSet(ISABS);
}

/** The rest of the is_sep(code) arm: a `\\`-led UNC root or device root,
 * else a lone separator (root_end 1). */
export function emitSepLedRoot(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, strT, PATHB, PLEN, ROOTEND, DEVICE, J, LAST, FPSTART, FPLEN } = f;
  c.localGet(PATHB);
  c.i32Const(1);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.ifVoid();
  c.i32Const(2);
  c.localSet(J);
  c.i32Const(2);
  c.localSet(LAST);
  c.block();
  c.loop();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(PATHB);
  c.localGet(J);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.brIf(1);
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.localSet(J);
  c.br(0);
  c.end();
  c.end();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32LtS();
  c.localGet(J);
  c.localGet(LAST);
  c.i32Ne();
  c.i32And();
  c.ifVoid();
  c.localGet(LAST);
  c.localSet(FPSTART);
  c.localGet(J);
  c.localGet(LAST);
  c.i32Sub();
  c.localSet(FPLEN);
  c.localGet(J);
  c.localSet(LAST);
  c.block();
  c.loop();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(PATHB);
  c.localGet(J);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.i32Eqz();
  c.brIf(1);
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.localSet(J);
  c.br(0);
  c.end();
  c.end();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32LtS();
  c.localGet(J);
  c.localGet(LAST);
  c.i32Ne();
  c.i32And();
  c.ifVoid();
  c.localGet(J);
  c.localSet(LAST);
  c.block();
  c.loop();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(PATHB);
  c.localGet(J);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.brIf(1);
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.localSet(J);
  c.br(0);
  c.end();
  c.end();
  c.localGet(J);
  c.localGet(PLEN);
  c.i32Eq();
  c.localGet(J);
  c.localGet(LAST);
  c.i32Ne();
  c.i32Or();
  c.ifVoid();
  c.localGet(FPLEN);
  c.i32Const(1);
  c.i32Eq();
  c.localGet(PATHB);
  c.localGet(FPSTART);
  c.arrayGetU(strT);
  c.i32Const(CH_DOT);
  c.i32Eq();
  c.localGet(PATHB);
  c.localGet(FPSTART);
  c.arrayGetU(strT);
  c.i32Const(CH_QUESTION);
  c.i32Eq();
  c.i32Or();
  c.i32And();
  c.i32Eqz();
  c.ifVoid();
  // a UNC root
  c.i32Const(3);
  c.localGet(FPLEN);
  c.i32Add();
  c.localGet(J);
  c.localGet(LAST);
  c.i32Sub();
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(DEVICE);
  c.localGet(DEVICE);
  c.i32Const(0);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(DEVICE);
  c.i32Const(1);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(DEVICE);
  c.i32Const(2);
  c.localGet(PATHB);
  c.localGet(FPSTART);
  c.localGet(FPLEN);
  c.arrayCopy(strT, strT);
  c.localGet(DEVICE);
  c.i32Const(2);
  c.localGet(FPLEN);
  c.i32Add();
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(DEVICE);
  c.i32Const(3);
  c.localGet(FPLEN);
  c.i32Add();
  c.localGet(PATHB);
  c.localGet(LAST);
  c.localGet(J);
  c.localGet(LAST);
  c.i32Sub();
  c.arrayCopy(strT, strT);
  c.localGet(J);
  c.localSet(ROOTEND);
  c.else_();
  // a device root (\\.\PHYSICALDRIVE0 style)
  c.i32Const(2);
  c.localGet(FPLEN);
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(DEVICE);
  c.localGet(DEVICE);
  c.i32Const(0);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(DEVICE);
  c.i32Const(1);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(DEVICE);
  c.i32Const(2);
  c.localGet(PATHB);
  c.localGet(FPSTART);
  c.localGet(FPLEN);
  c.arrayCopy(strT, strT);
  c.i32Const(4);
  c.localSet(ROOTEND);
  c.end();
  c.end();
  c.end();
  c.end();
  c.else_();
  c.i32Const(1);
  c.localSet(ROOTEND);
  c.end();
}

/** The not-separator arm: a `X:` drive root, absolute when a separator
 * follows; then closes the root three-way. */
export function emitDriveRoot(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, strT, PATHB, PLEN, ROOTEND, DEVICE, ISABS, CODE } = f;
  c.else_();
  c.localGet(CODE);
  c.call(this.w32IsDeviceRootHelper());
  c.localGet(PATHB);
  c.i32Const(1);
  c.arrayGetU(strT);
  c.i32Const(CH_COLON);
  c.i32Eq();
  c.i32And();
  c.ifVoid();
  c.i32Const(2);
  c.arrayNewDefault(strT);
  c.localSet(DEVICE);
  c.localGet(DEVICE);
  c.i32Const(0);
  c.localGet(PATHB);
  c.i32Const(0);
  c.i32Const(2);
  c.arrayCopy(strT, strT);
  c.i32Const(2);
  c.localSet(ROOTEND);
  // len>2 && is_sep(pathb[2]) — nested if, not i32.and (audit)
  c.localGet(PLEN);
  c.i32Const(2);
  c.i32GtS();
  c.ifVoid();
  c.localGet(PATHB);
  c.i32Const(2);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.ifVoid();
  c.i32Const(1);
  c.localSet(ISABS);
  c.i32Const(3);
  c.localSet(ROOTEND);
  c.end(); // closes "is_sep(pathb[2])"
  c.end(); // closes "len>2"
  c.end(); // closes "is_device_root(code) && path[1]==':'" (IF-2's else)
  c.end(); // closes IF-2 ("is_sep(code)", opened its else at emitDriveRoot's top)
  c.end(); // closes IF-1 (the len==1 / isSep(code)-else three-way)
  // (the outer block/loop stay open — device reconciliation and
  // tail-building (tail.ts) are still part of THIS iteration's body)
}
