/* InspectBuilder part: Node's groupArrayElements (group), the grid
 * grouping of an array's entries, and the break-length test before it
 * (belowBreak).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { BREAK_LENGTH, COMPACT } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspGroupPart = {
  /** `%w.insp.belowBreak(base, start)` → i32 — isBelowBreakLength over the
   * top frame, counting UTF-16 LENGTHS (not widths — that is the grid's
   * measure, and the two are deliberately different in Node).
   *
   * The entry count is added TWICE, once into `total` and again in the
   * early test, which is Node's own comment-acknowledged rough estimate.
   * It is kept for fidelity, and for n >= 1 it is also PROVABLY REDUNDANT:
   * the early test fails only when `2n + start > 80`, and since every entry
   * renders at least one character the accumulating loop reaches `n + start
   * + sum >= 2n + start` by its last iteration, so it would have failed
   * too. (An entry can never be empty: the frontend builds each as `key +
   * ": " + value`, or as a child rendering, and no rendering in the tier
   * produces the empty string.)
   *
   * The n = 0 case is the one place the two forms differ — the early test
   * can still fail on `start > 80` where the loop has no iterations to fail
   * in — and it is unreachable: every caller answers an empty composite
   * with its literal BEFORE opening a frame, so no frame ever reaches `end`
   * with zero entries. So the line stays verbatim and stays unpinned; there
   * is no reachable input that distinguishes the two, and a test asserting
   * otherwise would be pinning something Node does not do. */
  belowBreak(): number {
    return this.cached("belowBreak", [this.deps.strRef(), I32], [I32], (idx) => {
      const c = new Code();
      const BASE = 0;
      const START = 1;
      const BI = 2;
      const N = 3;
      const TOTAL = 4;
      const I = 5;
      this.pushTopBase(c);
      c.localSet(BI);
      c.globalGet(this.nitems());
      c.localGet(BI);
      c.i32Sub();
      c.localSet(N);
      c.localGet(N);
      c.localGet(START);
      c.i32Add();
      c.localSet(TOTAL);
      c.localGet(TOTAL);
      c.localGet(N);
      c.i32Add();
      c.i32Const(BREAK_LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(TOTAL);
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(I);
        x.i32Add();
      });
      c.call(this.ib.vlen());
      c.i32Add();
      c.localSet(TOTAL);
      c.localGet(TOTAL);
      c.i32Const(BREAK_LENGTH);
      c.i32GtS();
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
      // `base === '' || !base.includes('\n')`
      c.localGet(BASE);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(BASE);
      c.i32Const(0);
      c.localGet(BASE);
      c.arrayLen();
      c.i32Const(0x0a);
      c.call(this.contains());
      c.i32Eqz();
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.insp.group(trailingMore)` — groupArrayElements, which rewrites the
   * top frame's items into grid ROWS when the entries are short and
   * numerous. The measure here is DISPLAY WIDTH (insp_width), unlike
   * break-length's code units.
   *
   * Node's padding expression is `maxLineLength[col] + output[j].length -
   * dataLen[j]` as a padStart/padEnd TARGET, mixing a width-derived column
   * size with a length-derived correction; since the pad target is a
   * length and the string's own length appears on both sides, the whole
   * thing reduces to `maxLineLength[col] - width - 2` SPACES, which is what
   * this emits (and what the C emits). The correction terms exist for
   * colored output, which the frontend fences off. */
  group(): number {
    return this.cached("group", [I32], [], (idx) => {
      const c = new Code();
      const MORE = 0;
      const BI = 1;
      const FULL = 2;
      const OUT = 3;
      const I = 4;
      const J = 5;
      const W = 6;
      const NCOLS = 7;
      const MAX = 8;
      const TARGET = 9;
      const PADSTART = 10;
      const MARK = 11;
      const LM = 12;
      const NROWS = 13;
      const TOTAL = 14; // f64
      const MAXLEN = 15; // f64
      const ACTMAX = 16; // f64
      const BMAX = 17; // f64
      const COLS = 18; // f64
      const DL = 19; // i32 array
      const MLL = 20; // i32 array
      const ROWS = 21; // str array
      this.pushTopBase(c);
      c.localSet(BI);
      c.globalGet(this.nitems());
      c.localGet(BI);
      c.i32Sub();
      c.localSet(FULL);
      // The "... n more items" tail is excluded from the grid.
      c.localGet(FULL);
      c.localGet(MORE);
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Sub();
      c.localSet(OUT);
      c.localGet(OUT);
      c.arrayNewDefault(this.i32Arr());
      c.localSet(DL);
      c.f64Const(0);
      c.localSet(TOTAL);
      c.f64Const(0);
      c.localSet(MAXLEN);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(OUT);
      c.i32GeS();
      c.brIf(1);
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(I);
        x.i32Add();
      });
      c.call(this.flat());
      c.call(this.width());
      c.localSet(W);
      c.localGet(DL);
      c.localGet(I);
      c.localGet(W);
      c.arraySet(this.i32Arr());
      c.localGet(TOTAL);
      c.localGet(W);
      c.f64ConvertI32S();
      c.f64Add();
      c.f64Const(2);
      c.f64Add();
      c.localSet(TOTAL);
      c.localGet(MAXLEN);
      c.localGet(W);
      c.f64ConvertI32S();
      c.f64Lt();
      c.ifVoid();
      c.localGet(W);
      c.f64ConvertI32S();
      c.localSet(MAXLEN);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(MAXLEN);
      c.f64Const(2);
      c.f64Add();
      c.localSet(ACTMAX);
      // Gate 1: at least three entries fit side by side.
      c.localGet(ACTMAX);
      c.f64Const(3);
      c.f64Mul();
      c.globalGet(this.indentGlobal());
      c.f64ConvertI32S();
      c.f64Add();
      c.f64Const(BREAK_LENGTH);
      c.f64Lt();
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      // Gate 2: no single entry dwarfs the rest.
      c.localGet(TOTAL);
      c.localGet(ACTMAX);
      c.f64Div();
      c.f64Const(5);
      c.f64Gt();
      c.localGet(MAXLEN);
      c.f64Const(6);
      c.f64Le();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      // averageBias divides by the FULL entry count (the more-items tail
      // included) while the column estimate uses the grid's count — that
      // asymmetry is Node's, verbatim.
      c.localGet(ACTMAX);
      c.f64Const(3);
      c.f64Sub();
      c.localGet(ACTMAX);
      c.localGet(TOTAL);
      c.localGet(FULL);
      c.f64ConvertI32S();
      c.f64Div();
      c.f64Sub();
      c.f64Sqrt();
      c.f64Sub();
      c.f64Const(1);
      c.f64Max();
      c.localSet(BMAX);
      // columns = min(round(sqrt(2.5 * biasedMax * out) / biasedMax),
      //               floor((80 - indent) / actualMax), compact * 4, 15)
      c.f64Const(2.5);
      c.localGet(BMAX);
      c.f64Mul();
      c.localGet(OUT);
      c.f64ConvertI32S();
      c.f64Mul();
      c.f64Sqrt();
      c.localGet(BMAX);
      c.f64Div();
      // MathRound is floor(x + 0.5) — NOT f64.nearest, which breaks ties to
      // even. The argument is never negative here, so the two forms of
      // "round half up" agree.
      c.f64Const(0.5);
      c.f64Add();
      c.f64Floor();
      c.f64Const(BREAK_LENGTH);
      c.globalGet(this.indentGlobal());
      c.f64ConvertI32S();
      c.f64Sub();
      c.localGet(ACTMAX);
      c.f64Div();
      c.f64Floor();
      c.f64Min();
      c.f64Const(COMPACT * 4);
      c.f64Min();
      c.f64Const(15);
      c.f64Min();
      c.localSet(COLS);
      c.localGet(COLS);
      c.f64Const(1);
      c.f64Le();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(COLS);
      c.i32TruncF64S();
      c.localSet(NCOLS);
      // maxLineLength per column: the widest entry in that column, + 2.
      c.localGet(NCOLS);
      c.arrayNewDefault(this.i32Arr());
      c.localSet(MLL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(NCOLS);
      c.i32GeS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(LM);
      c.localGet(I);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(OUT);
      c.i32GeS();
      c.brIf(1);
      c.localGet(DL);
      c.localGet(J);
      c.arrayGet(this.i32Arr());
      c.localSet(W);
      c.localGet(W);
      c.localGet(LM);
      c.i32GtS();
      c.ifVoid();
      c.localGet(W);
      c.localSet(LM);
      c.end();
      c.localGet(J);
      c.localGet(NCOLS);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(MLL);
      c.localGet(I);
      c.localGet(LM);
      c.i32Const(2);
      c.i32Add();
      c.arraySet(this.i32Arr());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(this.fnum());
      c.globalGet(this.nframes());
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.i32Arr());
      c.localSet(PADSTART);
      // One row per NCOLS entries, plus a slot for the more-items tail.
      c.localGet(OUT);
      c.localGet(NCOLS);
      c.i32Add();
      c.i32Const(1);
      c.i32Sub();
      c.localGet(NCOLS);
      c.i32DivS();
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(this.eqArr());
      c.localSet(ROWS);
      c.i32Const(0);
      c.localSet(NROWS);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(OUT);
      c.i32GeS();
      c.brIf(1);
      c.localGet(I);
      c.localGet(NCOLS);
      c.i32Add();
      c.localGet(OUT);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(I);
      c.localGet(NCOLS);
      c.i32Add();
      c.else_();
      c.localGet(OUT);
      c.end();
      c.localSet(MAX);
      c.globalGet(this.len());
      c.localSet(MARK);
      c.localGet(I);
      c.localSet(J);
      // Every entry but the last in the row carries its ", " separator and
      // is padded to the column width.
      c.block();
      c.loop();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localGet(MAX);
      c.i32GeS();
      c.brIf(1);
      c.localGet(DL);
      c.localGet(J);
      c.arrayGet(this.i32Arr());
      c.localSet(W);
      c.localGet(MLL);
      c.localGet(J);
      c.localGet(I);
      c.i32Sub();
      c.arrayGet(this.i32Arr());
      c.localSet(TARGET);
      c.localGet(PADSTART);
      c.ifVoid();
      c.localGet(TARGET);
      c.localGet(W);
      c.i32Sub();
      c.i32Const(2);
      c.i32Sub();
      c.call(this.ibSpaces());
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(J);
        x.i32Add();
      });
      c.call(this.ibPuts());
      this.deps.lit(c, ", ");
      c.call(this.ibPuts());
      c.else_();
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(J);
        x.i32Add();
      });
      c.call(this.ibPuts());
      this.deps.lit(c, ", ");
      c.call(this.ibPuts());
      c.localGet(TARGET);
      c.localGet(W);
      c.i32Sub();
      c.i32Const(2);
      c.i32Sub();
      c.call(this.ibSpaces());
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      // The row's last entry: right-aligned under padStart, bare otherwise.
      c.localGet(PADSTART);
      c.ifVoid();
      c.localGet(MLL);
      c.localGet(J);
      c.localGet(I);
      c.i32Sub();
      c.arrayGet(this.i32Arr());
      c.i32Const(2);
      c.i32Sub();
      c.localGet(DL);
      c.localGet(J);
      c.arrayGet(this.i32Arr());
      c.i32Sub();
      c.call(this.ibSpaces());
      c.end();
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(J);
        x.i32Add();
      });
      c.call(this.ibPuts());
      c.localGet(ROWS);
      c.localGet(NROWS);
      c.localGet(MARK);
      c.call(this.ibTake());
      c.arraySet(this.eqArr());
      c.localGet(NROWS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NROWS);
      c.localGet(I);
      c.localGet(NCOLS);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(MORE);
      c.ifVoid();
      c.localGet(ROWS);
      c.localGet(NROWS);
      this.pushItem(c, (x) => {
        x.localGet(BI);
        x.localGet(OUT);
        x.i32Add();
      });
      c.arraySet(this.eqArr());
      c.localGet(NROWS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NROWS);
      c.end();
      // Rows replace the entries in place; the frame shrinks.
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(NROWS);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.items());
      c.localGet(BI);
      c.localGet(I);
      c.i32Add();
      c.localGet(ROWS);
      c.localGet(I);
      c.arrayGet(this.eqArr());
      c.arraySet(this.eqArr());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(BI);
      c.localGet(NROWS);
      c.i32Add();
      c.globalSet(this.nitems());
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, F64, F64, F64, F64, F64,
          this.i32ArrRef(), this.i32ArrRef(), this.eqArrRef()],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    belowBreak: (typeof inspGroupPart)["belowBreak"];
    group: (typeof inspGroupPart)["group"];
  }
}
