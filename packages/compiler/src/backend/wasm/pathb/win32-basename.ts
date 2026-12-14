/* PathBuilder part: win32 basename.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_COLON } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32BasenamePart = {
  /** `%w.path.win32Basename(path, suffix) -> str` — scr_path_win32_
   * basename: posix basename's exact structure, plus a drive-letter
   * START offset and both-slashes separator tests. */
  win32BasenameHelper(): number {
    return this.cached("win32Basename", [this.strRef(), this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const SUFFIX = 1;
      const LEN = 2;
      const START = 3;
      const END = 4;
      const MATCHED = 5;
      const SUFFIXLEN = 6;
      const HASSUFFIX = 7;
      const EXTIDX = 8;
      const FNSE = 9;
      const I = 10;
      const CODE = 11;
      const BRK = 12;
      const RESULT = 13;
      const strT = this.strType();

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(START);
      c.i32Const(-1);
      c.localSet(END);
      c.i32Const(1);
      c.localSet(MATCHED);
      // drive-letter prefix: start = 2 (its own separator is not trailing)
      c.localGet(LEN);
      c.i32Const(2);
      c.i32GeS();
      c.ifVoid(); // len>=2 guards path[0]/path[1] below (audit: nested if, not i32.and)
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.call(this.w32IsDeviceRootHelper());
      c.ifVoid();
      c.localGet(PATH);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(CH_COLON);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(2);
      c.localSet(START);
      c.end();
      c.end();
      c.end();

      c.localGet(SUFFIX);
      c.arrayLen();
      c.localSet(SUFFIXLEN);
      c.localGet(SUFFIXLEN);
      c.i32Const(0);
      c.i32GtS();
      c.localGet(SUFFIXLEN);
      c.localGet(LEN);
      c.i32LeS();
      c.i32And();
      c.localSet(HASSUFFIX);

      c.localGet(HASSUFFIX);
      c.ifVoid();
      c.localGet(SUFFIXLEN);
      c.localGet(LEN);
      c.i32Eq();
      c.ifVoid();
      c.localGet(PATH);
      c.localGet(SUFFIX);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();
      c.end();
      c.localGet(SUFFIXLEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(EXTIDX);
      c.i32Const(-1);
      c.localSet(FNSE);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(START);
      c.i32LtS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(CODE);
      c.i32Const(0);
      c.localSet(BRK);
      c.localGet(CODE);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(START);
      c.i32Const(1);
      c.localSet(BRK);
      c.end();
      c.else_();
      c.localGet(FNSE);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(FNSE);
      c.end();
      c.localGet(EXTIDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(CODE);
      c.localGet(SUFFIX);
      c.localGet(EXTIDX);
      c.arrayGetU(strT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(EXTIDX);
      c.i32Const(1);
      c.i32Sub();
      c.localTee(EXTIDX);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(END);
      c.end();
      c.else_();
      c.i32Const(-1);
      c.localSet(EXTIDX);
      c.localGet(FNSE);
      c.localSet(END);
      c.end();
      c.end();
      c.end();
      c.localGet(BRK);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(START);
      c.localGet(END);
      c.i32Eq();
      c.ifVoid();
      c.localGet(FNSE);
      c.localSet(END);
      c.else_();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(LEN);
      c.localSet(END);
      c.end();
      c.end();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(START);
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();

      // no usable suffix: the shorter loop (no ext tracking)
      c.i32Const(-1);
      c.localSet(END);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(START);
      c.i32LtS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(BRK);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(START);
      c.i32Const(1);
      c.localSet(BRK);
      c.end();
      c.else_();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(END);
      c.end();
      c.end();
      c.localGet(BRK);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(START);
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      // 2 LEN,3 START,4 END,5 MATCHED,6 SUFFIXLEN,7 HASSUFFIX,8 EXTIDX,
      // 9 FNSE,10 I,11 CODE,12 BRK,13 RESULT
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    win32BasenameHelper: (typeof pathWin32BasenamePart)["win32BasenameHelper"];
  }
}
