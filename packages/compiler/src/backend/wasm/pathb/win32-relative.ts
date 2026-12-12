/* PathBuilder part: win32 relative.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_BACKSLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32RelativePart = {
  /** `%w.path.win32Relative(from, to) -> str` — scr_path_win32_
   * relative. NOT a copy of posix relative's structure: win32 case-
   * folds both sides for comparison (via fresh lowered copies — the
   * OUTPUT slices still come from the ORIGINAL resolved strings, never
   * the folded ones), trims leading/trailing backslashes on BOTH sides
   * (posix hardcodes a single leading '/'), and has a genuine extra arm
   * posix's version does not: `if (i != length) { if (last_common_sep
   * == -1) result = toOrig; }` — a mismatch before any common separator
   * returns the WHOLE resolved `to`, verbatim. `result` is modelled as
   * a HASRESULT flag (a GC ref has no cheap "not yet computed" sentinel
   * here) rather than the C's NULL check. */
  win32RelativeHelper(): number {
    return this.cached("win32Relative", [this.strRef(), this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const FROM = 0;
      const TO = 1;
      const RFROM = 2;
      const RTO = 3;
      const FLOW = 4;
      const TLOW = 5;
      const FROMSTART = 6;
      const FROMEND = 7;
      const FROMLEN = 8;
      const TOSTART = 9;
      const TOEND = 10;
      const TOLEN = 11;
      const LENGTH = 12;
      const I = 13;
      const LASTCOMMONSEP = 14;
      const RESULT = 15;
      const HASRESULT = 16;
      const K = 17;
      const SCRATCH = 19;
      const O = 20;
      const J = 21;
      const PACK = 22;
      const strT = this.strType();

      c.localGet(FROM);
      c.localGet(TO);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();

      c.f64Const(1);
      c.call(this.deps.stringVecNewLen());
      c.localSet(PACK);
      c.localGet(PACK);
      c.f64Const(0);
      c.localGet(FROM);
      c.call(this.deps.stringVecSet());
      c.localGet(PACK);
      c.call(this.win32ResolveHelper());
      c.localSet(RFROM);
      c.f64Const(1);
      c.call(this.deps.stringVecNewLen());
      c.localSet(PACK);
      c.localGet(PACK);
      c.f64Const(0);
      c.localGet(TO);
      c.call(this.deps.stringVecSet());
      c.localGet(PACK);
      c.call(this.win32ResolveHelper());
      c.localSet(RTO);

      c.localGet(RFROM);
      c.localGet(RTO);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();

      // lowered copies (ASCII-only, matching w32Lower's own divergence)
      c.localGet(RFROM);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(FLOW);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(RFROM);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(FLOW);
      c.localGet(K);
      c.localGet(RFROM);
      c.localGet(K);
      c.arrayGetU(strT);
      c.call(this.w32LowerHelper());
      c.arraySet(strT);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(RTO);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(TLOW);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(RTO);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(TLOW);
      c.localGet(K);
      c.localGet(RTO);
      c.localGet(K);
      c.arrayGetU(strT);
      c.call(this.w32LowerHelper());
      c.arraySet(strT);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();

      c.localGet(FLOW);
      c.localGet(TLOW);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();

      // trim leading/trailing backslashes (BOTH sides)
      c.i32Const(0);
      c.localSet(FROMSTART);
      c.block();
      c.loop();
      c.localGet(FROMSTART);
      c.localGet(FLOW);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(FLOW);
      c.localGet(FROMSTART);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Ne();
      c.brIf(1);
      c.localGet(FROMSTART);
      c.i32Const(1);
      c.i32Add();
      c.localSet(FROMSTART);
      c.br(0);
      c.end();
      c.end();
      c.localGet(FLOW);
      c.arrayLen();
      c.localSet(FROMEND);
      c.block();
      c.loop();
      c.localGet(FROMEND);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(FROMSTART);
      c.i32LeS();
      c.brIf(1);
      c.localGet(FLOW);
      c.localGet(FROMEND);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Ne();
      c.brIf(1);
      c.localGet(FROMEND);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(FROMEND);
      c.br(0);
      c.end();
      c.end();
      c.localGet(FROMEND);
      c.localGet(FROMSTART);
      c.i32Sub();
      c.localSet(FROMLEN);

      c.i32Const(0);
      c.localSet(TOSTART);
      c.block();
      c.loop();
      c.localGet(TOSTART);
      c.localGet(TLOW);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(TLOW);
      c.localGet(TOSTART);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Ne();
      c.brIf(1);
      c.localGet(TOSTART);
      c.i32Const(1);
      c.i32Add();
      c.localSet(TOSTART);
      c.br(0);
      c.end();
      c.end();
      c.localGet(TLOW);
      c.arrayLen();
      c.localSet(TOEND);
      c.block();
      c.loop();
      c.localGet(TOEND);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(TOSTART);
      c.i32LeS();
      c.brIf(1);
      c.localGet(TLOW);
      c.localGet(TOEND);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Ne();
      c.brIf(1);
      c.localGet(TOEND);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(TOEND);
      c.br(0);
      c.end();
      c.end();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.i32Sub();
      c.localSet(TOLEN);

      c.localGet(FROMLEN);
      c.localGet(TOLEN);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(FROMLEN);
      c.else_();
      c.localGet(TOLEN);
      c.end();
      c.localSet(LENGTH);

      c.i32Const(-1);
      c.localSet(LASTCOMMONSEP);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENGTH);
      c.i32GeS();
      c.brIf(1);
      c.localGet(FLOW);
      c.localGet(FROMSTART);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.localGet(TLOW);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Ne();
      c.brIf(1);
      c.localGet(FLOW);
      c.localGet(FROMSTART);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(LASTCOMMONSEP);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.i32Const(0);
      c.localSet(HASRESULT);
      c.localGet(I);
      c.localGet(LENGTH);
      c.i32Ne();
      c.ifVoid();
      c.localGet(LASTCOMMONSEP);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(RTO);
      c.localSet(RESULT);
      c.i32Const(1);
      c.localSet(HASRESULT);
      c.end();
      c.else_();
      c.localGet(TOLEN);
      c.localGet(LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.localGet(TLOW);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(RTO);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.i32Const(1);
      c.localSet(HASRESULT);
      c.else_();
      c.localGet(I);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(RTO);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.localGet(I);
      c.i32Add();
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.i32Const(1);
      c.localSet(HASRESULT);
      c.end();
      c.end();
      c.end();
      // THE 3D THREE-WAY ORACLE CAUGHT A REAL BUG HERE: the "else if"
      // below used posix.relative's own rule (`i===0 -> lastCommonSep=0`)
      // instead of win32.relative's OWN rule (Node's real source: `else
      // if (i===2) lastCommonSep=3`, "we get here if `to` is the device
      // root", e.g. from='C:\\foo\\bar' to='C:\\') — a DIFFERENT
      // function, DIFFERENT absolute constants, not a copy-paste-safe
      // shared shape despite the surrounding structure looking twin-
      // symmetric with posix's own branch. Example that reddened this:
      // win32.relative("x.CON/prn/", "x.") needs lastCommonSep=3 (i==2
      // here) to answer "..\\.." — the wrong rule left it unset (-1),
      // which the safety net two blocks below then coerced to 0, and the
      // wrong suffix start appended a stray "x." onto the correct answer.
      c.localGet(HASRESULT);
      c.i32Eqz();
      c.localGet(FROMLEN);
      c.localGet(LENGTH);
      c.i32GtS();
      c.i32And();
      c.ifVoid();
      c.localGet(FLOW);
      c.localGet(FROMSTART);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(LASTCOMMONSEP);
      c.else_();
      c.localGet(I);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(3);
      c.localSet(LASTCOMMONSEP);
      c.end();
      c.end();
      c.end();
      c.localGet(HASRESULT);
      c.i32Eqz();
      c.localGet(LASTCOMMONSEP);
      c.i32Const(-1);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(LASTCOMMONSEP);
      c.end();
      c.end();

      c.localGet(HASRESULT);
      c.ifVoid();
      c.localGet(RESULT);
      c.return_();
      c.end();

      // trailer: ".." per remaining from-segment, then the to suffix.
      // Same bound shape as relativeHelper (posix); FIXED there for the
      // same reason (fromEnd - lastCommonSep - 1, not fromEnd - 1 +
      // lastCommonSep) even though NOT independently exploitable here:
      // this function's own safety net two blocks above already forces
      // lastCommonSep to 0 whenever it would otherwise be -1 (Node's own
      // win32.relative does the same coercion, unlike posix.relative),
      // so lastCommonSep is never negative by this point and the two
      // formulas agree (equal at 0, and the WRONG formula only ever
      // under-counts when lastCommonSep is negative). Fixed anyway for
      // consistency with the twin function, not asserted as a live bug.
      c.localGet(FROMEND);
      c.localGet(LASTCOMMONSEP);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.i32Const(3);
      c.i32Mul();
      c.localGet(RTO);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(O);
      c.localGet(FROMSTART);
      c.localGet(LASTCOMMONSEP);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(FROMEND);
      c.i32GtS();
      c.brIf(1);
      c.localGet(J);
      c.localGet(FROMEND);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(FLOW);
      c.localGet(J);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.end();
      c.ifVoid();
      c.localGet(O);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(2);
      c.i32Add();
      c.localSet(O);
      c.else_();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(2);
      c.i32Add();
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(3);
      c.i32Add();
      c.localSet(O);
      c.end();
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();

      c.localGet(TOSTART);
      c.localGet(LASTCOMMONSEP);
      c.i32Add();
      c.localSet(TOSTART);
      c.localGet(O);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(TOSTART);
      c.localGet(RTO);
      c.arrayLen();
      c.i32LtS();
      c.ifVoid();
      c.localGet(RTO);
      c.localGet(TOSTART);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(TOSTART);
      c.i32Const(1);
      c.i32Add();
      c.localSet(TOSTART);
      c.end();
      c.end();
      c.end();
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.i32GtS();
      c.ifVoid();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(RTO);
      c.localGet(TOSTART);
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(O);
      c.localGet(TOEND);
      c.localGet(TOSTART);
      c.i32Sub();
      c.i32Add();
      c.localSet(O);
      c.end();

      c.localGet(O);
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(SCRATCH);
      c.i32Const(0);
      c.localGet(O);
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);

      this.mb.setBody(
        idx,
        [
          this.strRef(), // 2 RFROM
          this.strRef(), // 3 RTO
          this.strRef(), // 4 FLOW
          this.strRef(), // 5 TLOW
          I32, // 6 FROMSTART
          I32, // 7 FROMEND
          I32, // 8 FROMLEN
          I32, // 9 TOSTART
          I32, // 10 TOEND
          I32, // 11 TOLEN
          I32, // 12 LENGTH
          I32, // 13 I
          I32, // 14 LASTCOMMONSEP
          this.strRef(), // 15 RESULT
          I32, // 16 HASRESULT
          I32, // 17 K
          I32, // 18 CH (unused directly; kept for index-plan parity)
          this.strRef(), // 19 SCRATCH
          I32, // 20 O
          I32, // 21 J
          this.deps.stringVecRef(), // 22 PACK
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    win32RelativeHelper: (typeof pathWin32RelativePart)["win32RelativeHelper"];
  }
}
