/* PathBuilder part: posix normalize (normalizeRaw, normalize) and join.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import { CH_SLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathPosixNormalizeJoinPart = {
  /** `%w.path.normalizeRaw(path) -> str` — scr_path_normalize_raw. Every
   * piece's exact length is known before allocating (no scratch/trim
   * needed): `(isAbs?1:0) + norm.length + (trailingSep?1:0)`. */
  normalizeRawHelper(): number {
    return this.cached("normalizeRaw", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LEN = 1;
      const ISABS = 2;
      const TRAILSEP = 3;
      const NORM = 4;
      const NORMLEN = 5;
      const OUTLEN = 6;
      const RESULT = 7;
      const POS = 8;
      const strT = this.strType();

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.localSet(ISABS);
      c.localGet(PATH);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.localSet(TRAILSEP);

      c.localGet(PATH);
      c.localGet(ISABS);
      c.i32Eqz();
      c.i32Const(0); // win32 = false
      c.call(this.normalizeStringHelper());
      c.localSet(NORM);
      c.localGet(NORM);
      c.arrayLen();
      c.localSet(NORMLEN);

      c.localGet(NORMLEN);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ISABS);
      c.ifVoid();
      c.i32Const(CH_SLASH);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.localGet(TRAILSEP);
      c.ifVoid();
      c.i32Const(CH_DOT);
      c.i32Const(CH_SLASH);
      c.arrayNewFixed(strT, 2);
      c.return_();
      c.else_();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.end();

      c.localGet(ISABS);
      c.localGet(NORMLEN);
      c.i32Add();
      c.localGet(TRAILSEP);
      c.i32Add();
      c.localSet(OUTLEN);
      c.localGet(OUTLEN);
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.i32Const(0);
      c.localSet(POS);
      c.localGet(ISABS);
      c.ifVoid();
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_SLASH);
      c.arraySet(strT);
      c.i32Const(1);
      c.localSet(POS);
      c.end();
      c.localGet(RESULT);
      c.localGet(POS);
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(NORMLEN);
      c.arrayCopy(strT, strT);
      c.localGet(POS);
      c.localGet(NORMLEN);
      c.i32Add();
      c.localSet(POS);
      c.localGet(TRAILSEP);
      c.ifVoid();
      c.localGet(RESULT);
      c.localGet(POS);
      c.i32Const(CH_SLASH);
      c.arraySet(strT);
      c.end();
      c.localGet(RESULT);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef(), I32, I32, this.strRef(), I32], c.bytes());
      return idx;
    });
  },

  /** `%w.path.normalize(path) -> str` — scr_path_normalize, a thin
   * wrapper over normalizeRaw (kept as its own named function for
   * citation fidelity with the C's own two-entry-point shape). */
  normalizeHelper(): number {
    return this.cached("normalize", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.normalizeRawHelper());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.join(parts) -> str` — scr_path_join. `parts` is the
   * lowering's packed `arrayOf(STRING)` (design §5.2/M-09: every call,
   * INCLUDING the 0-ary form, arrives this way). A pre-pass sums every
   * part's length (a safe upper bound on the joined-before-normalize
   * buffer: sum(lengths) + n separators), then a second pass writes it. */
  joinHelper(): number {
    return this.cached("join", [this.deps.stringVecRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PARTS = 0;
      const N = 1;
      const I = 2;
      const TOTAL = 3;
      const ARG = 4;
      const ARGLEN = 5;
      const SCRATCH = 6;
      const O = 7;
      const ANY = 8;
      const RESULT = 9;
      const strT = this.strType();
      const vi = this.deps.stringVecInfo();

      c.localGet(PARTS);
      c.structGet(vi.struct, LEN);
      c.localSet(N);
      c.localGet(N);
      c.localSet(TOTAL); // upper bound: sum(lengths) + N separators
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PARTS);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.arrayLen();
      c.localGet(TOTAL);
      c.i32Add();
      c.localSet(TOTAL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(TOTAL);
      c.arrayNewDefault(strT);
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(ANY);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PARTS);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.localSet(ARG);
      c.localGet(ARG);
      c.arrayLen();
      c.localSet(ARGLEN);
      c.localGet(ARGLEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(ANY);
      c.ifVoid();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(CH_SLASH);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.localSet(O);
      c.end();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(ARG);
      c.i32Const(0);
      c.localGet(ARGLEN);
      c.arrayCopy(strT, strT);
      c.localGet(O);
      c.localGet(ARGLEN);
      c.i32Add();
      c.localSet(O);
      c.i32Const(1);
      c.localSet(ANY);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(ANY);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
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
      c.call(this.normalizeRawHelper());
      this.mb.setBody(
        idx,
        [I32, I32, I32, this.strRef(), I32, this.strRef(), I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    normalizeRawHelper: (typeof pathPosixNormalizeJoinPart)["normalizeRawHelper"];
    normalizeHelper: (typeof pathPosixNormalizeJoinPart)["normalizeHelper"];
    joinHelper: (typeof pathPosixNormalizeJoinPart)["joinHelper"];
  }
}
