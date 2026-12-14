/* PathBuilder part: posix relative.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_SLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathPosixRelativePart = {
  /** `%w.path.relative(from, to) -> str` — scr_path_relative: from =
   * resolve([from]), to = resolve([to]) via one-element packs, then the
   * common-prefix walk. The mismatch break uses a bare `brIf` on the
   * comparison directly (strings.ts's indexOf precedent) — nothing needs
   * recording before breaking, unlike basename/dirname/extname's scans. */
  relativeHelper(): number {
    return this.cached("relative", [this.strRef(), this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const FROM = 0;
      const TO = 1;
      const RFROM = 2;
      const RTO = 3;
      const FROMEND = 4; // rfrom.length (from_start is always 1)
      const FROMLEN = 5;
      const TOLEN = 6; // rto.length - 1 (to_start is always 1)
      const LENGTH = 7;
      const I = 8;
      const LASTCOMMONSEP = 9;
      const FROMCODE = 10;
      const RESULT = 11;
      const BOUND = 12;
      const SCRATCH = 13;
      const O = 14;
      const J = 15;
      const SUFFIXSTART = 16;
      const SUFFIXLEN = 17;
      const PACK = 18; // the one-element vec `resolve` takes, rebuilt per side
      const strT = this.strType();

      c.localGet(FROM);
      c.localGet(TO);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();

      // rfrom = resolve([from]); rto = resolve([to]) -- the vec must be
      // held in a local across `stringVecSet` (void: it does not hand
      // the vec back), then pushed AGAIN for `resolve`'s own argument.
      c.f64Const(1);
      c.call(this.deps.stringVecNewLen());
      c.localSet(PACK);
      c.localGet(PACK);
      c.f64Const(0);
      c.localGet(FROM);
      c.call(this.deps.stringVecSet());
      c.localGet(PACK);
      c.call(this.resolveHelper());
      c.localSet(RFROM);
      c.f64Const(1);
      c.call(this.deps.stringVecNewLen());
      c.localSet(PACK);
      c.localGet(PACK);
      c.f64Const(0);
      c.localGet(TO);
      c.call(this.deps.stringVecSet());
      c.localGet(PACK);
      c.call(this.resolveHelper());
      c.localSet(RTO);

      c.localGet(RFROM);
      c.localGet(RTO);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();

      c.localGet(RFROM);
      c.arrayLen();
      c.localSet(FROMEND); // from_start=1 always: rfrom is always at least "/"
      c.localGet(FROMEND);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(FROMLEN);
      c.localGet(RTO);
      c.arrayLen();
      c.i32Const(1);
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
      c.localGet(RFROM);
      c.i32Const(1);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.localSet(FROMCODE);
      c.localGet(FROMCODE);
      c.localGet(RTO);
      c.i32Const(1);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Ne();
      c.brIf(1); // mismatch: break, leaving I at the mismatch index
      c.localGet(FROMCODE);
      c.i32Const(CH_SLASH);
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

      c.localGet(I);
      c.localGet(LENGTH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(TOLEN);
      c.localGet(LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.localGet(RTO);
      c.i32Const(1);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(TOLEN);
      c.localGet(I);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(RTO);
      c.i32Const(1);
      c.localGet(I);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.localGet(TOLEN);
      c.localGet(I);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(TOLEN);
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(RTO);
      c.i32Const(1);
      c.localGet(TOLEN);
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();
      c.else_();
      c.localGet(FROMLEN);
      c.localGet(LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.localGet(RFROM);
      c.i32Const(1);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(LASTCOMMONSEP);
      c.else_();
      c.localGet(I);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(LASTCOMMONSEP);
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();

      // trailer: ".." per remaining from-segment, then the to suffix.
      // BOUND must upper-bound the "up" loop's worst case (every position
      // from lastCommonSep+2 through fromEnd is a boundary) -- that loop
      // runs (fromEnd - lastCommonSep - 1) times, each iteration writing
      // at most 3 chars ("/.."). THE 3D THREE-WAY ORACLE CAUGHT A REAL
      // BUG HERE: this used to compute `fromEnd - (1 - lastCommonSep)`
      // (i.e. fromEnd - 1 + lastCommonSep, the WRONG sign on
      // lastCommonSep) instead of `fromEnd - lastCommonSep - 1` -- the
      // two agree only when lastCommonSep is 0, and UNDER-allocate by
      // 2*|lastCommonSep| whenever lastCommonSep is negative (its own
      // "no common separator" sentinel, -1) -- e.g. path.posix.relative
      // ("a","ab") (fromEnd=2, lastCommonSep=-1): buggy bound = 0*3+3 =
      // 3, correct = 2*3+3 = 9, actual result "../ab" needs 5 -- an
      // out-of-bounds arraySet inside the "up" loop. Found via the
      // three-way oracle's own path-cases-posix.txt fuzz corpus, not the
      // 9-program differential tier (none of them call relative() on a
      // same-length-prefix pair).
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
      c.localSet(BOUND);
      c.localGet(BOUND);
      c.arrayNewDefault(strT);
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(O);
      c.localGet(LASTCOMMONSEP);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.localSet(J); // j = from_start + last_common_sep + 1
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
      c.localGet(RFROM);
      c.localGet(J);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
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
      c.i32Const(CH_SLASH);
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

      c.i32Const(1);
      c.localGet(LASTCOMMONSEP);
      c.i32Add();
      c.localSet(SUFFIXSTART);
      c.localGet(RTO);
      c.arrayLen();
      c.localGet(SUFFIXSTART);
      c.i32Sub();
      c.localSet(SUFFIXLEN);
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(RTO);
      c.localGet(SUFFIXSTART);
      c.localGet(SUFFIXLEN);
      c.arrayCopy(strT, strT);
      c.localGet(O);
      c.localGet(SUFFIXLEN);
      c.i32Add();
      c.localSet(O);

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
          I32, // 4 FROMEND
          I32, // 5 FROMLEN
          I32, // 6 TOLEN
          I32, // 7 LENGTH
          I32, // 8 I
          I32, // 9 LASTCOMMONSEP
          I32, // 10 FROMCODE
          this.strRef(), // 11 RESULT
          I32, // 12 BOUND
          this.strRef(), // 13 SCRATCH
          I32, // 14 O
          I32, // 15 J
          I32, // 16 SUFFIXSTART
          I32, // 17 SUFFIXLEN
          this.deps.stringVecRef(), // 18 PACK
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    relativeHelper: (typeof pathPosixRelativePart)["relativeHelper"];
  }
}
