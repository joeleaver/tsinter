/* PathBuilder part: posix resolve (it reads the cwd snapshot).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import { CH_SLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathPosixResolvePart = {
  /** `%w.path.resolve(parts) -> str` — scr_path_resolve. Node walks the
   * args LAST-first, PREPENDING, until one is absolute (the cwd is a
   * final virtual argument at i==-1). This port builds the same
   * right-to-left by writing into a shared scratch FROM THE RIGHT EDGE
   * backward: each prepended segment's content lands immediately before
   * whatever is already in place, so the "already-resolved" suffix never
   * needs to move — only the cursor (POS) does. Conservative bound:
   * sum(all N parts' lengths) + cwd.length + (N+1) separators (every
   * part PLUS the virtual cwd slot could be visited, even though the
   * loop may stop earlier once an absolute segment is found). */
  resolveHelper(): number {
    return this.cached("resolve", [this.deps.stringVecRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PARTS = 0;
      const N = 1;
      const I = 2;
      const TOTAL = 3;
      const CWD = 4;
      const CWDLEN = 5;
      const BOUND = 6;
      const SCRATCH = 7;
      const POS = 8;
      const RESOLVEDABS = 9;
      const SEG = 10;
      const SEGLEN = 11;
      const NEWPOS = 12;
      const RESLEN = 13;
      const RESSTR = 14;
      const NORM = 15;
      const NORMLEN = 16;
      const OUT = 17;
      const strT = this.strType();
      const vi = this.deps.stringVecInfo();

      c.localGet(PARTS);
      c.structGet(vi.struct, LEN);
      c.localSet(N);
      c.call(this.cwdSnapshotHelper());
      c.localSet(CWD);
      c.localGet(CWD);
      c.arrayLen();
      c.localSet(CWDLEN);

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
      c.localGet(CWDLEN);
      c.i32Add();
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(BOUND);

      c.localGet(BOUND);
      c.arrayNewDefault(strT);
      c.localSet(SCRATCH);
      c.localGet(BOUND);
      c.localSet(POS); // resolved so far is scratch[POS, BOUND) -- starts empty
      c.i32Const(0);
      c.localSet(RESOLVEDABS);

      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I); // i = n-1
      c.block();
      c.loop();
      // for (; i >= -1 && !resolved_absolute; i--)
      c.localGet(I);
      c.i32Const(-1);
      c.i32LtS();
      c.brIf(1);
      c.localGet(RESOLVEDABS);
      c.brIf(1);

      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.strRef());
      c.localGet(PARTS);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.else_();
      c.localGet(CWD);
      c.end();
      c.localSet(SEG);
      c.localGet(SEG);
      c.arrayLen();
      c.localSet(SEGLEN);

      c.localGet(SEGLEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(BOUND);
      c.localGet(POS);
      c.i32Sub();
      c.localSet(RESLEN); // length of the resolved-so-far suffix
      c.localGet(POS);
      c.localGet(SEGLEN);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.localSet(NEWPOS);
      c.localGet(SCRATCH);
      c.localGet(NEWPOS);
      c.localGet(SEG);
      c.i32Const(0);
      c.localGet(SEGLEN);
      c.arrayCopy(strT, strT);
      c.localGet(SCRATCH);
      c.localGet(NEWPOS);
      c.localGet(SEGLEN);
      c.i32Add();
      c.i32Const(CH_SLASH);
      c.arraySet(strT);
      c.localGet(NEWPOS);
      c.localSet(POS);
      c.localGet(SCRATCH);
      c.localGet(POS);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.localSet(RESOLVEDABS);
      c.end();

      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      // norm = normalizeString(scratch[POS,BOUND), !resolved_absolute, false)
      c.localGet(BOUND);
      c.localGet(POS);
      c.i32Sub();
      c.localSet(RESLEN);
      c.localGet(RESLEN);
      c.arrayNewDefault(strT);
      c.localSet(RESSTR);
      c.localGet(RESSTR);
      c.i32Const(0);
      c.localGet(SCRATCH);
      c.localGet(POS);
      c.localGet(RESLEN);
      c.arrayCopy(strT, strT);
      c.localGet(RESSTR);
      c.localGet(RESOLVEDABS);
      c.i32Eqz();
      c.i32Const(0); // win32 = false
      c.call(this.normalizeStringHelper());
      c.localSet(NORM);
      c.localGet(NORM);
      c.arrayLen();
      c.localSet(NORMLEN);

      c.localGet(RESOLVEDABS);
      c.ifResult(this.strRef());
      c.localGet(NORMLEN);
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.i32Const(CH_SLASH);
      c.arraySet(strT);
      c.localGet(OUT);
      c.i32Const(1);
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(NORMLEN);
      c.arrayCopy(strT, strT);
      c.localGet(OUT);
      c.else_();
      c.localGet(NORMLEN);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(this.strRef());
      c.localGet(NORM);
      c.else_();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.end();
      c.end();

      this.mb.setBody(
        idx,
        [
          I32,
          I32,
          I32,
          this.strRef(),
          I32,
          I32,
          this.strRef(),
          I32,
          I32,
          this.strRef(),
          I32,
          I32,
          I32,
          this.strRef(),
          this.strRef(),
          I32,
          this.strRef(),
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    resolveHelper: (typeof pathPosixResolvePart)["resolveHelper"];
  }
}
