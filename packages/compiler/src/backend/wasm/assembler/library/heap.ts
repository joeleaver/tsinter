/* Assembler part: library mode, the persistent heap (SEMANTICS.md S147).
 * Growing memory, the corrupt-header failure, %lib.alloc and %lib.free.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32, I64 } from "../../module.js";
import { LIB_STAGE_BASE, LIB_CODE_FENCE, LIB_MEM_CAP_PAGES, LIB_TAG_LIVE, LIB_TAG_FREE } from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libHeapPart = {
  /** `%lib.grow(top: i64)`: linear memory reaches at least `top` bytes, or
   * the named stop: past the library contract's limit (S147) or a failed
   * memory.grow. Never a wrap. */
  libGrow(): number {
    if (this.libGrowFunc !== null) return this.libGrowFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I64], []), "%lib.grow");
    this.libGrowFunc = idx;
    const c = new Code();
    const fail = (): void => {
      this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
        this.pushStrLitInto(c, `tsinter: the module's memory would pass its ${LIB_MEM_CAP_PAGES / 16384} GiB limit`);
        stage();
      });
      c.unreachable();
    };
    c.localGet(0);
    c.i64Const(BigInt(LIB_MEM_CAP_PAGES) * 65536n);
    c.i64GtU();
    c.ifVoid();
    fail();
    c.end();
    c.localGet(0);
    c.memorySize();
    c.i64ExtendI32U();
    c.i64Const(16n);
    c.i64Shl();
    c.i64GtU();
    c.ifVoid();
    // pages = ceil((top - size) / 64 KiB)
    c.localGet(0);
    c.memorySize();
    c.i64ExtendI32U();
    c.i64Const(16n);
    c.i64Shl();
    c.i64Sub();
    c.i64Const(0xffffn);
    c.i64Add();
    c.i64Const(16n);
    c.i64ShrU();
    c.i32WrapI64();
    c.memoryGrow();
    c.i32Const(-1);
    c.i32Eq();
    c.ifVoid();
    fail();
    c.end();
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.corrupt()`: a block header the heap did not write (S147). */
  libCorrupt(): number {
    if (this.libCorruptFunc !== null) return this.libCorruptFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%lib.corrupt");
    this.libCorruptFunc = idx;
    const c = new Code();
    this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
      this.pushStrLitInto(c, "tsinter: the tsinter:memory heap is corrupted (a write past the end of a block?)");
      stage();
    });
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.alloc(n) → p` (SEMANTICS.md S147): the persistent heap, at
   * [LIB_STAGE_BASE, heapTop), below the scratch arena. A block is an
   * 8-byte header [payload size, tag] and its payload (8-aligned, at least
   * 8 bytes); a free block's payload starts with the next free block. The
   * free list is searched first fit, in free order (the last freed first);
   * else the heap grows at its top, moving the scratch arena's base up,
   * which needs the arena empty (a fence otherwise: its pointers would
   * move). The payload is handed out zeroed. tsinter:memory's shim in the
   * harness is a line-for-line model of this. */
  libAlloc(): number {
    if (this.libAllocFunc !== null) return this.libAllocFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%lib.alloc");
    this.libAllocFunc = idx;
    const c = new Code();
    const N = 0, SZ = 1, B = 2, PREV = 3, TOP = 4;
    // the payload size, 8-aligned, at least 8 (n < 2^31: no overflow)
    c.localGet(N);
    c.i32Const(7);
    c.i32Add();
    c.i32Const(-8);
    c.i32And();
    c.localSet(SZ);
    c.localGet(SZ);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(8);
    c.localSet(SZ);
    c.end();
    c.globalGet(this.libFreeHeadG);
    c.localSet(B);
    c.block();
    c.loop();
    c.localGet(B);
    c.i32Eqz();
    c.brIf(1);
    // a free block's header must be the heap's own
    c.localGet(B);
    c.i32Const(LIB_STAGE_BASE);
    c.i32LtU();
    c.localGet(B);
    c.globalGet(this.libHeapTopG);
    c.i32GeU();
    c.i32Or();
    c.localGet(B);
    c.i32Const(7);
    c.i32And();
    c.i32Or();
    c.ifVoid();
    c.call(this.libCorrupt());
    c.end();
    c.localGet(B);
    c.load32At(4);
    c.i32Const(LIB_TAG_FREE);
    c.i32Ne();
    c.ifVoid();
    c.call(this.libCorrupt());
    c.end();
    c.localGet(B);
    c.load32At(0);
    c.localGet(SZ);
    c.i32GeU();
    c.ifVoid();
    // unlink: prev.next (or the head) = this.next
    c.localGet(PREV);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(B);
    c.load32At(8);
    c.globalSet(this.libFreeHeadG);
    c.else_();
    c.localGet(PREV);
    c.localGet(B);
    c.load32At(8);
    c.store32At(8);
    c.end();
    c.localGet(B);
    c.i32Const(LIB_TAG_LIVE);
    c.store32At(4);
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.i32Const(0);
    c.localGet(B);
    c.load32At(0);
    c.memoryFill();
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.return_();
    c.end();
    c.localGet(B);
    c.localSet(PREV);
    c.localGet(B);
    c.load32At(8);
    c.localSet(B);
    c.br(0);
    c.end();
    c.end();
    // grow at the top: the scratch arena must be empty
    c.globalGet(this.cursorGlobal);
    c.globalGet(this.libStageBaseG);
    c.i32Ne();
    c.ifVoid();
    this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
      this.pushStrLitInto(c, "tsinter: mem.alloc needs to grow the heap while this call's scratch is in use; allocate before using mem.scratch in the call");
      stage();
    });
    c.unreachable();
    c.end();
    c.globalGet(this.libHeapTopG);
    c.localSet(B);
    c.localGet(B);
    c.i64ExtendI32U();
    c.i64Const(8n);
    c.i64Add();
    c.localGet(SZ);
    c.i64ExtendI32U();
    c.i64Add();
    c.call(this.libGrow());
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.localGet(SZ);
    c.i32Add();
    c.localSet(TOP);
    c.localGet(B);
    c.localGet(SZ);
    c.store32At(0);
    c.localGet(B);
    c.i32Const(LIB_TAG_LIVE);
    c.store32At(4);
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.i32Const(0);
    c.localGet(SZ);
    c.memoryFill();
    c.localGet(TOP);
    c.globalSet(this.libHeapTopG);
    c.localGet(TOP);
    c.globalSet(this.libStageBaseG);
    c.localGet(TOP);
    c.globalSet(this.cursorGlobal);
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    return idx;
  },

  /** `%lib.free(p)` (S147): p must start a live block — the heap is walked
   * block by block from its base to find it (an interior pointer, a
   * pointer mem.alloc never returned and a double free stop by name, as
   * does a header the walk cannot follow); 0 is a no-op. The block goes on
   * the free list's head. */
  libFree(): number {
    if (this.libFreeFunc !== null) return this.libFreeFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], []), "%lib.free");
    this.libFreeFunc = idx;
    const c = new Code();
    const P = 0, B = 1, SZ = 2;
    c.localGet(P);
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    c.i32Const(LIB_STAGE_BASE);
    c.localSet(B);
    c.block();
    c.loop();
    c.localGet(B);
    c.globalGet(this.libHeapTopG);
    c.i32GeU();
    c.brIf(1);
    c.localGet(B);
    c.load32At(0);
    c.localSet(SZ);
    // a header the walk cannot follow
    c.localGet(SZ);
    c.i32Eqz();
    c.localGet(SZ);
    c.i32Const(7);
    c.i32And();
    c.i32Or();
    c.localGet(SZ);
    c.globalGet(this.libHeapTopG);
    c.localGet(B);
    c.i32Sub();
    c.i32Const(8);
    c.i32Sub();
    c.i32GtU();
    c.i32Or();
    c.ifVoid();
    c.call(this.libCorrupt());
    c.end();
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.localGet(P);
    c.i32Eq();
    c.ifVoid();
    c.localGet(B);
    c.load32At(4);
    c.i32Const(LIB_TAG_LIVE);
    c.i32Eq();
    c.ifVoid();
    c.localGet(B);
    c.i32Const(LIB_TAG_FREE);
    c.store32At(4);
    c.localGet(B);
    c.globalGet(this.libFreeHeadG);
    c.store32At(8);
    c.localGet(B);
    c.globalSet(this.libFreeHeadG);
    c.return_();
    c.end();
    c.br(2);
    c.end();
    c.localGet(B);
    c.i32Const(8);
    c.i32Add();
    c.localGet(SZ);
    c.i32Add();
    c.localSet(B);
    c.br(0);
    c.end();
    c.end();
    this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
      this.pushStrLitInto(c, "tsinter: mem.free(");
      stage();
      c.localGet(P);
      c.f64ConvertI32U();
      c.call(this.f64ToStrHelper());
      stage();
      this.pushStrLitInto(c, ") is not a live block: an interior pointer, a pointer mem.alloc did not return, or a double free");
      stage();
    });
    c.unreachable();
    this.mb.setBody(idx, [I32, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libGrow: (typeof libHeapPart)["libGrow"];
    libCorrupt: (typeof libHeapPart)["libCorrupt"];
    libAlloc: (typeof libHeapPart)["libAlloc"];
    libFree: (typeof libHeapPart)["libFree"];
  }
}
