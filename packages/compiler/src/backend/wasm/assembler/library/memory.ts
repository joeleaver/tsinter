/* Assembler part: library mode, linear memory (tsinter:memory, design
 * §3.2). The scratch arena and its reset, range checks and the memory
 * fence, copying between typed arrays, strings and memory, and the call
 * that dispatches the tsinter:memory surface.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrBytesKind } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { F64, I32, I64 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { LIB_CODE_FENCE } from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libMemoryPart = {
  /** cursor = the scratch arena's base: the arena's contents are dead. */
  libResetScratch(c: Code): void {
    c.globalGet(this.libStageBaseG);
    c.globalSet(this.cursorGlobal);
  },

  /** `%lib.memFence(what, p)` — a linear-memory access outside memory
   * (tsinter:memory, a host-supplied pointer): a fence (S143). */
  libMemFence(): number {
    if (this.libMemFenceFunc !== null) return this.libMemFenceFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, F64], []), "%lib.memFence");
    this.libMemFenceFunc = idx;
    const c = new Code();
    this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
      this.pushStrLitInto(c, "tsinter: ");
      stage();
      c.localGet(0);
      stage();
      this.pushStrLitInto(c, " is outside the module's memory: ");
      stage();
      c.localGet(1);
      c.call(this.f64ToStrHelper());
      stage();
    });
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.checkRange(p, n, what) → p`: [p, p+n) inside memory, p an
   * integral number ≥ 0; else the memory fence. */
  libCheckRange(): number {
    if (this.libCheckRangeFunc !== null) return this.libCheckRangeFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([F64, F64, this.strRef], [I32]), "%lib.checkRange");
    this.libCheckRangeFunc = idx;
    const c = new Code();
    c.localGet(0);
    c.localGet(0);
    c.f64Trunc();
    c.f64Eq();
    c.localGet(0);
    c.f64Const(0);
    c.f64Ge();
    c.i32And();
    c.localGet(1);
    c.f64Const(0);
    c.f64Ge();
    c.i32And();
    c.localGet(0);
    c.localGet(1);
    c.f64Add();
    c.memorySize();
    c.f64ConvertI32U();
    c.f64Const(65536);
    c.f64Mul();
    c.f64Le();
    c.i32And();
    c.ifVoid();
    c.localGet(0);
    c.i32TruncF64U();
    c.return_();
    c.end();
    c.localGet(2);
    c.localGet(0);
    c.call(this.libMemFence());
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.memToBytes(ptr, len, esize) → bytes`: a fresh typed array holding
   * a copy of `len` elements at ptr (host-written inbound data). The byte
   * length `len × esize` is computed in i64: both are host-supplied u32s,
   * and an i32 product wraps (a list<f64> of 2^29 elements is 2^32 bytes,
   * i32 0), which would pass the memory check with the wrong length. `kind`: what the
   * program gets for the copy. */
  libMemToBytes(kind: IrBytesKind): number {
    const suffix = this.bytesB.marks.suffix(kind);
    const hit = this.libMemToBytesFns.get(suffix);
    if (hit !== undefined) return hit;
    const buf = this.bytesB.bufType();
    const idx = this.mb.declareFunc(this.mb.funcType([I32, I32, I32], [this.bytesB.bytesRef()]), `%lib.memToBytes${suffix}`);
    this.libMemToBytesFns.set(suffix, idx);
    const c = new Code();
    const P = 0, LEN = 1, ES = 2, N = 3, I = 4, B = 5, N64 = 6;
    c.localGet(LEN);
    c.i64ExtendI32U();
    c.localGet(ES);
    c.i64ExtendI32U();
    c.i64Mul();
    c.localSet(N64);
    // inside memory (unsigned: a pointer near 2^32 wraps negative)
    c.localGet(P);
    c.i64ExtendI32U();
    c.localGet(N64);
    c.i64Add();
    c.memorySize();
    c.i64ExtendI32U();
    c.i64Const(16n);
    c.i64Shl();
    c.i64GtU();
    c.ifVoid();
    this.pushStrLitInto(c, "an inbound buffer");
    c.localGet(P);
    c.f64ConvertI32U();
    c.call(this.libMemFence());
    c.end();
    // Inside memory but 2 GiB or more: past the wasm tier's bytes
    // allocation cap (SEMANTICS.md S034, typed/element.ts's
    // emitByteSizeGuard) — the same uncatchable trap.
    c.localGet(N64);
    c.i64Const(2147483648n);
    c.i64GeU();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(N64);
    c.i32WrapI64();
    c.localSet(N);
    c.localGet(N);
    c.arrayNewDefault(buf);
    c.localSet(B);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(B);
    c.localGet(I);
    c.localGet(P);
    c.localGet(I);
    c.i32Add();
    c.i32Load8U();
    c.arraySet(buf);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(B);
    c.refAsNonNull();
    c.i32Const(0);
    c.localGet(LEN);
    this.bytesB.alloc(c, kind);
    this.mb.setBody(idx, [I32, I32, { kind: "ref", nullable: true, typeIndex: buf }, I64], c.bytes());
    return idx;
  },

  /** `%lib.stageStr(str) → (ptr, len)`: the string's UTF-8 at the cursor. */
  libStageStr(): number {
    if (this.libStageStrFunc !== null) return this.libStageStrFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [I32, I32]), "%lib.stageStr");
    this.libStageStrFunc = idx;
    const c = new Code();
    const out = this.ensureHelpers();
    c.globalGet(this.cursorGlobal);
    c.localSet(1);
    c.localGet(0);
    c.call(out.stage);
    c.localGet(1);
    c.globalGet(this.cursorGlobal);
    c.localGet(1);
    c.i32Sub();
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** `%lib.stageList(bytes) → (ptr, len)`: a typed array's elements at the
   * cursor, aligned to the element size; len in elements. */
  libStageList(esize: number): number {
    const hit = this.libStageListFns.get(esize);
    if (hit !== undefined) return hit;
    const bt = this.bytesB.bytesType();
    const buf = this.bytesB.bufType();
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], [I32, I32]), `%lib.stageList${esize}`);
    this.libStageListFns.set(esize, idx);
    const c = new Code();
    const B = 0, N = 1, I = 2, P = 3, OFF = 4;
    // align the cursor
    c.globalGet(this.cursorGlobal);
    c.i32Const(esize - 1);
    c.i32Add();
    c.i32Const(-esize);
    c.i32And();
    c.globalSet(this.cursorGlobal);
    c.localGet(B);
    c.structGet(bt, 2);
    c.i32Const(esize);
    c.i32Mul();
    c.localSet(N);
    this.emitEnsureCapacity(c, () => c.localGet(N));
    c.globalGet(this.cursorGlobal);
    c.localSet(P);
    c.localGet(B);
    c.structGet(bt, 1);
    c.localSet(OFF);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(P);
    c.localGet(I);
    c.i32Add();
    c.localGet(B);
    c.structGet(bt, 0);
    c.localGet(OFF);
    c.localGet(I);
    c.i32Add();
    c.arrayGetU(buf);
    c.i32Store8();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(P);
    c.localGet(N);
    c.i32Add();
    c.globalSet(this.cursorGlobal);
    c.localGet(P);
    c.localGet(B);
    c.structGet(bt, 2);
    this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    return idx;
  },

  /** tsinter:memory (design §3.2): reads, writes, scratch, the heap, UTF-8
   * and typed-array copies over the module's linear memory, little-endian
   * and bounds-checked. */
  walkMemCall(e: Extract<WExpr, { kind: "hostCall" }>): void {
    const code = this.fn.code;
    const name = e.name;
    const what = `mem.${name}`;
    const range = (size: number | null): void => {
      // stack: p (f64) [, n (f64) when size is null]
      if (size !== null) code.f64Const(size);
      this.pushStrLitInto(code, what);
      code.call(this.libCheckRange());
    };
    const sizes: Record<string, number> = { u8: 1, i32: 4, u32: 4, f32: 4, f64: 8 };
    if (name in sizes) {
      this.walkValue(e.args[0]!);
      range(sizes[name]!);
      switch (name) {
        case "u8":
          code.i32Load8U();
          code.f64ConvertI32U();
          break;
        case "i32":
          code.load32At(0);
          code.f64ConvertI32S();
          break;
        case "u32":
          code.load32At(0);
          code.f64ConvertI32U();
          break;
        case "f32":
          code.load32At(0);
          code.f32ReinterpretI32();
          code.f64PromoteF32();
          break;
        default:
          code.f64Load();
      }
      return;
    }
    const setters: Record<string, string> = { setU8: "u8", setI32: "s32", setU32: "u32", setF32: "f32", setF64: "f64" };
    if (name in setters) {
      const cls = setters[name]!;
      this.walkValue(e.args[0]!);
      range(cls === "u8" ? 1 : cls === "f64" ? 8 : 4);
      this.walkValue(e.args[1]!);
      switch (cls) {
        case "u8": {
          code.f64Const(0);
          code.f64Const(255);
          this.pushStrLitInto(code, `the value of ${what}`);
          this.pushStrLitInto(code, "u8");
          code.call(this.libToI32());
          code.i32Store8();
          break;
        }
        case "s32":
        case "u32":
          this.libOutbound(code, cls, `the value of ${what}`, e.loc);
          code.store32At(0);
          break;
        case "f32":
          code.canonNaN();
          code.f32DemoteF64();
          code.i32ReinterpretF32();
          code.store32At(0);
          break;
        default: {
          code.canonNaN();
          const v = this.acquireScratch(F64);
          code.localSet(v);
          const p = this.acquireScratch(I32);
          code.localSet(p);
          code.localGet(p);
          code.localGet(v);
          code.i64ReinterpretF64();
          code.store64At(0);
          this.releaseScratch(I32, p);
          this.releaseScratch(F64, v);
        }
      }
      return;
    }
    switch (name) {
      case "scratch": {
        // n bytes at the cursor, 8-aligned; valid until this export call
        // returns
        this.walkValue(e.args[0]!);
        code.f64Const(0);
        code.f64Const(2147483647);
        this.pushStrLitInto(code, `the size of ${what}`);
        this.pushStrLitInto(code, "u32");
        code.call(this.libToI32());
        code.call(this.libScratch());
        code.f64ConvertI32U();
        return;
      }
      case "alloc":
        this.walkValue(e.args[0]!);
        code.f64Const(0);
        code.f64Const(2147483647);
        this.pushStrLitInto(code, `the size of ${what}`);
        this.pushStrLitInto(code, "u32");
        code.call(this.libToI32());
        code.call(this.libAlloc());
        code.f64ConvertI32U();
        return;
      case "free":
        this.walkValue(e.args[0]!);
        code.f64Const(0);
        code.f64Const(4294967295);
        this.pushStrLitInto(code, `the pointer of ${what}`);
        this.pushStrLitInto(code, "u32");
        code.call(this.libToI32());
        code.call(this.libFree());
        return;
      case "utf8":
      case "copyU8":
      case "copyI32":
      case "copyU32":
      case "copyF32":
      case "copyF64": {
        const es = name === "utf8" || name === "copyU8" ? 1 : name === "copyF64" ? 8 : 4;
        const p = this.acquireScratch(F64);
        const n = this.acquireScratch(F64);
        this.walkValue(e.args[0]!);
        code.localSet(p);
        this.walkValue(e.args[1]!);
        code.localSet(n);
        // the count must be a u32; the range is checked in bytes
        code.localGet(n);
        code.f64Const(0);
        code.f64Const(2147483647);
        this.pushStrLitInto(code, `the length of ${what}`);
        this.pushStrLitInto(code, "u32");
        code.call(this.libToI32());
        code.drop();
        code.localGet(p);
        code.localGet(n);
        code.f64Const(es);
        code.f64Mul();
        this.pushStrLitInto(code, what);
        code.call(this.libCheckRange());
        code.localGet(n);
        code.i32TruncF64U();
        code.i32Const(es);
        code.call(this.libMemToBytes(name === "utf8" ? "internal" : "Uint8Array"));
        if (name === "utf8") code.call(this.bytesB.toStrHelper("utf8"));
        this.releaseScratch(F64, n);
        this.releaseScratch(F64, p);
        return;
      }
      default:
        throw new Error(`emitter bug: tsinter:memory has no ${name}`);
    }
  },

  /** `%lib.bytesToMem(bytes, dst)`: a typed array's storage bytes at dst. */
  libBytesToMem(): number {
    if (this.libBytesToMemFunc !== null) return this.libBytesToMemFunc;
    const bt = this.bytesB.bytesType();
    const buf = this.bytesB.bufType();
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef(), I32, I32], []), "%lib.bytesToMem");
    this.libBytesToMemFunc = idx;
    const c = new Code();
    const B = 0, D = 1, ES = 2, N = 3, I = 4, OFF = 5;
    // the elements' bytes only (a view may sit inside a longer buffer)
    c.localGet(B);
    c.structGet(bt, 2);
    c.localGet(ES);
    c.i32Mul();
    c.localSet(N);
    c.localGet(B);
    c.structGet(bt, 1);
    c.localSet(OFF);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(D);
    c.localGet(I);
    c.i32Add();
    c.localGet(B);
    c.structGet(bt, 0);
    c.localGet(OFF);
    c.localGet(I);
    c.i32Add();
    c.arrayGetU(buf);
    c.i32Store8();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    return idx;
  },

  /** `%lib.scratch(n) → p`: n bytes of the scratch arena, 8-aligned. */
  libScratch(): number {
    if (this.libScratchFunc !== null) return this.libScratchFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%lib.scratch");
    this.libScratchFunc = idx;
    const c = new Code();
    c.globalGet(this.cursorGlobal);
    c.i32Const(7);
    c.i32Add();
    c.i32Const(-8);
    c.i32And();
    c.globalSet(this.cursorGlobal);
    this.emitEnsureCapacity(c, () => c.localGet(0));
    // handed out zeroed (S147)
    c.globalGet(this.cursorGlobal);
    c.i32Const(0);
    c.localGet(0);
    c.memoryFill();
    c.globalGet(this.cursorGlobal);
    c.globalGet(this.cursorGlobal);
    c.localGet(0);
    c.i32Add();
    c.globalSet(this.cursorGlobal);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libResetScratch: (typeof libMemoryPart)["libResetScratch"];
    libMemFence: (typeof libMemoryPart)["libMemFence"];
    libCheckRange: (typeof libMemoryPart)["libCheckRange"];
    libMemToBytes: (typeof libMemoryPart)["libMemToBytes"];
    libStageStr: (typeof libMemoryPart)["libStageStr"];
    libStageList: (typeof libMemoryPart)["libStageList"];
    walkMemCall: (typeof libMemoryPart)["walkMemCall"];
    libBytesToMem: (typeof libMemoryPart)["libBytesToMem"];
    libScratch: (typeof libMemoryPart)["libScratch"];
  }
}
