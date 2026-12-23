/* FsBuilder part: Node's NUL-byte path guard and the two-slot staging
 * primitive: writing a string into the staging region, and reading
 * strings, raw bytes and op 4's length-prefixed path back out of it.
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsStagingPart = {
  /** Node's path validation, before any syscall: a path holding U+0000
   * throws TypeError ERR_INVALID_ARG_VALUE "The argument '<arg>' must be a
   * string, Uint8Array, or URL without null bytes. Received <inspected>"
   * (written into the pending cell; the helper answers `dummy` and the
   * caller's pending check unwinds). Never reaching the host matters: a C
   * host's path is a C string, cut at the first NUL — rmSync("d\0x")
   * would remove "d". */
  emitNulGuard(c: Code, local: number, arg: string, dummy: (c: Code) => void): void {
    c.localGet(local);
    this.deps.pushStrLit(c, `The argument '${arg}' must be a string, Uint8Array, or URL without null bytes. Received `);
    c.call(this.deps.checkNul());
    c.i32Eqz();
    c.ifVoid();
    dummy(c);
    c.return_();
    c.end();
  },

  /* ── the two-slot staging primitive ───────────────────────────────────
   * `%w.fs.stageStrUtf16At(str, basePtr) -> len` — process.ts's/emitter's
   * own `stageStrUtf16Helper`, generalized: writes AT an EXPLICIT base
   * pointer parameter instead of unconditionally reading the cursor
   * global, so ONE function serves both slot A and slot B. Does NOT call
   * `ensureCapacity` itself — the CALLER computes the COMBINED size for
   * both slots and calls it ONCE, before either slot is written. Does NOT
   * advance the cursor. */
  stageStrUtf16AtHelper(): number {
    return this.cached("stageStrUtf16At", [this.strRef(), I32], [I32], (idx) => {
      const c = new Code();
      const S = 0;
      const BASE = 1;
      const LEN = 2;
      const I = 3;
      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(BASE);
      c.localGet(I);
      c.i32Const(2);
      c.i32Mul();
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.i32Store8();
      c.localGet(BASE);
      c.localGet(I);
      c.i32Const(2);
      c.i32Mul();
      c.i32Add();
      c.i32Const(1);
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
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
    });
  },

  /** `(n + 1) & -2` — rounds a byte count UP to the nearest even number
   * (a no-op when `n` is already even, which every P4 slot-A byte length
   * always is — codeUnits*2 — but P5's byte-payload slot B will not
   * always be; the general formula is written once, here). */
  emitRoundUp2(c: Code): void {
    c.i32Const(1);
    c.i32Add();
    c.i32Const(-2);
    c.i32And();
  },

  /** Reads a NEW `(array i16)` string of `lenLocal` code units starting
   * at `basePtrLocal`, via `i32Load16U` — process.ts's `readHostStr`
   * tail, generalized to an explicit base pointer. */
  emitReadStrAt(c: Code, basePtrLocal: number, lenLocal: number, resultLocal: number, iLocal: number): void {
    c.localGet(lenLocal);
    c.arrayNewDefault(this.strType());
    c.localSet(resultLocal);
    c.i32Const(0);
    c.localSet(iLocal);
    c.block();
    c.loop();
    c.localGet(iLocal);
    c.localGet(lenLocal);
    c.i32GeS();
    c.brIf(1);
    c.localGet(resultLocal);
    c.localGet(iLocal);
    c.localGet(basePtrLocal);
    c.localGet(iLocal);
    c.i32Const(2);
    c.i32Mul();
    c.i32Add();
    c.i32Load16U();
    c.arraySet(this.strType());
    c.localGet(iLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(iLocal);
    c.br(0);
    c.end();
    c.end();
  },

  /** Reads a NEW bytes(u8) array of `lenLocal` RAW BYTES starting at
   * `basePtrLocal`, via `emitI32Load8U` — `emitReadStrAt`'s own loop
   * idiom, ONE byte at a time instead of ONE UTF-16 code unit (no ×2
   * stride, no wide load). `bytesNewLen`/`bytesSetElem` take F64
   * index/value (typedarrays.ts's own convention), so each iteration
   * converts the loop counter and the loaded byte through `f64ConvertI32
   * S` — the FIRST byte payload in slot B (P4's own R-3 axis). ERRATUM
   * E-P5-4 (des/ERRATA-design-v7-p3.txt): this payload does NOT exercise
   * `emitRoundUp2` — that rounding only ever sees slot A's own byte
   * length (a UTF-16 code-unit count × 2, unconditionally even), never
   * slot B's; it is an identity on every input it receives. */
  emitReadBytesAt(c: Code, basePtrLocal: number, lenLocal: number, resultLocal: number, iLocal: number): void {
    c.localGet(lenLocal);
    c.f64ConvertI32S();
    c.call(this.deps.bytesNewLen("Buffer"));
    c.localSet(resultLocal);
    c.i32Const(0);
    c.localSet(iLocal);
    c.block();
    c.loop();
    c.localGet(iLocal);
    c.localGet(lenLocal);
    c.i32GeS();
    c.brIf(1);
    c.localGet(resultLocal);
    c.localGet(iLocal);
    c.f64ConvertI32S();
    c.localGet(basePtrLocal);
    c.localGet(iLocal);
    c.i32Add();
    c.i32Load8U();
    c.f64ConvertI32S();
    c.call(this.deps.bytesSetElem());
    c.localGet(iLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(iLocal);
    c.br(0);
    c.end();
    c.end();
  },

  /** The INVERSE of `emitReadBytesAt`: writes `srcLocal`'s (a bytes(u8)
   * array) own content, one raw byte at a time, into linear memory
   * starting at `basePtrLocal` — via plain `i32Store8` (already a Code
   * method; no new opcode needed here, only the READ side does). Used by
   * writeFileSyncBytesHelper to stage a BYTES_U8 payload into slot B. */
  emitWriteBytesAt(c: Code, srcLocal: number, basePtrLocal: number, lenLocal: number, iLocal: number): void {
    c.i32Const(0);
    c.localSet(iLocal);
    c.block();
    c.loop();
    c.localGet(iLocal);
    c.localGet(lenLocal);
    c.i32GeS();
    c.brIf(1);
    c.localGet(basePtrLocal);
    c.localGet(iLocal);
    c.i32Add();
    c.localGet(srcLocal);
    c.localGet(iLocal);
    c.f64ConvertI32S();
    c.call(this.deps.bytesGetElem());
    c.i32TruncF64U();
    c.i32Store8();
    c.localGet(iLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(iLocal);
    c.br(0);
    c.end();
    c.end();
  },

  /** op 4 (realpathSync) ONLY: the error path's own LENGTH is not
   * available from `fsCall`'s single i32 return (see realpathSyncHelper's
   * own header comment on why "length in `y`" cannot be literal) — the
   * host's own contract for THIS op, both ends built in this pass, RULED
   * (INC-26 P5 3C-2, brief-p5-delta-3c.txt 0c29d591, over an earlier
   * NUL-terminated draft): the host writes the error path's own u16
   * CODE-UNIT COUNT as a length PREFIX at `basePtrLocal`, then the UTF-16
   * payload starting at `basePtrLocal + 2` — no scan loop, no assumption
   * about content, and slot B's own 2-byte alignment already makes
   * `i32.load16_u` safe for the count (no DataView needed, no 4- or
   * 8-byte field here). Reads the prefix, then delegates to
   * `emitReadStrAt` for the payload at the shifted base. */
  emitReadLengthPrefixedStrAt(c: Code, basePtrLocal: number, resultLocal: number, lenLocal: number, payloadBaseLocal: number, iLocal: number): void {
    c.localGet(basePtrLocal);
    c.i32Load16U();
    c.localSet(lenLocal);
    c.localGet(basePtrLocal);
    c.i32Const(2);
    c.i32Add();
    c.localSet(payloadBaseLocal);
    this.emitReadStrAt(c, payloadBaseLocal, lenLocal, resultLocal, iLocal);
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    emitNulGuard: (typeof fsStagingPart)["emitNulGuard"];
    stageStrUtf16AtHelper: (typeof fsStagingPart)["stageStrUtf16AtHelper"];
    emitRoundUp2: (typeof fsStagingPart)["emitRoundUp2"];
    emitReadStrAt: (typeof fsStagingPart)["emitReadStrAt"];
    emitReadBytesAt: (typeof fsStagingPart)["emitReadBytesAt"];
    emitWriteBytesAt: (typeof fsStagingPart)["emitWriteBytesAt"];
    emitReadLengthPrefixedStrAt: (typeof fsStagingPart)["emitReadLengthPrefixedStrAt"];
  }
}
