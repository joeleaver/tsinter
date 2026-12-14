/* PathBuilder part: win32 resolve (it reads the cwd snapshot).
 *
 * win32ResolveHelper holds the locals and the scan loop's own control, and
 * runs the body's steps in order; each step's emitter lives in
 * win32-resolveb/ (pick-pathb; root: the empty-argument guard and
 * root_end/is_absolute/device; tail: device reconciliation and the tail;
 * finish: the joined result) and reads the shared state from one
 * Win32ResolveFrame (win32-resolveb/frame.ts).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import type { Win32ResolveFrame } from "./win32-resolveb/frame.js";
import { emitPickPathb } from "./win32-resolveb/pick-pathb.js";
import { emitRootPrelude, emitSepLedRoot, emitDriveRoot } from "./win32-resolveb/root.js";
import { emitDeviceReconcile, emitTail } from "./win32-resolveb/tail.js";
import { emitJoinResult } from "./win32-resolveb/finish.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32ResolvePart = {
  /** `%w.path.win32Resolve(parts) -> str` — scr_path_win32_resolve.
   * TWO measured departures from a literal transcription, both stated
   * here rather than left implicit:
   * (1) the loop's own C condition is `for (i=n-1; i>=-1; i--)` — NO
   *     `&& !resolved_absolute` guard (unlike posix resolve) — because
   *     an absolute segment alone does not stop the scan: win32 keeps
   *     looking for a CONSISTENT drive letter until it also has a
   *     device, via the explicit `if (resolved_absolute) { if (dev.len
   *     > 0) break; }` inside the body. This port keeps that shape
   *     exactly (a BREAK_OUTER flag checked once per iteration at loop-
   *     top level, set from two places: this early-break and the
   *     later `if (is_absolute && dev.len>0) break`).
   * (2) the `i==-1, dev.len!=0` branch's `getenv("=C:")`-style hidden
   *     per-drive cwd lookup is a Windows CRT feature this tier's own
   *     header says is compile-time `#ifdef`'d to POSIX behaviour
   *     (§ file header, the `#ifndef _WIN32` fast-path flip) — on the
   *     POSIX host this always compiles to, `getenv("=X:")` returns
   *     NULL unconditionally, so `dcwd && *dcwd` is always false and
   *     the C itself always falls through to `scr_path_cwd`. This port
   *     goes straight there, never modelling a getenv call that could
   *     never succeed on this tier's actual target. */
  win32ResolveHelper(): number {
    return this.cached("win32Resolve", [this.deps.stringVecRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PARTS = 0;
      const N = 1;
      const I = 2;
      const DEV = 3;
      const TAIL = 4;
      const RESOLVEDABS = 5;
      const PATHB = 6;
      const FAST = 8;
      const A0 = 9;
      const EMPTYORDOT = 10;
      const PLEN = 11;
      const ROOTEND = 12;
      const DEVICE = 13;
      const ISABS = 14;
      const CODE = 15;
      const J = 16;
      const LAST = 17;
      const FPSTART = 18;
      const FPLEN = 19;
      const BREAKOUTER = 20;
      const K = 21;
      const NORM = 22;
      const OUT = 23;
      const NT = 25;
      const strT = this.strType();
      const vi = this.deps.stringVecInfo();
      const f: Win32ResolveFrame = {
        c, strT, PARTS, N, I, DEV, TAIL, RESOLVEDABS, PATHB, FAST, A0, EMPTYORDOT, PLEN, ROOTEND, DEVICE, ISABS, CODE,
        J, LAST, FPSTART, FPLEN, BREAKOUTER, K, NORM, OUT, NT,
      };

      c.localGet(PARTS);
      c.structGet(vi.struct, LEN);
      c.localSet(N);
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.localSet(TAIL);
      c.i32Const(0);
      c.localSet(RESOLVEDABS);

      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(-1);
      c.i32LtS();
      c.brIf(1);

      c.i32Const(0);
      c.localSet(BREAKOUTER);
      emitPickPathb.call(this, f);
      emitRootPrelude.call(this, f);
      emitSepLedRoot.call(this, f);
      emitDriveRoot.call(this, f);
      emitDeviceReconcile.call(this, f);
      emitTail.call(this, f);

      c.localGet(BREAKOUTER);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      emitJoinResult.call(this, f);

      this.mb.setBody(
        idx,
        [
          I32, // 1 N
          I32, // 2 I
          this.strRef(), // 3 DEV
          this.strRef(), // 4 TAIL
          I32, // 5 RESOLVEDABS
          this.strRef(), // 6 PATHB
          I32, // 7 ARGLEN (unused directly; kept for index-plan parity)
          I32, // 8 FAST
          this.strRef(), // 9 A0
          I32, // 10 EMPTYORDOT
          I32, // 11 PLEN
          I32, // 12 ROOTEND
          this.strRef(), // 13 DEVICE
          I32, // 14 ISABS
          I32, // 15 CODE
          I32, // 16 J
          I32, // 17 LAST
          I32, // 18 FPSTART
          I32, // 19 FPLEN
          I32, // 20 BREAKOUTER
          I32, // 21 K
          this.strRef(), // 22 NORM
          this.strRef(), // 23 OUT
          I32, // 24 POS (unused directly; kept for index-plan parity)
          this.strRef(), // 25 NT
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    win32ResolveHelper: (typeof pathWin32ResolvePart)["win32ResolveHelper"];
  }
}
