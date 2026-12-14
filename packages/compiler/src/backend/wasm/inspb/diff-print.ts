/* InspectBuilder part: the assert diff's printer (printMyersDiff).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspDiffPrintPart = {
  /** `%w.assert.printMyersDiff(strA, offA, strB, offB, ops, sides, idxs,
   * resultLen) -> (message, skipped)` — C.7's port of `printMyersDiff`
   * (myers_diff.js:146-189). `operator` is NOT a parameter: D.6 (design-
   * p2.txt) already rules `partialDeepStrictEqual`'s gray/space INSERT
   * variant and all of `colors` out of scope — this tier renders the
   * NO-COLOR configuration unconditionally (no stderr to interrogate),
   * so every `colors.X` in Node's own source is the empty string here,
   * and INSERT always takes the plain `"+ "` form.
   *
   * Walks `diffIdx` from `resultLen-1` down to 0 — DOCUMENT order,
   * since `myersBacktrack` pushed in REVERSE document order (C.6).
   *
   * TWO faithfully-ported quirks (both MEASURED in the corpus, C.7's
   * own notes): (a) a trailing common (NOP) run past 5 lines at the
   * very END of the diff is silently DROPPED — there is no flush after
   * the loop, only a transition out of a NOP run triggers the collapse
   * arms, and the loop simply ends while still inside one; (b) the
   * final trim is JS's REAL `trimEnd` (`deps.strTrimEnd`, the full
   * ECMA White_Space + LineTerminator scan `strings.ts` already
   * implements), not the narrower "strip '\n'/' ' only" a C-shaped
   * port would suggest. */
  printMyersDiff(): number {
    const i32ArrRefT = this.i32ArrRef();
    const strRefT = this.deps.strRef();
    return this.cached(
      "printMyersDiff",
      [strRefT, i32ArrRefT, strRefT, i32ArrRefT, i32ArrRefT, i32ArrRefT, i32ArrRefT, I32],
      [strRefT, I32],
      (idx) => {
        const c = new Code();
        const STRA = 0;
        const OFFA = 1;
        const STRB = 2;
        const OFFB = 3;
        const OPS = 4;
        const SIDES = 5;
        const IDXS = 6;
        const RESLEN = 7;
        const MARK = 8;
        const DIFFIDX = 9;
        const NOPCOUNT = 10;
        const SKIPPED = 11;
        const OPVAL = 12;
        const PREVOP = 13;
        const TRIMMED = 14;
        const i32ArrT = this.i32Arr();
        const NULL_SENTINEL = -2; // outside {-1,0,1} — Node's `null`.
        const NOP = 0;
        const INSERT = 1;
        const DELETE = -1;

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
        const pushOpAt = (pushK: (c: Code) => void): void => {
          c.localGet(OPS);
          pushK(c);
          c.arrayGet(i32ArrT);
        };
        const pushIdxAt = (pushK: (c: Code) => void): ((c: Code) => void) => {
          return (x) => {
            x.localGet(IDXS);
            pushK(x);
            x.arrayGet(i32ArrT);
          };
        };
        // strRef/from/to for the line at `pushK`, selecting actual
        // (side=0) vs expected (side=1) — three independent reads of
        // `sides[pushK]` (a pure array read, safe to repeat).
        const pushEmitLine = (pushK: (c: Code) => void): void => {
          const idxAt = pushIdxAt(pushK);
          const pushSide = (): void => {
            c.localGet(SIDES);
            pushK(c);
            c.arrayGet(i32ArrT);
          };
          pushSide();
          c.ifResult(strRefT);
          c.localGet(STRB);
          c.else_();
          c.localGet(STRA);
          c.end();
          pushSide();
          c.ifResult(I32);
          pushLineFrom(OFFB, idxAt);
          c.else_();
          pushLineFrom(OFFA, idxAt);
          c.end();
          pushSide();
          c.ifResult(I32);
          pushLineTo(OFFB, idxAt);
          c.else_();
          pushLineTo(OFFA, idxAt);
          c.end();
          c.call(this.ibPutRange());
        };
        const putLit = (s: string): void => {
          this.deps.lit(c, s);
          c.call(this.ibPuts());
        };

        c.i32Const(0);
        c.localSet(NOPCOUNT);
        c.i32Const(0);
        c.localSet(SKIPPED);
        this.pushMark(c);
        c.localSet(MARK);

        c.localGet(RESLEN);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(DIFFIDX);
        c.block(); // outer break
        c.loop(); // outer continue
        c.localGet(DIFFIDX);
        c.i32Const(0);
        c.i32LtS();
        c.brIf(1); // break outer block (loop=0 here, block=1)

        pushOpAt((x) => x.localGet(DIFFIDX));
        c.localSet(OPVAL);

        c.localGet(DIFFIDX);
        c.localGet(RESLEN);
        c.i32Const(1);
        c.i32Sub();
        c.i32LtS();
        c.ifResult(I32);
        pushOpAt((x) => {
          x.localGet(DIFFIDX);
          x.i32Const(1);
          x.i32Add();
        });
        c.else_();
        c.i32Const(NULL_SENTINEL);
        c.end();
        c.localSet(PREVOP);

        // previousOperation === NOP && operation !== previousOperation
        c.localGet(PREVOP);
        c.i32Const(NOP);
        c.i32Eq();
        c.localGet(OPVAL);
        c.localGet(PREVOP);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        c.localGet(NOPCOUNT);
        c.i32Const(6);
        c.i32Eq();
        c.ifVoid();
        putLit("  ");
        pushEmitLine((x) => {
          x.localGet(DIFFIDX);
          x.i32Const(1);
          x.i32Add();
        });
        putLit("\n");
        c.else_();
        c.localGet(NOPCOUNT);
        c.i32Const(7);
        c.i32Eq();
        c.ifVoid();
        putLit("  ");
        pushEmitLine((x) => {
          x.localGet(DIFFIDX);
          x.i32Const(2);
          x.i32Add();
        });
        putLit("\n");
        putLit("  ");
        pushEmitLine((x) => {
          x.localGet(DIFFIDX);
          x.i32Const(1);
          x.i32Add();
        });
        putLit("\n");
        c.else_();
        c.localGet(NOPCOUNT);
        c.i32Const(8);
        c.i32GeS();
        c.ifVoid();
        putLit("...\n");
        putLit("  ");
        pushEmitLine((x) => {
          x.localGet(DIFFIDX);
          x.i32Const(1);
          x.i32Add();
        });
        putLit("\n");
        c.i32Const(1);
        c.localSet(SKIPPED);
        c.end();
        c.end();
        c.end();
        c.i32Const(0);
        c.localSet(NOPCOUNT);
        c.end();

        c.localGet(OPVAL);
        c.i32Const(INSERT);
        c.i32Eq();
        c.ifVoid();
        putLit("+ ");
        pushEmitLine((x) => x.localGet(DIFFIDX));
        putLit("\n");
        c.else_();
        c.localGet(OPVAL);
        c.i32Const(DELETE);
        c.i32Eq();
        c.ifVoid();
        putLit("- ");
        pushEmitLine((x) => x.localGet(DIFFIDX));
        putLit("\n");
        c.else_();
        c.localGet(NOPCOUNT);
        c.i32Const(5);
        c.i32LtS();
        c.ifVoid();
        putLit("  ");
        pushEmitLine((x) => x.localGet(DIFFIDX));
        putLit("\n");
        c.end();
        c.localGet(NOPCOUNT);
        c.i32Const(1);
        c.i32Add();
        c.localSet(NOPCOUNT);
        c.end();
        c.end();

        c.localGet(DIFFIDX);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(DIFFIDX);
        c.br(0); // continue outer loop (loop=0 here, directly inside it)
        c.end();
        c.end();

        c.localGet(MARK);
        c.call(this.ibTake());
        c.call(this.deps.strTrimEnd());
        c.localSet(TRIMMED);
        putLit("\n");
        c.localGet(TRIMMED);
        c.call(this.ibPuts());
        c.localGet(MARK);
        c.call(this.ibTake());
        c.localGet(SKIPPED);
        this.mb.setBody(
          idx,
          [
            I32 /* MARK=8 */,
            I32 /* DIFFIDX=9 */,
            I32 /* NOPCOUNT=10 */,
            I32 /* SKIPPED=11 */,
            I32 /* OPVAL=12 */,
            I32 /* PREVOP=13 */,
            strRefT /* TRIMMED=14 */,
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    printMyersDiff: (typeof inspDiffPrintPart)["printMyersDiff"];
  }
}
