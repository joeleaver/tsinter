/* Assembler part: the output runtime. Staging UTF-16 strings and raw
 * bytes into linear memory at the cursor (stage, putc, flush,
 * stageBytes, stageStrUtf16), and growing memory to fit.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const outputStagingPart = {
  /** The output runtime, emitted once per module on first console use:
   * a bump cursor into linear memory plus stage (copy a GC byte array to
   * the cursor), putc (one byte), and flush (hand [0, cursor) to the
   * host's write and reset). Memory below the cursor is only ever staging
   * space — nothing else allocates in it, so offset 0 is always the line
   * start. */
  ensureHelpers(): { stage: number; putc: number; flush: number } {
    if (this.helpers !== null) return this.helpers;
    const bytesRef: ValType = { kind: "ref", nullable: true, typeIndex: this.strType };

    // stage: UTF-16 code units → UTF-8 bytes at the cursor. THE write-
    // boundary transcode (S002): surrogate pairs become one 4-byte
    // sequence, lone surrogates become U+FFFD — bit-for-bit what Node's
    // stdout write does to a JS string. Capacity is reserved up front at
    // the 3-bytes-per-unit worst case (a pair's 4 bytes span 2 units).
    const stage = this.mb.declareFunc(this.mb.funcType([bytesRef], []), "%w.stage");
    {
      const c = new Code();
      const LEN = 1;
      const I = 2;
      const U = 3; // the unit, then reused as the pair's code point
      const NEXT = 4;
      const CUR = 5;
      const PAIRED = 6;
      // mem[cur + off] = <push>; the caller advances CUR separately.
      const store8 = (off: number, push: () => void): void => {
        c.localGet(CUR);
        if (off > 0) {
          c.i32Const(off);
          c.i32Add();
        }
        push();
        c.i32Store8();
      };
      const advance = (n: number): void => {
        c.localGet(CUR);
        c.i32Const(n);
        c.i32Add();
        c.localSet(CUR);
      };
      c.localGet(0);
      c.arrayLen();
      c.localSet(LEN);
      this.emitEnsureCapacity(c, () => {
        c.localGet(LEN);
        c.i32Const(3);
        c.i32Mul();
      });
      c.globalGet(this.cursorGlobal);
      c.localSet(CUR);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      // ASCII
      c.localGet(U);
      c.i32Const(0x80);
      c.i32LtU();
      c.ifVoid();
      {
        store8(0, () => c.localGet(U));
        advance(1);
      }
      c.else_();
      {
        // 2-byte
        c.localGet(U);
        c.i32Const(0x800);
        c.i32LtU();
        c.ifVoid();
        {
          store8(0, () => {
            c.i32Const(0xc0);
            c.localGet(U);
            c.i32Const(6);
            c.i32ShrU();
            c.i32Or();
          });
          store8(1, () => {
            c.i32Const(0x80);
            c.localGet(U);
            c.i32Const(0x3f);
            c.i32And();
            c.i32Or();
          });
          advance(2);
        }
        c.else_();
        {
          // surrogate area?
          c.localGet(U);
          c.i32Const(0xf800);
          c.i32And();
          c.i32Const(0xd800);
          c.i32Eq();
          c.ifVoid();
          {
            // paired ⟺ high surrogate + a low surrogate follows
            c.i32Const(0);
            c.localSet(PAIRED);
            c.localGet(U);
            c.i32Const(0xdc00);
            c.i32LtU();
            c.ifVoid();
            c.localGet(I);
            c.localGet(LEN);
            c.i32LtU();
            c.ifVoid();
            c.localGet(0);
            c.localGet(I);
            c.arrayGetU(this.strType);
            c.localSet(NEXT);
            c.localGet(NEXT);
            c.i32Const(0xfc00);
            c.i32And();
            c.i32Const(0xdc00);
            c.i32Eq();
            c.ifVoid();
            c.i32Const(1);
            c.localSet(PAIRED);
            c.end();
            c.end();
            c.end();
            c.localGet(PAIRED);
            c.ifVoid();
            {
              // cp = 0x10000 + ((u - 0xD800) << 10) + (next - 0xDC00)
              c.localGet(U);
              c.i32Const(0xd800);
              c.i32Sub();
              c.i32Const(10);
              c.i32Shl();
              c.localGet(NEXT);
              c.i32Const(0xdc00);
              c.i32Sub();
              c.i32Add();
              c.i32Const(0x10000);
              c.i32Add();
              c.localSet(U);
              store8(0, () => {
                c.i32Const(0xf0);
                c.localGet(U);
                c.i32Const(18);
                c.i32ShrU();
                c.i32Or();
              });
              store8(1, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(12);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              store8(2, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(6);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              store8(3, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              advance(4);
              c.localGet(I);
              c.i32Const(1);
              c.i32Add();
              c.localSet(I);
            }
            c.else_();
            {
              // lone surrogate → U+FFFD (EF BF BD)
              store8(0, () => c.i32Const(0xef));
              store8(1, () => c.i32Const(0xbf));
              store8(2, () => c.i32Const(0xbd));
              advance(3);
            }
            c.end();
          }
          c.else_();
          {
            // 3-byte BMP
            store8(0, () => {
              c.i32Const(0xe0);
              c.localGet(U);
              c.i32Const(12);
              c.i32ShrU();
              c.i32Or();
            });
            store8(1, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(6);
              c.i32ShrU();
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            store8(2, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            advance(3);
          }
          c.end();
        }
        c.end();
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(CUR);
      c.globalSet(this.cursorGlobal);
      this.mb.setBody(stage, [I32, I32, I32, I32, I32, I32], c.bytes());
    }

    const putc = this.mb.declareFunc(this.mb.funcType([I32], []), "%w.putc");
    {
      const c = new Code();
      this.emitEnsureCapacity(c, () => c.i32Const(1));
      c.globalGet(this.cursorGlobal);
      c.localGet(0);
      c.i32Store8();
      c.globalGet(this.cursorGlobal);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.cursorGlobal);
      this.mb.setBody(putc, [], c.bytes());
    }

    const flush = this.mb.declareFunc(this.mb.funcType([I32], []), "%w.flush");
    {
      const c = new Code();
      c.localGet(0);
      if (this.lib !== null) c.globalGet(this.libStageBaseG);
      else c.i32Const(0);
      c.globalGet(this.cursorGlobal);
      if (this.lib !== null) {
        c.globalGet(this.libStageBaseG);
        c.i32Sub();
      }
      c.call(this.writeFunc);
      if (this.lib !== null) c.globalGet(this.libStageBaseG);
      else c.i32Const(0);
      c.globalSet(this.cursorGlobal);
      this.mb.setBody(flush, [], c.bytes());
    }

    this.helpers = { stage, putc, flush };
    return this.helpers;
  },

  /** %w.stageBytes(bytes) → void — `%w.stage`'s raw-byte twin, INC-26 P1
   * (process.stdoutWriteBytes). No transcode: bytes are already the tier's
   * OWN wire format, so this is a 1:1 copy at the cursor instead of
   * `%w.stage`'s UTF-16-to-UTF-8 walk — capacity is reserved for exactly
   * `len` bytes, never `len` times a multiplier. Advances the cursor
   * (unlike `%w.proc.readHostStr`'s INBOUND read, this is an ordinary
   * OUTPUT stage — `%w.flush` reads memory[0, cursor) same as ever). */
  stageBytesHelper(): number {
    if (this.stageBytesFunc !== null) return this.stageBytesFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], []), "%w.stageBytes");
    this.stageBytesFunc = idx;
    const c = new Code();
    const B = 0;
    const LEN = 1;
    const OFF = 2;
    const I = 3;
    const CUR = 4;
    c.localGet(B);
    c.structGet(this.bytesB.bytesType(), 2); // len, in elements (u8 ⇒ bytes)
    c.localSet(LEN);
    c.localGet(B);
    c.structGet(this.bytesB.bytesType(), 1); // off, in bytes
    c.localSet(OFF);
    this.emitEnsureCapacity(c, () => c.localGet(LEN));
    c.globalGet(this.cursorGlobal);
    c.localSet(CUR);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(LEN);
    c.i32GeU();
    c.brIf(1);
    c.localGet(CUR);
    c.localGet(I);
    c.i32Add();
    c.localGet(B);
    c.structGet(this.bytesB.bytesType(), 0); // buf
    c.localGet(OFF);
    c.localGet(I);
    c.i32Add();
    c.arrayGetU(this.bytesB.bufType());
    c.i32Store8();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(CUR);
    c.localGet(LEN);
    c.i32Add();
    c.globalSet(this.cursorGlobal);
    this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    return idx;
  },

  /** %w.stageStrUtf16(str) → len (i32) — INC-26 P3 (`process.chdir`'s ONLY
   * OUTBOUND-string import, design §2.2's own retry-region reused in
   * reverse): writes `str`'s UTF-16 code units, little-endian, 2 bytes
   * each, AT THE CURSOR — like `%w.proc.readHostStr`'s INBOUND read and
   * UNLIKE `stageBytesHelper`'s OUTPUT stage, this does NOT advance the
   * cursor (a single, one-shot write, never accumulated with anything
   * else before the caller reads it back out). Relies on the SAME
   * measured invariant M-17 proved for every dynamic libCall site (the
   * cursor is 0 whenever a libCall dispatches): the caller passes
   * `this.cursorGlobal`'s current value as `ptr` directly, never a value
   * this function returns. No `i32Store16` exists in this file's opcode
   * set (only `i32Store8`/`i32Load16U`, INC-26 P1's own inbound read) —
   * two `i32Store8`s per code unit, `stageBytesHelper`'s own per-element
   * loop shape, is the conservative choice over widening `Code`'s own
   * opcode surface for a single caller. */
  stageStrUtf16Helper(): number {
    if (this.stageStrUtf16Func !== null) return this.stageStrUtf16Func;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [I32]), "%w.stageStrUtf16");
    this.stageStrUtf16Func = idx;
    const c = new Code();
    const S = 0;
    const LEN = 1;
    const CUR = 2;
    const I = 3;
    c.localGet(S);
    c.arrayLen();
    c.localSet(LEN);
    this.emitEnsureCapacity(c, () => {
      c.localGet(LEN);
      c.i32Const(2);
      c.i32Mul();
    });
    c.globalGet(this.cursorGlobal);
    c.localSet(CUR);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(LEN);
    c.i32GeU();
    c.brIf(1);
    // low byte at CUR + I*2
    c.localGet(CUR);
    c.localGet(I);
    c.i32Const(2);
    c.i32Mul();
    c.i32Add();
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.i32Store8();
    // high byte at CUR + I*2 + 1
    c.localGet(CUR);
    c.localGet(I);
    c.i32Const(2);
    c.i32Mul();
    c.i32Add();
    c.i32Const(1);
    c.i32Add();
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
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
    c.localGet(LEN);
    this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    return idx;
  },

  /** if (cursor + need > memory.size * 64Ki) grow by the shortfall in
   * pages, trapping on allocation failure (grow answers -1). `need` must
   * push one i32 and is emitted twice. */
  emitEnsureCapacity(c: Code, need: () => void): void {
    if (this.lib !== null) {
      // library mode: the contract's memory limit, a named stop (S147)
      c.globalGet(this.cursorGlobal);
      c.i64ExtendI32U();
      need();
      c.i64ExtendI32U();
      c.i64Add();
      c.call(this.libGrow());
      return;
    }
    const bytesInPages = () => {
      c.memorySize();
      c.i32Const(16);
      c.i32Shl();
    };
    c.globalGet(this.cursorGlobal);
    need();
    c.i32Add();
    bytesInPages();
    c.i32GtU();
    c.ifVoid();
    {
      c.globalGet(this.cursorGlobal);
      need();
      c.i32Add();
      bytesInPages();
      c.i32Sub();
      c.i32Const(0xffff);
      c.i32Add();
      c.i32Const(16);
      c.i32ShrU();
      c.memoryGrow();
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.unreachable(); // out of memory: trap, never truncate output
      c.end();
    }
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    ensureHelpers: (typeof outputStagingPart)["ensureHelpers"];
    stageBytesHelper: (typeof outputStagingPart)["stageBytesHelper"];
    stageStrUtf16Helper: (typeof outputStagingPart)["stageStrUtf16Helper"];
    emitEnsureCapacity: (typeof outputStagingPart)["emitEnsureCapacity"];
  }
}
