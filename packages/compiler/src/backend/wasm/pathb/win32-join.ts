/* PathBuilder part: win32 normalize (over w32NormalizeRaw) and join.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import { CH_SLASH, CH_BACKSLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32JoinPart = {
  /** `%w.path.win32Normalize(path) -> str` — a thin wrapper over
   * w32NormalizeRaw, matching scr_path_win32_normalize's own shape. */
  win32NormalizeHelper(): number {
    return this.cached("win32Normalize", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.w32NormalizeRawHelper());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.win32Join(parts) -> str` — scr_path_win32_join: the same
   * pre-pass-sum join as posix (backslash separator), then the UNC-
   * prefix collapse (rebuilt as a fresh shorter array — WasmGC has no
   * in-place shrink, unlike the C's memmove), then the reserved-device-
   * name check over each backslash-delimited segment (materialized as
   * its own string slice, since w32ColonIndex/w32IsReserved take a
   * whole string, not a pointer+length pair). */
  win32JoinHelper(): number {
    return this.cached("win32Join", [this.deps.stringVecRef()], [this.strRef()], (idx) => {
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
      const FIRSTLEN = 9;
      const JOINED = 10;
      const SLASHCOUNT = 11;
      const NEEDSREPLACE = 12;
      const NEWLEN = 13;
      const NEWJOINED = 14;
      const RESERVED = 15;
      const START = 16;
      const SEGLEN = 17;
      const SEG = 18;
      const CI = 19;
      const RESULT = 20;
      const strT = this.strType();
      const vi = this.deps.stringVecInfo();

      c.localGet(PARTS);
      c.structGet(vi.struct, LEN);
      c.localSet(N);
      c.localGet(N);
      c.localSet(TOTAL);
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
      c.localSet(FIRSTLEN);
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
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.localSet(O);
      c.else_();
      c.localGet(ARGLEN);
      c.localSet(FIRSTLEN);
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
      c.localSet(JOINED);
      c.localGet(JOINED);
      c.i32Const(0);
      c.localGet(SCRATCH);
      c.i32Const(0);
      c.localGet(O);
      c.arrayCopy(strT, strT);

      // the UNC-collapse guard (the former C runtime's needs_replace/slash_count)
      c.i32Const(1);
      c.localSet(NEEDSREPLACE);
      c.i32Const(0);
      c.localSet(SLASHCOUNT);
      c.localGet(JOINED);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(1);
      c.localSet(SLASHCOUNT);
      c.localGet(FIRSTLEN);
      c.i32Const(1);
      c.i32GtS();
      c.ifVoid(); // firstLen>1 guards joined[1] below (audit: nested if)
      c.localGet(JOINED);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(2);
      c.localSet(SLASHCOUNT);
      c.localGet(FIRSTLEN);
      c.i32Const(2);
      c.i32GtS();
      c.ifVoid();
      c.localGet(JOINED);
      c.i32Const(2);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(3);
      c.localSet(SLASHCOUNT);
      c.else_();
      c.i32Const(0);
      c.localSet(NEEDSREPLACE);
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();

      c.localGet(NEEDSREPLACE);
      c.ifVoid();
      c.block();
      c.loop();
      c.localGet(SLASHCOUNT);
      c.localGet(JOINED);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(JOINED);
      c.localGet(SLASHCOUNT);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.i32Eqz();
      c.brIf(1);
      c.localGet(SLASHCOUNT);
      c.i32Const(1);
      c.i32Add();
      c.localSet(SLASHCOUNT);
      c.br(0);
      c.end();
      c.end();
      c.localGet(SLASHCOUNT);
      c.i32Const(2);
      c.i32GeS();
      c.ifVoid();
      c.localGet(JOINED);
      c.arrayLen();
      c.localGet(SLASHCOUNT);
      c.i32Sub();
      c.i32Const(1);
      c.i32Add();
      c.localSet(NEWLEN);
      c.localGet(NEWLEN);
      c.arrayNewDefault(strT);
      c.localSet(NEWJOINED);
      c.localGet(NEWJOINED);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(NEWJOINED);
      c.i32Const(1);
      c.localGet(JOINED);
      c.localGet(SLASHCOUNT);
      c.localGet(JOINED);
      c.arrayLen();
      c.localGet(SLASHCOUNT);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(NEWJOINED);
      c.localSet(JOINED);
      c.end();
      c.end();

      // reserved-device-name check over each "\\"-delimited segment
      c.i32Const(0);
      c.localSet(RESERVED);
      c.i32Const(0);
      c.localSet(START);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(JOINED);
      c.arrayLen();
      c.i32GtS();
      c.brIf(1);
      c.localGet(RESERVED);
      c.brIf(1);
      c.localGet(I);
      c.localGet(JOINED);
      c.arrayLen();
      c.i32Eq();
      c.localGet(I);
      c.localGet(JOINED);
      c.arrayLen();
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(JOINED);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Or();
      c.ifVoid();
      c.localGet(I);
      c.localGet(START);
      c.i32GtS();
      c.ifVoid();
      c.localGet(I);
      c.localGet(START);
      c.i32Sub();
      c.localSet(SEGLEN);
      c.localGet(SEGLEN);
      c.arrayNewDefault(strT);
      c.localSet(SEG);
      c.localGet(SEG);
      c.i32Const(0);
      c.localGet(JOINED);
      c.localGet(START);
      c.localGet(SEGLEN);
      c.arrayCopy(strT, strT);
      c.localGet(SEG);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.localSet(CI);
      c.localGet(CI);
      c.i32Const(-1);
      c.i32Ne();
      c.ifVoid();
      c.localGet(SEG);
      c.localGet(CI);
      c.call(this.w32IsReservedHelper());
      c.ifVoid();
      c.i32Const(1);
      c.localSet(RESERVED);
      c.end();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(START);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(RESERVED);
      c.ifVoid();
      c.localGet(JOINED);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(JOINED);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(RESULT);
      c.localGet(I);
      c.localGet(JOINED);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localTee(CI); // reuse CI as a char scratch here
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(CH_BACKSLASH);
      c.else_();
      c.localGet(CI);
      c.end();
      c.arraySet(strT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(RESULT);
      c.return_();
      c.end();

      c.localGet(JOINED);
      c.call(this.w32NormalizeRawHelper());
      this.mb.setBody(
        idx,
        [
          I32, // 1 N
          I32, // 2 I
          I32, // 3 TOTAL
          this.strRef(), // 4 ARG
          I32, // 5 ARGLEN
          this.strRef(), // 6 SCRATCH
          I32, // 7 O
          I32, // 8 ANY
          I32, // 9 FIRSTLEN
          this.strRef(), // 10 JOINED
          I32, // 11 SLASHCOUNT
          I32, // 12 NEEDSREPLACE
          I32, // 13 NEWLEN
          this.strRef(), // 14 NEWJOINED
          I32, // 15 RESERVED
          I32, // 16 START
          I32, // 17 SEGLEN
          this.strRef(), // 18 SEG
          I32, // 19 CI
          this.strRef(), // 20 RESULT
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    win32NormalizeHelper: (typeof pathWin32JoinPart)["win32NormalizeHelper"];
    win32JoinHelper: (typeof pathWin32JoinPart)["win32JoinHelper"];
  }
}
