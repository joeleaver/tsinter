/* BytesBuilder part: the encoding surface's shared pieces. String
 * references, hex and base64 digit values, the scratch-then-shrink
 * results, and TextDecoder's decode.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import type { IrBytesKind } from "../../../ir/nodes.js";
import { I32, type ValType } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesEncodingPart = {
  /* ── encodings (u8 only — the compiler routes only u8 receivers here);
   * stage B. Every encoding name arrives as a compile-time strLit (the
   * lowering never passes a runtime-computed encoding — nodes.ts's
   * bufEncoding fence), so the EMITTER picks the concrete helper by
   * reading the literal at build time; there is no runtime encoding
   * dispatch anywhere in this section, unlike the C runtime's
   * scr_enc_is string-compare ladder. ──────────────────────────────── */

  strRefN(): ValType {
    return this.deps.strRef();
  },

  strBufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.deps.strType() };
  },

  /** Pushes the hex digit CHARACTER for the i32 0-15 value in local D
   * (lowercase, matching Node's toString("hex")). */
  emitHexDigit(c: Code, D: number): void {
    c.localGet(D);
    c.i32Const(10);
    c.i32LtU();
    c.ifResult(I32);
    c.localGet(D);
    c.i32Const(0x30);
    c.i32Add();
    c.else_();
    c.localGet(D);
    c.i32Const(0x61 - 10);
    c.i32Add();
    c.end();
  },

  /** Pushes the 4-bit value of the hex digit UNIT in local U, or -1 for
   * anything else (Node-lenient decode's per-char gate). */
  emitHexVal(c: Code, U: number): void {
    c.localGet(U);
    c.i32Const(0x30);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x39);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x30);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x61);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x66);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x61 - 10);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x41);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x46);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x41 - 10);
    c.i32Sub();
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
  },

  /** Pushes the 6-bit value of the base64(url) alphabet CHAR in local U
   * (standard '+/' AND url '-_' both accepted, matching Node-lenient
   * decode under either spelling), or -1. */
  emitB64Val(c: Code, U: number): void {
    c.localGet(U);
    c.i32Const(0x41);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x5a);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x41);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x61);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x7a);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x61 - 26);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x30);
    c.i32GeU();
    c.localGet(U);
    c.i32Const(0x39);
    c.i32LeU();
    c.i32And();
    c.ifResult(I32);
    c.localGet(U);
    c.i32Const(0x30 - 52);
    c.i32Sub();
    c.else_();
    c.localGet(U);
    c.i32Const(0x2b); // '+'
    c.i32Eq();
    c.localGet(U);
    c.i32Const(0x2d); // '-'
    c.i32Eq();
    c.i32Or();
    c.ifResult(I32);
    c.i32Const(62);
    c.else_();
    c.localGet(U);
    c.i32Const(0x2f); // '/'
    c.i32Eq();
    c.localGet(U);
    c.i32Const(0x5f); // '_'
    c.i32Eq();
    c.i32Or();
    c.ifResult(I32);
    c.i32Const(63);
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
  },

  /** Pushes a fresh bytesRef of exactly LEN bytes, copied from
   * SCRATCH[0..LEN) — the "allocate worst-case, decode into it, copy the
   * actual-length prefix" pattern every variable-output decode below
   * uses (the C reference's own scr_bytes_decode_utf8/scr_bytes_from_str
   * shape, ported: malloc worst-case, scr_str_new/return only `o`). TMP
   * is a bufRefNN scratch local. */
  emitBytesFromScratch(c: Code, kind: IrBytesKind, SCRATCH: number, LEN: number, TMP: number): void {
    c.localGet(LEN);
    c.arrayNewDefault(this.bufType());
    c.localSet(TMP);
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(SCRATCH);
    c.i32Const(0);
    c.localGet(LEN);
    c.arrayCopy(this.bufType(), this.bufType());
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(LEN);
    this.alloc(c, kind);
  },

  /** The string twin of emitBytesFromScratch — a fresh strRef of exactly
   * LEN units, copied from SCRATCH[0..LEN). TMP is a strBufRefNN scratch
   * local (a non-null ref to the string array type). */
  emitStrFromScratch(c: Code, SCRATCH: number, LEN: number, TMP: number): void {
    c.localGet(LEN);
    c.arrayNewDefault(this.deps.strType());
    c.localSet(TMP);
    c.localGet(TMP);
    c.i32Const(0);
    c.localGet(SCRATCH);
    c.i32Const(0);
    c.localGet(LEN);
    c.arrayCopy(this.deps.strType(), this.deps.strType());
    c.localGet(TMP);
  },

  /** %w.bytes.textDecode — (bytes<u8>) → str; WHATWG `new TextDecoder()
   * .decode(bytes)` (utf-8, default options): toStr:utf8's maximal-subpart
   * decode with ONE difference — a leading UTF-8 BOM (EF BB BF) is
   * stripped first (ignoreBOM defaults to false; Buffer.toString keeps it
   * as U+FEFF). scr_text_decode's port. Never throws. */
  textDecodeHelper(): number {
    return this.cached("textDecode", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.strRefN()]), "%w.bytes.textDecode");
      const c = new Code();
      const V = 0;
      const byteAt = (k: number): void => {
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.i32Const(k);
        c.i32Add();
        c.arrayGetU(this.bufType());
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.i32Const(3);
      c.i32GeS();
      c.ifResult(I32);
      byteAt(0);
      c.i32Const(0xef);
      c.i32Eq();
      byteAt(1);
      c.i32Const(0xbb);
      c.i32Eq();
      c.i32And();
      byteAt(2);
      c.i32Const(0xbf);
      c.i32Eq();
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(V);
      c.f64Const(3);
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.f64ConvertI32S();
      c.call(this.subarrayHelper("u8"));
      c.localSet(V);
      c.end();
      c.localGet(V);
      c.call(this.toStrHelper("utf8"));
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    strRefN: (typeof bytesEncodingPart)["strRefN"];
    strBufRefNN: (typeof bytesEncodingPart)["strBufRefNN"];
    emitHexDigit: (typeof bytesEncodingPart)["emitHexDigit"];
    emitHexVal: (typeof bytesEncodingPart)["emitHexVal"];
    emitB64Val: (typeof bytesEncodingPart)["emitB64Val"];
    emitBytesFromScratch: (typeof bytesEncodingPart)["emitBytesFromScratch"];
    emitStrFromScratch: (typeof bytesEncodingPart)["emitStrFromScratch"];
    textDecodeHelper: (typeof bytesEncodingPart)["textDecodeHelper"];
  }
}
