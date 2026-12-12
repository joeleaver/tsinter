/* InspectBuilder part: the assert diff's Myers forward pass (myersForward).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspMyersForwardPart = {
  /** `%w.assert.myersForward(strA, offA, nA, strB, offB, nB, comma) ->
   * (trace, traceLen, max)` — Node's `myersDiff`'s own forward walk
   * (myers_diff.js:34-78), producing the WINDOWED trace C.4 proves is
   * output-identical to Node's own full-array clone per level.
   *
   * PADDING (C.3's own two hazards, BOTH fixed the same way): `v`'s
   * PHYSICAL array has length `2*max+3`; a LOGICAL offset `o` (which
   * ranges -1..2max+1 in Node's own algorithm, since `previousOffset`/
   * `nextOffset` read one past either end at the extremes) lives at
   * PHYSICAL index `o+1` (0..2max+2) — so both the neighbour-read
   * hazard (an out-of-range read that Node's own JS gets `undefined`
   * from, provably never USED — C.3's own worked proof) and the
   * window's own boundary at `diffLevel === max` (whose logical range
   * [max-max-1, max+max+1] = [-1, 2max+1] is EXACTLY v's own logical
   * range) are resolved by the identical `+1` adjustment. The inner
   * diagonal loop's own guard (`k !== d && prev < next`) reads BOTH
   * operands unconditionally either way (matching Node's own EAGER
   * read, C.3(ii)) — a flat `i32.and` is safe here specifically
   * because neither operand is an array read gated by the other. */
  myersForward(): number {
    const traceRefT = this.traceArrRef();
    return this.cached(
      "myersForward",
      [this.deps.strRef(), this.i32ArrRef(), I32, this.deps.strRef(), this.i32ArrRef(), I32, I32],
      [traceRefT, I32, I32],
      (idx) => {
        const c = new Code();
        const STRA = 0;
        const OFFA = 1;
        const NA = 2;
        const STRB = 3;
        const OFFB = 4;
        const NB = 5;
        const COMMA = 6;
        const MAXV = 7;
        const V = 8;
        const TRACE = 9;
        const DIFFLEVEL = 10;
        const DIAGIDX = 11;
        const OFFSET = 12;
        const PREVOFF = 13;
        const NEXTOFF = 14;
        const XV = 15;
        const YV = 16;
        const WIN = 17;
        const WINBASE = 18;
        const WINLEN = 19;
        const TMPI = 20;
        const TRACELEN = 21;
        const i32ArrT = this.i32Arr();
        const traceArrT = this.traceArr();

        // physV(logicalOffset) -> pushes the PHYSICAL v-index.
        const pushPhysV = (pushLogical: (c: Code) => void): void => {
          pushLogical(c);
          c.i32Const(1);
          c.i32Add();
        };
        const pushVGet = (pushLogical: (c: Code) => void): void => {
          c.localGet(V);
          pushPhysV(pushLogical);
          c.arrayGet(i32ArrT);
        };
        const pushLineFrom = (off: number, pushIdx: (c: Code) => void): void => {
          c.localGet(off);
          pushIdx(c);
          c.arrayGet(i32ArrT);
        };
        const pushLineTo = (off: number, pushIdx: (c: Code) => void): void => {
          c.localGet(off);
          pushIdx(c);
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(i32ArrT);
          c.i32Const(1);
          c.i32Sub();
        };
        const pushLinesEqual = (pushX: (c: Code) => void, pushY: (c: Code) => void): void => {
          c.localGet(STRA);
          pushLineFrom(OFFA, pushX);
          pushLineTo(OFFA, pushX);
          c.localGet(STRB);
          pushLineFrom(OFFB, pushY);
          pushLineTo(OFFB, pushY);
          c.localGet(COMMA);
          c.call(this.linesEq());
        };

        c.localGet(NA);
        c.localGet(NB);
        c.i32Add();
        c.localSet(MAXV);
        c.localGet(MAXV);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(3);
        c.i32Add();
        c.arrayNewDefault(i32ArrT);
        c.localSet(V);
        c.localGet(MAXV);
        c.i32Const(1);
        c.i32Add();
        c.arrayNewDefault(traceArrT);
        c.localSet(TRACE);
        c.i32Const(0);
        c.localSet(TRACELEN);

        c.i32Const(0);
        c.localSet(DIFFLEVEL);
        c.block(); // 3: outer break
        c.loop(); // 2: outer continue
        c.localGet(DIFFLEVEL);
        c.localGet(MAXV);
        c.i32GtS();
        c.brIf(1); // break outer block (from loop depth: loop=0 relative here, block=1)

        // Snapshot this level's window BEFORE the diagonal loop writes.
        c.localGet(DIFFLEVEL);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(3);
        c.i32Add();
        c.localSet(WINLEN);
        c.localGet(MAXV);
        c.localGet(DIFFLEVEL);
        c.i32Sub();
        c.localSet(WINBASE);
        c.localGet(WINLEN);
        c.arrayNewDefault(i32ArrT);
        c.localSet(WIN);
        c.i32Const(0);
        c.localSet(TMPI);
        c.block();
        c.loop();
        c.localGet(TMPI);
        c.localGet(WINLEN);
        c.i32GeS();
        c.brIf(1);
        c.localGet(WIN);
        c.localGet(TMPI);
        c.localGet(V);
        c.localGet(WINBASE);
        c.localGet(TMPI);
        c.i32Add();
        c.arrayGet(i32ArrT);
        c.arraySet(i32ArrT);
        c.localGet(TMPI);
        c.i32Const(1);
        c.i32Add();
        c.localSet(TMPI);
        c.br(0);
        c.end();
        c.end();
        c.localGet(TRACE);
        c.localGet(DIFFLEVEL);
        c.localGet(WIN);
        c.arraySet(traceArrT);

        // The diagonal loop.
        c.localGet(DIFFLEVEL);
        c.i32Const(-1);
        c.i32Mul();
        c.localSet(DIAGIDX);
        c.block(); // 1: inner break
        c.loop(); // 0: inner continue
        c.localGet(DIAGIDX);
        c.localGet(DIFFLEVEL);
        c.i32GtS();
        c.brIf(1);
        c.localGet(DIAGIDX);
        c.localGet(MAXV);
        c.i32Add();
        c.localSet(OFFSET);
        pushVGet((x) => {
          x.localGet(OFFSET);
          x.i32Const(1);
          x.i32Sub();
        });
        c.localSet(PREVOFF);
        pushVGet((x) => {
          x.localGet(OFFSET);
          x.i32Const(1);
          x.i32Add();
        });
        c.localSet(NEXTOFF);
        c.localGet(DIAGIDX);
        c.localGet(DIFFLEVEL);
        c.i32Const(-1);
        c.i32Mul();
        c.i32Eq();
        c.ifResult(I32);
        c.localGet(NEXTOFF);
        c.else_();
        c.localGet(DIAGIDX);
        c.localGet(DIFFLEVEL);
        c.i32Ne();
        c.localGet(PREVOFF);
        c.localGet(NEXTOFF);
        c.i32LtS();
        c.i32And();
        c.ifResult(I32);
        c.localGet(NEXTOFF);
        c.else_();
        c.localGet(PREVOFF);
        c.i32Const(1);
        c.i32Add();
        c.end();
        c.end();
        c.localSet(XV);
        c.localGet(XV);
        c.localGet(DIAGIDX);
        c.i32Sub();
        c.localSet(YV);
        c.block();
        c.loop();
        c.localGet(XV);
        c.localGet(NA);
        c.i32LtS();
        c.ifResult(I32);
        c.localGet(YV);
        c.localGet(NB);
        c.i32LtS();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.brIf(1);
        pushLinesEqual(
          (x) => x.localGet(XV),
          (x) => x.localGet(YV),
        );
        c.i32Eqz();
        c.brIf(1);
        c.localGet(XV);
        c.i32Const(1);
        c.i32Add();
        c.localSet(XV);
        c.localGet(YV);
        c.i32Const(1);
        c.i32Add();
        c.localSet(YV);
        c.br(0);
        c.end();
        c.end();
        c.localGet(V);
        c.localGet(OFFSET);
        c.i32Const(1);
        c.i32Add();
        c.localGet(XV);
        c.arraySet(i32ArrT);
        c.localGet(XV);
        c.localGet(NA);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(YV);
        c.localGet(NB);
        c.i32GeS();
        c.else_();
        c.i32Const(0);
        c.end();
        c.ifVoid();
        c.localGet(DIFFLEVEL);
        c.i32Const(1);
        c.i32Add();
        c.localSet(TRACELEN);
        // Break the OUTER block. Nesting at this point, innermost
        // first: this ifVoid(0), inner loop(1), inner block(2), outer
        // loop(3), outer block(4) — own first-pass bug, caught by
        // running this function's own pin: an off-by-one here (br(3),
        // targeting the OUTER LOOP as a "continue" instead of the
        // OUTER BLOCK as a "break") re-ran the same diffLevel forever
        // since DIFFLEVEL is only incremented at the BOTTOM of the
        // outer loop body, past this branch — an infinite loop, not a
        // validation error, since br(3) was still a STRUCTURALLY
        // valid (if wrong) target.
        c.br(4);
        c.end();
        c.localGet(DIAGIDX);
        c.i32Const(2);
        c.i32Add();
        c.localSet(DIAGIDX);
        c.br(0);
        c.end();
        c.end();
        c.localGet(DIFFLEVEL);
        c.i32Const(1);
        c.i32Add();
        c.localSet(DIFFLEVEL);
        c.br(0);
        c.end();
        c.end();

        c.localGet(TRACE);
        c.localGet(TRACELEN);
        c.localGet(MAXV);
        this.mb.setBody(
          idx,
          [
            I32 /* MAXV=7 */,
            this.i32ArrRef() /* V=8 */,
            traceRefT /* TRACE=9 */,
            I32 /* DIFFLEVEL=10 */,
            I32 /* DIAGIDX=11 */,
            I32 /* OFFSET=12 */,
            I32 /* PREVOFF=13 */,
            I32 /* NEXTOFF=14 */,
            I32 /* XV=15 */,
            I32 /* YV=16 */,
            this.i32ArrRef() /* WIN=17 */,
            I32 /* WINBASE=18 */,
            I32 /* WINLEN=19 */,
            I32 /* TMPI=20 */,
            I32 /* TRACELEN=21 */,
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    myersForward: (typeof inspMyersForwardPart)["myersForward"];
  }
}
