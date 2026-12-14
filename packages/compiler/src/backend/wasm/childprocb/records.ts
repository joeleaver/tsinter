/* ChildProcBuilder part: the record primitives (u32 and f64 loads and
 * stores, a run's size) and the staging of one string run into the
 * request.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpRecordsPart = {
  /* ── record primitives ──────────────────────────────────────────────── */

  /** u32 little-endian load from the address in `addrLocal` + off, built
   * from two 16-bit loads (no alignment claimed). */
  emitLoadU32(c: Code, addrLocal: number, off: number): void {
    c.localGet(addrLocal);
    c.i32Const(off);
    c.i32Add();
    c.i32Load16U();
    c.localGet(addrLocal);
    c.i32Const(off + 2);
    c.i32Add();
    c.i32Load16U();
    c.i32Const(16);
    c.i32Shl();
    c.i32Or();
  },

  /** Store the i32 `push()` leaves at `addrLocal` + off. */
  emitStoreU32(c: Code, addrLocal: number, off: number, push: () => void): void {
    c.localGet(addrLocal);
    c.i32Const(off);
    c.i32Add();
    push();
    c.i32Store();
  },

  /** Store the f64 in `valLocal` at `addrLocal` + off as two u32 words
   * (low word first — little-endian). `bitsLocal` is an i64 scratch. */
  emitStoreF64(c: Code, addrLocal: number, off: number, valLocal: number, bitsLocal: number): void {
    c.localGet(valLocal);
    c.i64ReinterpretF64();
    c.localSet(bitsLocal);
    this.emitStoreU32(c, addrLocal, off, () => {
      c.localGet(bitsLocal);
      c.i32WrapI64();
    });
    this.emitStoreU32(c, addrLocal, off + 4, () => {
      c.localGet(bitsLocal);
      c.i64Const(32n);
      c.i64ShrU();
      c.i32WrapI64();
    });
  },

  /** Push the byte size of one run for the string in `strLocal`:
   * 4 + roundUp4(2 * length). An upper bound when the run is cut. */
  emitRunSize(c: Code, strLocal: number): void {
    c.localGet(strLocal);
    c.arrayLen();
    c.i32Const(2);
    c.i32Mul();
    c.i32Const(3);
    c.i32Add();
    c.i32Const(-4);
    c.i32And();
    c.i32Const(4);
    c.i32Add();
  },

  /** `%w.cp.stageRun(s, ptr, cut) -> next` — writes one run at ptr: a u32
   * code-unit count, the code units (two byte stores each), zero padding
   * to the next multiple of 4; answers the address after it. With cut =
   * 1 the run stops at the string's first U+0000 (Node's process.env
   * setter's cut, applied when the module sends its own environment). */
  stageRunHelper(): number {
    return this.cached("stageRun", [this.strRef(), I32, I32], [I32], (idx) => {
      const c = new Code();
      const S = 0;
      const PTR = 1;
      const CUT = 2;
      const LEN = 3;
      const I = 4;
      const END = 5;
      const NEXT = 6;
      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      // The cut: LEN = the index of the first U+0000, when asked.
      c.localGet(CUT);
      c.ifVoid();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.localSet(LEN);
      c.br(2);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      // The count.
      c.localGet(PTR);
      c.localGet(LEN);
      c.i32Store();
      // The code units.
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(PTR);
      c.i32Const(4);
      c.i32Add();
      c.localGet(I);
      c.i32Const(1);
      c.i32Shl();
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Store8();
      c.localGet(PTR);
      c.i32Const(5);
      c.i32Add();
      c.localGet(I);
      c.i32Const(1);
      c.i32Shl();
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(8);
      c.i32ShrU();
      c.i32Store8();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // Zero padding from END up to NEXT (at most 3 bytes).
      c.localGet(PTR);
      c.i32Const(4);
      c.i32Add();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Shl();
      c.i32Add();
      c.localSet(END);
      c.localGet(PTR);
      c.i32Const(4);
      c.i32Add();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Shl();
      c.i32Const(3);
      c.i32Add();
      c.i32Const(-4);
      c.i32And();
      c.i32Add();
      c.localSet(NEXT);
      c.block();
      c.loop();
      c.localGet(END);
      c.localGet(NEXT);
      c.i32GeU();
      c.brIf(1);
      c.localGet(END);
      c.i32Const(0);
      c.i32Store8();
      c.localGet(END);
      c.i32Const(1);
      c.i32Add();
      c.localSet(END);
      c.br(0);
      c.end();
      c.end();
      c.localGet(NEXT);
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    emitLoadU32: (typeof cpRecordsPart)["emitLoadU32"];
    emitStoreU32: (typeof cpRecordsPart)["emitStoreU32"];
    emitStoreF64: (typeof cpRecordsPart)["emitStoreF64"];
    emitRunSize: (typeof cpRecordsPart)["emitRunSize"];
    stageRunHelper: (typeof cpRecordsPart)["stageRunHelper"];
  }
}
