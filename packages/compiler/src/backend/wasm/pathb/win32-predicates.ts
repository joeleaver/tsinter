/* PathBuilder part: the win32 internal predicates (scr_path_w32_*: the
 * device root, ASCII lowering, case-insensitive compare, the colon
 * index and the reserved names), win32 isAbsolute and
 * toNamespacedPath.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  CH_BACKSLASH,
  CH_DOT,
  CH_COLON,
  CH_QUESTION,
  CH_A_UPPER,
  CH_Z_UPPER,
  CH_A_LOWER,
  CH_Z_LOWER,
  CH_CASE_DELTA,
} from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32PredicatesPart = {
  /* ── win32 internal predicates (mirror scr_path_w32_* exactly) ────────── */

  /** `%w.path.w32IsDeviceRoot(code) -> i32 bool` — both operands PURE
   * (as in the C source — bare i32.and/i32.or is the audit's own answer). */
  w32IsDeviceRootHelper(): number {
    return this.cached("w32IsDeviceRoot", [I32], [I32], (idx) => {
      const c = new Code();
      const CODE = 0;
      c.localGet(CODE);
      c.i32Const(CH_A_UPPER);
      c.i32GeS();
      c.localGet(CODE);
      c.i32Const(CH_Z_UPPER);
      c.i32LeS();
      c.i32And();
      c.localGet(CODE);
      c.i32Const(CH_A_LOWER);
      c.i32GeS();
      c.localGet(CODE);
      c.i32Const(CH_Z_LOWER);
      c.i32LeS();
      c.i32And();
      c.i32Or();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.w32Lower(code) -> i32` — scr_path_w32_lower, ASCII-only
   * (the header's own documented divergence: non-ASCII case-folding is
   * NOT modelled). */
  w32LowerHelper(): number {
    return this.cached("w32Lower", [I32], [I32], (idx) => {
      const c = new Code();
      const CODE = 0;
      c.localGet(CODE);
      c.i32Const(CH_A_UPPER);
      c.i32GeS();
      c.localGet(CODE);
      c.i32Const(CH_Z_UPPER);
      c.i32LeS();
      c.i32And();
      c.ifResult(I32);
      c.localGet(CODE);
      c.i32Const(CH_CASE_DELTA);
      c.i32Add();
      c.else_();
      c.localGet(CODE);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.w32Ieq(a, b, n) -> i32 bool` — scr_path_w32_ieq over the
   * first n code units of each (every call site passes offset 0). A
   * mismatch `return_()`s false immediately; falling out of the loop
   * means every position matched. */
  w32IeqHelper(): number {
    return this.cached("w32Ieq", [this.strRef(), this.strRef(), I32], [I32], (idx) => {
      const c = new Code();
      const A = 0;
      const B = 1;
      const N = 2;
      const I = 3;
      const strT = this.strType();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(A);
      c.localGet(I);
      c.arrayGetU(strT);
      c.call(this.w32LowerHelper());
      c.localGet(B);
      c.localGet(I);
      c.arrayGetU(strT);
      c.call(this.w32LowerHelper());
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** `%w.path.w32ColonIndex(path, from) -> i32` — scr_path_w32_colon_
   * index. A match `return_()`s the index immediately. */
  w32ColonIndexHelper(): number {
    return this.cached("w32ColonIndex", [this.strRef(), I32], [I32], (idx) => {
      const c = new Code();
      const PATH = 0;
      const FROM = 1;
      const LEN = 2;
      const I = 3;
      const strT = this.strType();
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(FROM);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(CH_COLON);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(-1);
      this.mb.setBody(idx, [I32, I32], c.bytes());
      return idx;
    });
  },

  /** `%w.path.w32IsReserved(path, colonIndex) -> i32 bool` —
   * scr_path_w32_is_reserved, RE-DERIVED for UTF-16 (not a literal
   * transcription: the C walks UTF-8 BYTES — `(path[last] & 0xC0) ==
   * 0x80` is a continuation-byte test, `len - last == 4` detects a
   * 4-byte astral sequence — and this tier stores UTF-16 CODE UNITS.
   * The header comment states the JS-level intent directly: colonIndex
   * -1 means the device is `path.slice(0, -1)`, dropping the final
   * UTF-16 code unit; if that unit is the LOW half of a surrogate pair
   * (an astral final character), the drop leaves a LONE HIGH SURROGATE,
   * which can never equal an ASCII reserved name — so the UTF-16
   * equivalent of the C's byte-count check is simply "the last code
   * unit is a low surrogate" and answers the SAME false. Reserved-name
   * lengths below are CODE-UNIT counts (the C's byte lengths do not
   * apply): the superscript digits U+00B9/B2/B3 are ONE BMP code unit
   * each, so "COM¹" is 4 units, not the C's 5 bytes. */
  w32IsReservedHelper(): number {
    return this.cached("w32IsReserved", [this.strRef(), I32], [I32], (idx) => {
      const c = new Code();
      const PATH = 0;
      const COLONIDX = 1;
      const LEN = 2;
      const END = 3;
      const K = 4; // scratch: the raw code unit under test, per unrolled position
      const strT = this.strType();
      const SUP1 = 0xb9;
      const SUP2 = 0xb2;
      const SUP3 = 0xb3;
      const C_ = 67,
        O_ = 79,
        N_ = 78,
        P_ = 80,
        R_ = 82,
        A_ = 65,
        U_ = 85,
        X_ = 88,
        M_ = 77,
        L_ = 76,
        T_ = 84;
      const D1 = 49; // '1'
      const names: number[][] = [
        [C_, O_, N_],
        [P_, R_, N_],
        [A_, U_, X_],
        [N_, U_, L_],
      ];
      for (let d = 0; d < 9; d++) names.push([C_, O_, M_, D1 + d]);
      for (let d = 0; d < 9; d++) names.push([L_, P_, T_, D1 + d]);
      names.push([C_, O_, M_, SUP1], [C_, O_, M_, SUP2], [C_, O_, M_, SUP3]);
      names.push([L_, P_, T_, SUP1], [L_, P_, T_, SUP2], [L_, P_, T_, SUP3]);

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(COLONIDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(COLONIDX);
      c.localGet(LEN);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(LEN);
      c.else_();
      c.localGet(COLONIDX);
      c.end();
      c.localSet(END);
      c.else_();
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      // the UTF-16 re-derivation (see the doc comment above): a low
      // surrogate as the final code unit means slice(0,-1) would leave a
      // dangling high surrogate, which can never match an ASCII name.
      c.localGet(PATH);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(K);
      c.i32Const(0xdfff);
      c.i32LeU();
      c.i32And();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(END);
      c.end();

      // Every name and every one of its (<=4) positions is compile-time
      // known, so both loops are UNROLLED here in TypeScript — no wasm-
      // level loop is needed, and every `path[j]` read below is already
      // bounds-proven by the preceding END==name.length check.
      for (const name of names) {
        c.localGet(END);
        c.i32Const(name.length);
        c.i32Eq();
        c.ifVoid();
        for (let j = 0; j < name.length; j++) {
          c.localGet(PATH);
          c.i32Const(j);
          c.arrayGetU(strT);
          c.localSet(K);
          c.localGet(K);
          c.i32Const(CH_A_LOWER);
          c.i32GeS();
          c.localGet(K);
          c.i32Const(CH_Z_LOWER);
          c.i32LeS();
          c.i32And();
          c.ifResult(I32);
          c.localGet(K);
          c.i32Const(CH_CASE_DELTA);
          c.i32Sub();
          c.else_();
          c.localGet(K);
          c.end();
          c.i32Const(name[j]!);
          c.i32Eq();
          if (j > 0) c.i32And();
        }
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
      }
      c.i32Const(0);
      // 2 LEN, 3 END, 4 K
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /* ── win32 exported surface (mirror scr_path_win32_* one-for-one) ─────── */

  /** `%w.path.win32IsAbsolute(path) -> i32 bool` — scr_path_win32_is_
   * absolute. Written as an early-return guard chain (behaviourally
   * identical to the C's `A || (B && C && D && E)`, each guard being
   * exactly the nested-if the audit requires for a CALL/INDEX right
   * operand, without the depth bookkeeping a literal nested-if
   * transcription would need). */
  win32IsAbsoluteHelper(): number {
    return this.cached("win32IsAbsolute", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LEN = 1;
      const strT = this.strType();
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(LEN);
      c.i32Const(2);
      c.i32GtS();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.call(this.w32IsDeviceRootHelper());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(CH_COLON);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(2);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** `%w.path.win32ToNamespacedPath(path) -> str` —
   * scr_path_win32_to_namespaced_path. */
  win32ToNamespacedPathHelper(): number {
    return this.cached("win32ToNamespacedPath", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const PACK = 1;
      const RESOLVED = 2;
      const CODE = 3;
      const RESULT = 4;
      const strT = this.strType();

      c.localGet(PATH);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(PATH);
      c.return_();
      c.end();

      c.f64Const(1);
      c.call(this.deps.stringVecNewLen());
      c.localSet(PACK);
      c.localGet(PACK);
      c.f64Const(0);
      c.localGet(PATH);
      c.call(this.deps.stringVecSet());
      c.localGet(PACK);
      c.call(this.win32ResolveHelper());
      c.localSet(RESOLVED);

      // Node's `resolvedPath.length <= 2` counts UTF-16 units directly —
      // this tier's arrayLen already IS the UTF-16 unit count.
      c.localGet(RESOLVED);
      c.arrayLen();
      c.i32Const(2);
      c.i32LeS();
      c.ifVoid();
      c.localGet(PATH);
      c.return_();
      c.end();

      c.localGet(RESOLVED);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(RESOLVED);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(RESOLVED);
      c.i32Const(2);
      c.arrayGetU(strT);
      c.localSet(CODE);
      c.localGet(CODE);
      c.i32Const(CH_QUESTION);
      c.i32Ne();
      c.localGet(CODE);
      c.i32Const(CH_DOT);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      // a non-long UNC root: convert to a long UNC path
      c.i32Const(8);
      c.localGet(RESOLVED);
      c.arrayLen();
      c.i32Const(2);
      c.i32Sub();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.i32Const(CH_QUESTION);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(3);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(4);
      c.i32Const(CH_A_UPPER + 20); // 'U'
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(5);
      c.i32Const(CH_A_UPPER + 13); // 'N'
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(6);
      c.i32Const(CH_A_UPPER + 2); // 'C'
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(7);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(8);
      c.localGet(RESOLVED);
      c.i32Const(2);
      c.localGet(RESOLVED);
      c.arrayLen();
      c.i32Const(2);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();
      c.end();
      c.else_();
      c.localGet(RESOLVED);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.call(this.w32IsDeviceRootHelper());
      c.localGet(RESOLVED);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(CH_COLON);
      c.i32Eq();
      c.i32And();
      c.localGet(RESOLVED);
      c.i32Const(2);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      // a device root: convert to a long UNC path
      c.i32Const(4);
      c.localGet(RESOLVED);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.i32Const(CH_QUESTION);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(3);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(4);
      c.localGet(RESOLVED);
      c.i32Const(0);
      c.localGet(RESOLVED);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();
      c.end();

      c.localGet(RESOLVED);
      this.mb.setBody(idx, [this.deps.stringVecRef(), this.strRef(), I32, this.strRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    w32IsDeviceRootHelper: (typeof pathWin32PredicatesPart)["w32IsDeviceRootHelper"];
    w32LowerHelper: (typeof pathWin32PredicatesPart)["w32LowerHelper"];
    w32IeqHelper: (typeof pathWin32PredicatesPart)["w32IeqHelper"];
    w32ColonIndexHelper: (typeof pathWin32PredicatesPart)["w32ColonIndexHelper"];
    w32IsReservedHelper: (typeof pathWin32PredicatesPart)["w32IsReservedHelper"];
    win32IsAbsoluteHelper: (typeof pathWin32PredicatesPart)["win32IsAbsoluteHelper"];
    win32ToNamespacedPathHelper: (typeof pathWin32PredicatesPart)["win32ToNamespacedPathHelper"];
  }
}
