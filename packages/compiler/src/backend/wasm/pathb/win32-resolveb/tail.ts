/* %w.path.win32Resolve's last per-iteration steps (pathb/win32-resolve.ts
 * runs them in order after root.ts): device reconciliation and the tail. */
import { I32 } from "../../module.js";
import { CH_BACKSLASH } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32ResolveFrame } from "./frame.js";

/** Reconciles this pathb's device with dev: a mismatch sets K (CONTINUEITER),
 * a first device is adopted. */
export function emitDeviceReconcile(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, DEV, DEVICE, K } = f;
  // device/dev reconciliation. A MISMATCH is the C's `continue` (skip
  // straight to the next i, never touching the tail/resolved_absolute
  // below) — NOT a `break`. Reusing K (dead here: the FAST branch that
  // owns it (pick-pathb.ts) either returned or fell through already) as a
  // CONTINUEITER flag, kept structurally separate from BREAKOUTER.
  c.i32Const(0);
  c.localSet(K);
  c.localGet(DEVICE);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();
  c.localGet(DEV);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();
  c.localGet(DEVICE);
  c.arrayLen();
  c.localGet(DEV);
  c.arrayLen();
  c.i32Eq();
  c.i32Eqz();
  c.ifResult(I32);
  c.i32Const(1);
  c.else_();
  c.localGet(DEVICE);
  c.localGet(DEV);
  c.localGet(DEV);
  c.arrayLen();
  c.call(this.w32IeqHelper());
  c.i32Eqz();
  c.end();
  c.ifVoid();
  c.i32Const(1);
  c.localSet(K); // CONTINUEITER = true (device mismatch)
  c.end();
  c.else_();
  c.localGet(DEVICE);
  c.localSet(DEV);
  c.end();
  c.end();
}

/** Unless skipped, prepends this pathb's rest to the tail and records
 * resolved_absolute (or sets BREAKOUTER); closes the iteration's guards. */
export function emitTail(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, strT, DEV, TAIL, RESOLVEDABS, PATHB, PLEN, ROOTEND, ISABS, BREAKOUTER, K, NT } = f;
  c.localGet(K);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(BREAKOUTER);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(RESOLVEDABS);
  c.ifVoid();
  c.localGet(DEV);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();
  c.i32Const(1);
  c.localSet(BREAKOUTER);
  c.end();
  c.else_();
  // resolvedTail = path[root_end,len) + '\\' + tail
  c.localGet(PLEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.i32Const(1);
  c.i32Add();
  c.localGet(TAIL);
  c.arrayLen();
  c.i32Add();
  c.arrayNewDefault(strT);
  c.localSet(NT);
  c.localGet(NT);
  c.i32Const(0);
  c.localGet(PATHB);
  c.localGet(ROOTEND);
  c.localGet(PLEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.arrayCopy(strT, strT);
  c.localGet(NT);
  c.localGet(PLEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.i32Const(CH_BACKSLASH);
  c.arraySet(strT);
  c.localGet(NT);
  c.localGet(PLEN);
  c.localGet(ROOTEND);
  c.i32Sub();
  c.i32Const(1);
  c.i32Add();
  c.localGet(TAIL);
  c.i32Const(0);
  c.localGet(TAIL);
  c.arrayLen();
  c.arrayCopy(strT, strT);
  c.localGet(NT);
  c.localSet(TAIL);
  c.localGet(ISABS);
  c.localSet(RESOLVEDABS);
  c.localGet(ISABS);
  c.localGet(DEV);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.i32And();
  c.ifVoid();
  c.i32Const(1);
  c.localSet(BREAKOUTER);
  c.end(); // closes "is_absolute && dev.len>0"
  c.end(); // closes "if(resolvedAbs) {...} else {...}"
  c.end(); // closes "if(!BREAKOUTER)"
  c.end(); // closes "if(!CONTINUEITER)" (K==0)
  c.end(); // closes "if(PATHB.length>0)" (arg->len==0 continue stand-in)
}
