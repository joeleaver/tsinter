/* BytesBuilder part: Buffer write(string), Buffer.byteLength(string),
 * Buffer.isEncoding, and toString over a byte range.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesWriteStringPart = {
  /** Walks K backward over UTF-8 CONTINUATION bytes (top two bits `10`)
   * in ENCD[0..K), stopping at the lead byte of the last (possibly
   * partial) sequence; if that sequence doesn't fully fit before K,
   * backs K off to drop it entirely — scr_bytes_write_str's own
   * boundary rule, ported directly (measured against Node: an astral
   * character that doesn't fit is dropped whole, not split). Leaves the
   * adjusted K in the same local. */
  emitUtf8WriteBackoff(c: Code, ENCBUF: number, K: number, LEAD: number, NEED: number): void {
    c.localGet(K);
    c.localSet(LEAD);
    c.block();
    c.loop();
    c.localGet(LEAD);
    c.i32Eqz();
    c.brIf(1);
    c.localGet(ENCBUF);
    c.localGet(LEAD);
    c.arrayGetU(this.bufType());
    c.i32Const(0xc0);
    c.i32And();
    c.i32Const(0x80);
    c.i32Ne();
    c.brIf(1);
    c.localGet(LEAD);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(LEAD);
    c.br(0);
    c.end();
    c.end();
    c.localGet(LEAD);
    c.localGet(K);
    c.i32LtS();
    c.ifVoid();
    {
      c.localGet(ENCBUF);
      c.localGet(LEAD);
      c.arrayGetU(this.bufType());
      c.localSet(NEED);
      c.localGet(LEAD);
      c.localGet(NEED);
      c.i32Const(0xf8);
      c.i32And();
      c.i32Const(0xf0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(4);
      c.else_();
      c.localGet(NEED);
      c.i32Const(0xf0);
      c.i32And();
      c.i32Const(0xe0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(3);
      c.else_();
      c.localGet(NEED);
      c.i32Const(0xe0);
      c.i32And();
      c.i32Const(0xc0);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.end();
      c.end();
      c.i32Add();
      c.localGet(K);
      c.i32GtS();
      c.ifVoid();
      {
        c.localGet(LEAD);
        c.localSet(K);
      }
      c.end();
    }
    c.end();
  },

  /** %w.bytes.writeStr:<enc> — (b, str s, f64 offset, i32 hasLen, f64
   * length) → f64 (bytes written); scr_bytes_write_str. THROWS via
   * validateOffHelper for offset/length out of [0, b.len]. `hasLen` is a
   * compile-time-known flag (the lowering always backfills `offset`, but
   * `length` is only present when the source actually wrote it) — when
   * false, the budget is simply the remaining space after offset, no
   * length validation at all (measured: `buf.write(s, offset)` never
   * throws ERR_OUT_OF_RANGE for "length"). The boundary truncation is
   * ENCODING-SPECIFIC at COMPILE TIME: utf16le backs K off to an even
   * count; utf8 uses emitUtf8WriteBackoff; every other encoding
   * (hex/base64/base64url/latin1/ascii) never needs adjustment (measured
   * — Node truncates those at any byte boundary). Push order into
   * validateOffHelper: (name, value, max) as always. */
  writeStrHelper(enc: string): number {
    return this.cached(`writeStr:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.strRefN(), F64, I32, F64], [F64]),
        `%w.bytes.writeStr:${enc}`,
      );
      const c = new Code();
      const B = 0, S = 1, OFFSET = 2, HASLEN = 3, LENGTH = 4;
      const LENI = 5, BUDGET = 6, ENCD = 7, ENCBUF = 8, ENCLEN = 9, K = 10, LEAD = 11, NEED = 12, BUFL = 13;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.deps.lit(c, "offset");
      c.localGet(OFFSET);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.call(this.validateOffHelper());
      c.i32Eqz();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(HASLEN);
      c.ifVoid();
      {
        this.deps.lit(c, "length");
        c.localGet(LENGTH);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // budget = min(hasLen ? length : remaining, remaining), remaining = len - offset
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(OFFSET);
      c.f64Sub();
      c.localSet(BUDGET); // BUDGET = remaining (f64, reused as scratch before truncation)
      c.localGet(HASLEN);
      c.ifVoid();
      {
        // budget = min(length, remaining) — BUDGET already holds
        // "remaining"; only overwrite it when length is the smaller one.
        c.localGet(LENGTH);
        c.localGet(BUDGET);
        c.f64Lt();
        c.ifVoid();
        {
          c.localGet(LENGTH);
          c.localSet(BUDGET);
        }
        c.end();
      }
      c.end();
      c.localGet(S);
      c.call(this.fromStrHelper(enc));
      c.localSet(ENCD);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(ENCLEN);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(ENCBUF);
      // k = min(enclen, budget-as-i32)
      c.localGet(ENCLEN);
      c.f64ConvertI32S();
      c.localGet(BUDGET);
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(BUDGET);
      c.i32TruncF64S();
      c.else_();
      c.localGet(ENCLEN);
      c.end();
      c.localSet(K);
      c.localGet(K);
      c.localGet(ENCLEN);
      c.i32LtS();
      c.ifVoid();
      {
        if (enc === "utf16le") {
          c.localGet(K);
          c.localGet(K);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(K);
        } else if (enc === "utf8") {
          this.emitUtf8WriteBackoff(c, ENCBUF, K, LEAD, NEED);
        }
        // hex/base64/base64url/latin1/ascii: no boundary adjustment.
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(BUFL);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localGet(ENCBUF);
      c.localGet(ENCD);
      c.structGet(this.bytesType(), OFF);
      c.localGet(K);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(K);
      c.f64ConvertI32S();
      this.mb.setBody(
        idx,
        [I32, F64, this.bytesRef(), this.bufRefNN(), I32, I32, I32, I32, this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.bytes.byteLenStr:<enc> — (str s) → f64; Buffer.byteLength(s, enc)
   * with enc ALWAYS a compile-time strLit (bufEncoding's own fence at the
   * lowering) — dispatched here at build time, matching toStrHelper's
   * discipline. Formulas measured directly against Node across empty,
   * ASCII, BMP, and astral inputs: utf8 is the TRUE encoded byte count
   * (computed by literally calling fromStrHelper and reading its length —
   * cheaper to reuse the already-correct encoder than re-derive its
   * byte-counting logic separately); latin1/ascii is the UTF-16 unit
   * count (`s.length`); utf16le doubles it; hex halves it (floor).
   *
   * base64/base64url is NOT the naive `(len*3)>>>2` over the raw string
   * length — the corpus caught this (1661-buffer-encodings-full.ts's
   * differential run, not my own unit tests, which never happened to
   * exercise a PADDED base64 string): Node strips up to TWO trailing '='
   * characters first, checking one position at a time — `bytes = len; if
   * (bytes>0 && s[bytes-1]==='=') bytes--; if (bytes>1 && s[bytes-1]===
   * '=') bytes--;` — THEN applies `(bytes*3)>>>2`. Measured across 11
   * cases including multiple/malformed padding runs (`"QQ==="` -> 2,
   * `"===="` -> 1, `"="` -> 0) to pin the exact two-step, position-by-
   * position shape (not "strip every trailing '=' in a loop", which
   * would give the wrong answer for `"QQ==="`).
   *
   * This formula is Node's own ESTIMATE, not the true decode length, and
   * is DELIBERATELY not the same computation `toStrHelper`'s base64
   * decode does — the two disagree on inputs the decoder skips
   * characters from (whitespace, stray junk) that the length-based
   * formula has no way to see. Measured directly (an independent fuzz
   * over base64-alphabet strings with injected whitespace, ~140/205
   * cases disagreeing with `Buffer.from(s,"base64").length`; the gate's
   * reviewer separately fuzzed ~200 plain strings and got 60/200 —
   * different methodologies, same conclusion). Do NOT "fix" this arm to
   * match the decoder's actual output length — that would BE the
   * divergence from Node, which computes exactly this estimate and nothing
   * else for `Buffer.byteLength(str, "base64"/"base64url")`. */
  byteLenStrHelper(enc: string): number {
    return this.cached(`byteLenStr:${enc}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [F64]), `%w.bytes.byteLenStr:${enc}`);
      const c = new Code();
      const S = 0;
      const N = 1;
      if (enc === "utf8") {
        c.localGet(S);
        c.call(this.fromStrHelper(enc));
        c.structGet(this.bytesType(), BLEN);
        c.f64ConvertI32S();
      } else if (enc === "latin1" || enc === "ascii") {
        c.localGet(S);
        c.arrayLen();
        c.f64ConvertI32S();
      } else if (enc === "utf16le") {
        c.localGet(S);
        c.arrayLen();
        c.i32Const(2);
        c.i32Mul();
        c.f64ConvertI32S();
      } else if (enc === "hex") {
        c.localGet(S);
        c.arrayLen();
        c.i32Const(1);
        c.i32ShrU();
        c.f64ConvertI32S();
      } else {
        // base64 / base64url — strip up to two trailing '=' (0x3D), one
        // position at a time, before the (bytes*3)>>>2 formula. Each
        // check is a NESTED ifVoid, not `cond1 && cond2` via i32And —
        // i32.and has no short-circuit (a standing house lesson), and
        // `arrayGetU(S, N-1)` at N=0 would be an out-of-bounds trap if
        // evaluated unconditionally.
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        {
          c.localGet(S);
          c.localGet(N);
          c.i32Const(1);
          c.i32Sub();
          c.arrayGetU(this.deps.strType());
          c.i32Const(0x3d);
          c.i32Eq();
          c.ifVoid();
          {
            c.localGet(N);
            c.i32Const(1);
            c.i32Sub();
            c.localSet(N);
          }
          c.end();
        }
        c.end();
        c.localGet(N);
        c.i32Const(1);
        c.i32GtS();
        c.ifVoid();
        {
          c.localGet(S);
          c.localGet(N);
          c.i32Const(1);
          c.i32Sub();
          c.arrayGetU(this.deps.strType());
          c.i32Const(0x3d);
          c.i32Eq();
          c.ifVoid();
          {
            c.localGet(N);
            c.i32Const(1);
            c.i32Sub();
            c.localSet(N);
          }
          c.end();
        }
        c.end();
        c.localGet(N);
        c.i32Const(3);
        c.i32Mul();
        c.i32Const(2);
        c.i32ShrU();
        c.f64ConvertI32S();
      }
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** Pushes an i32 bool: does the string in local S case-insensitively
   * equal the (already-lowercase) literal `lit`? Fully UNROLLED per
   * character — `lit` is compile-time-known and short (<=10 chars for
   * every candidate below), so there is no runtime loop, just a length
   * check and a fixed chain of char comparisons ANDed together. Each
   * runtime char is ASCII-case-folded inline (`if (65<=ch<=90) ch+=32`)
   * since the wasm tier has no `toLowerCase` yet (`strIntrinsic:
   * toUpperCase` is the corpus's single largest work-queue item) — this
   * is the ONE place in the bytes surface that needs case-insensitivity
   * at all, so a general lowercasing helper isn't worth building for it. */
  emitCiEqLit(c: Code, S: number, lit: string, CH: number): void {
    c.localGet(S);
    c.arrayLen();
    c.i32Const(lit.length);
    c.i32Eq();
    c.ifResult(I32);
    {
      c.i32Const(1);
      for (let i = 0; i < lit.length; i++) {
        c.localGet(S);
        c.i32Const(i);
        c.arrayGetU(this.deps.strType());
        c.localSet(CH);
        c.localGet(CH);
        c.i32Const(65);
        c.i32GeS();
        c.localGet(CH);
        c.i32Const(90);
        c.i32LeS();
        c.i32And();
        c.ifResult(I32);
        c.localGet(CH);
        c.i32Const(32);
        c.i32Add();
        c.else_();
        c.localGet(CH);
        c.end();
        c.i32Const(lit.charCodeAt(i));
        c.i32Eq();
        c.i32And();
      }
    }
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** %w.bytes.isEncoding — (str name) → i32 bool; Buffer.isEncoding(name)
   * — the ONE encoding check that reads a genuine RUNTIME string (every
   * other encoding argument in this file is a compile-time strLit).
   * Candidate list and case-insensitivity measured directly against Node
   * 24.18 (`Buffer.isEncoding` over ~28 probes spanning every alias, both
   * cases, and near-miss strings like "ucs-16le"/"utf32le"): utf8/utf-8,
   * hex, base64, base64url, latin1, binary, ascii, utf16le/utf-16le,
   * ucs2/ucs-2 — 12 accepted spellings, everything else false. Never
   * throws. */
  isEncodingHelper(): number {
    return this.cached("isEncoding", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [I32]), "%w.bytes.isEncoding");
      const c = new Code();
      const S = 0;
      const CH = 1;
      const candidates = [
        "utf8",
        "utf-8",
        "hex",
        "base64",
        "base64url",
        "latin1",
        "binary",
        "ascii",
        "utf16le",
        "utf-16le",
        "ucs2",
        "ucs-2",
      ];
      c.i32Const(0);
      for (const lit of candidates) {
        this.emitCiEqLit(c, S, lit, CH);
        c.i32Or();
      }
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.toStrRange:<enc> — (b, f64 rawStart, f64 rawEnd) → str;
   * `toString(enc, start, end)`'s clamp rule, measured directly against
   * Node and confirmed to be its OWN rule, not slice/subarray's: NaN
   * clamps to 0 (not "start of string" via some other default), and a
   * NEGATIVE value clamps STRAIGHT to 0 — there is no "relative to the
   * end" adjustment the way a negative slice index gets (`buf.toString
   * ("utf8", -2)` returns the WHOLE string, not the last 2 chars).
   * `start > end` (after clamping) — or an omitted end past the buffer,
   * clamped down to `b.len` — answers "" (empty), never throws. Reuses
   * toStrHelper for the actual decode by building a temporary VIEW over
   * exactly [start, end) — the SAME storage array, a fresh $bytes struct
   * — rather than duplicating any decode logic. The emitter pushes
   * `f64Const(0)` for an omitted start and `f64Const(Infinity)` for an
   * omitted end (Infinity is not NaN, so it takes the "truncate" branch
   * unchanged, then clamps down to `b.len` — no separate "omitted"
   * sentinel needed). */
  toStrRangeHelper(enc: string): number {
    return this.cached(`toStrRange:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.strRefN()]),
        `%w.bytes.toStrRange:${enc}`,
      );
      const c = new Code();
      const B = 0, RAWSTART = 1, RAWEND = 2;
      const LENI = 3, START = 4, END = 5, VIEW = 6;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      // start = isNaN(rawStart) ? 0 : trunc(rawStart); clamp to [0, len]
      c.localGet(RAWSTART);
      c.localGet(RAWSTART);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(RAWSTART);
      c.f64Trunc();
      c.end();
      c.f64Const(0);
      c.f64Max();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Min();
      c.i32TruncF64S();
      c.localSet(START);
      // end = isNaN(rawEnd) ? 0 : trunc(rawEnd); clamp to [0, len]
      c.localGet(RAWEND);
      c.localGet(RAWEND);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(RAWEND);
      c.f64Trunc();
      c.end();
      c.f64Const(0);
      c.f64Max();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Min();
      c.i32TruncF64S();
      c.localSet(END);
      // view length = max(0, end - start); a view, not a copy — the SAME
      // storage array, matching subarrayHelper's own aliasing (S002).
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(START);
      c.i32Add();
      c.localGet(END);
      c.localGet(START);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.end();
      c.structNew(this.bytesType());
      c.localSet(VIEW);
      c.localGet(VIEW);
      c.call(this.toStrHelper(enc));
      this.mb.setBody(idx, [I32, I32, I32, this.bytesRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    emitUtf8WriteBackoff: (typeof bytesWriteStringPart)["emitUtf8WriteBackoff"];
    writeStrHelper: (typeof bytesWriteStringPart)["writeStrHelper"];
    byteLenStrHelper: (typeof bytesWriteStringPart)["byteLenStrHelper"];
    emitCiEqLit: (typeof bytesWriteStringPart)["emitCiEqLit"];
    isEncodingHelper: (typeof bytesWriteStringPart)["isEncodingHelper"];
    toStrRangeHelper: (typeof bytesWriteStringPart)["toStrRangeHelper"];
  }
}
