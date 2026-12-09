/* PathBuilder part: win32 resolve (it reads the cwd snapshot).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import { CH_SLASH, CH_BACKSLASH, CH_DOT, CH_COLON, CH_QUESTION } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../assembler/install-part.js";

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
      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.strRef());
      c.localGet(PARTS);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.else_();
      c.localGet(DEV);
      c.arrayLen();
      c.i32Eqz();
      c.ifResult(this.strRef());
      c.call(this.cwdSnapshotHelper());
      c.localSet(PATHB);
      c.i32Const(0);
      c.localSet(FAST);
      c.localGet(N);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(FAST);
      c.end();
      c.localGet(FAST);
      c.i32Eqz();
      c.localGet(N);
      c.i32Const(1);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(PARTS);
      c.f64Const(0);
      c.call(this.deps.stringVecGet());
      c.localSet(A0);
      // empty_or_dot = a0.len==0 || (a0.len==1 && a0.data[0]=='.') — the
      // right disjunct's own right operand reads a0.data[0], OOB when
      // a0.len==0: nested if throughout, never a bare i32.or/i32.and
      // (audit: this is exactly the shape a bare AND/OR must not take).
      c.localGet(A0);
      c.arrayLen();
      c.i32Eqz();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(A0);
      c.arrayLen();
      c.i32Const(1);
      c.i32Eq();
      c.ifResult(I32);
      c.localGet(A0);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_DOT);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.end();
      c.localSet(EMPTYORDOT);
      c.localGet(EMPTYORDOT);
      c.localGet(PATHB);
      c.arrayLen();
      c.i32Const(0);
      c.i32GtS();
      c.i32And();
      c.ifVoid();
      // both prior conjuncts already hold true (we're inside the if) —
      // FAST is simply this third term, no further AND needed.
      c.localGet(PATHB);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.localSet(FAST);
      c.end();
      c.end();
      c.localGet(FAST);
      c.ifVoid();
      // build a FRESH flipped copy — PATHB here IS the cached cwd
      // snapshot's own array (cwdSnapshotHelper's shared global); it
      // must never be mutated in place, or every later cwd read in
      // this program would see the flip too. NT/J are reused as plain
      // scratch (both are free at this point in the function: NT's own
      // use is later, after this early return already fires when FAST).
      c.localGet(PATHB);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(NT);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(PATHB);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(NT);
      c.localGet(K);
      c.localGet(PATHB);
      c.localGet(K);
      c.arrayGetU(strT);
      c.localTee(J);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(CH_BACKSLASH);
      c.else_();
      c.localGet(J);
      c.end();
      c.arraySet(strT);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(NT);
      c.return_();
      c.end();
      c.localGet(PATHB);
      c.else_();
      c.call(this.cwdSnapshotHelper());
      c.end();
      c.end();
      // the OUTER if (i>=0 ? stringVecGet(i) : the dev.len==0/else block
      // above) leaves ITS result here — consumed exactly once, at this
      // scope, not nested one level too deep inside the dev.len==0 else.
      c.localSet(PATHB);

      // scr_path.c's `if (arg->len == 0) { ...; continue; }` (i>=0 only —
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
      c.end(); // closes IF-2 ("is_sep(code)", opened its else at line 4858)
      c.end(); // closes IF-1 (the len==1 / isSep(code)-else three-way)
      // (the outer block/loop stay open — device reconciliation and
      // tail-building below are still part of THIS iteration's body)

      // device/dev reconciliation. A MISMATCH is the C's `continue` (skip
      // straight to the next i, never touching the tail/resolved_absolute
      // below) — NOT a `break`. Reusing K (dead here: the FAST branch that
      // owns it above either returned or fell through already) as a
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

      c.localGet(BREAKOUTER);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(TAIL);
      c.arrayLen();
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
      c.localGet(RESOLVEDABS);
      c.i32Eqz();
      c.i32Const(1);
      c.call(this.normalizeStringHelper());
      c.localSet(NORM);

      c.localGet(RESOLVEDABS);
      c.ifResult(this.strRef());
      c.i32Const(1);
      c.localGet(DEV);
      c.arrayLen();
      c.i32Add();
      c.localGet(NORM);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(DEV);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.localGet(DEV);
      c.arrayLen();
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(OUT);
      c.localGet(DEV);
      c.arrayLen();
      c.i32Const(1);
      c.i32Add();
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(NORM);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.else_();
      c.localGet(DEV);
      c.arrayLen();
      c.localGet(NORM);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(DEV);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.localGet(DEV);
      c.arrayLen();
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(NORM);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.arrayLen();
      c.i32Eqz();
      c.ifResult(this.strRef());
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.else_();
      c.localGet(OUT);
      c.end();
      c.end();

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
