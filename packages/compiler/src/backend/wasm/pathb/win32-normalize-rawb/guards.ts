/* %w.path.w32NormalizeRaw's early-return guards (pathb/win32-normalize-raw.ts
 * runs them after tail.ts, before finish.ts): CVE-2024-36139 and the
 * reserved-name prefix. */
import { I32 } from "../../module.js";
import { CH_BACKSLASH, CH_DOT, CH_COLON } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32NormalizeRawFrame } from "./frame.js";

/** The CVE-2024-36139 guard: a relative, device-less path whose tail has a
 * colon (so it would read as a drive or stream) gets a `.\` prefix
 * (returns). */
export function emitCveGuard(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, LEN, HASDEV, ISABS, TAIL, RESULT, INDEX } = f;
  // CVE-2024-36139 guard
  c.localGet(ISABS);
  c.i32Eqz();
  c.localGet(HASDEV);
  c.i32Eqz();
  c.i32And();
  c.ifVoid();
  c.localGet(PATH);
  c.i32Const(0);
  c.call(this.w32ColonIndexHelper());
  c.i32Const(0);
  c.i32GeS();
  c.ifVoid();
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Const(2);
  c.i32GeS();
  c.ifVoid(); // len>=2 guards tail[0]/tail[1] below (audit: nested if)
  c.localGet(TAIL);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.call(this.w32IsDeviceRootHelper());
  c.ifVoid();
  c.localGet(TAIL);
  c.i32Const(1);
  c.arrayGetU(strT);
  c.i32Const(CH_COLON);
  c.i32Eq();
  c.ifVoid();
  c.i32Const(2);
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(RESULT);
  c.localGet(RESULT);
  c.i32Const(0);
  c.i32Const(CH_DOT);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(1);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(2);
  c.localGet(TAIL);
  c.i32Const(0);
  c.localGet(TAIL);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(RESULT);
  c.return_();
  c.end(); // closes "tail[1]==':'"
  c.end(); // closes "isDeviceRoot(tail[0])"
  c.end(); // closes "tail.len>=2"
  c.localGet(PATH);
  c.i32Const(0);
  c.call(this.w32ColonIndexHelper());
  c.localSet(INDEX);
  c.block();
  c.loop();
  c.localGet(INDEX);
  c.i32Const(-1);
  c.i32Eq();
  c.brIf(1);
  // index==len-1 || is_sep(path[index+1]) — the right operand reads
  // path[index+1], OOB exactly when index==len-1 (audit: nested if,
  // never a bare i32.or, since the left disjunct being true is
  // precisely the case that makes the right unsafe to evaluate).
  c.localGet(INDEX);
  c.localGet(LEN);
  c.i32Const(1);
  c.i32Sub();
  c.i32Eq();
  c.ifResult(I32);
  c.i32Const(1);
  c.else_();
  c.localGet(PATH);
  c.localGet(INDEX);
  c.i32Const(1);
  c.i32Add();
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.end();
  c.ifVoid();
  c.i32Const(2);
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(RESULT);
  c.localGet(RESULT);
  c.i32Const(0);
  c.i32Const(CH_DOT);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(1);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(2);
  c.localGet(TAIL);
  c.i32Const(0);
  c.localGet(TAIL);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(RESULT);
  c.return_();
  c.end();
  c.localGet(PATH);
  c.localGet(INDEX);
  c.i32Const(1);
  c.i32Add();
  c.call(this.w32ColonIndexHelper());
  c.localSet(INDEX);
  c.br(0);
  c.end();
  c.end();
  c.end();
  c.end();
}

/** The reserved-name device-less prefix: `.\` + dev + tail (returns). */
export function emitReservedPrefix(this: PathBuilder, f: Win32NormalizeRawFrame): void {
  const { c, strT, PATH, DEV, CI, TAIL, RESULT } = f;
  // the reserved-name device-less prefix
  c.localGet(PATH);
  c.i32Const(0);
  c.call(this.w32ColonIndexHelper());
  c.localSet(CI);
  c.localGet(PATH);
  c.localGet(CI);
  c.call(this.w32IsReservedHelper());
  c.ifVoid();
  c.i32Const(2);
  c.localGet(DEV);
  c.arrayLen();
  c.i32Add();
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(RESULT);
  c.localGet(RESULT);
  c.i32Const(0);
  c.i32Const(CH_DOT);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(1);
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(RESULT);
  c.i32Const(2);
  c.localGet(DEV);
  c.i32Const(0);
  c.localGet(DEV);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(RESULT);
  c.i32Const(2);
  c.localGet(DEV);
  c.arrayLen();
  c.i32Add();
  c.localGet(TAIL);
  c.i32Const(0);
  c.localGet(TAIL);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(RESULT);
  c.return_();
  c.end();
}
