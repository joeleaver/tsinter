/* zlib.deflateSync / zlib.inflateSync on the WasmGC tier: a port of the
 * zlib Node v24.18.1 bundles (process.versions.zlib "1.3.1-e00f703":
 * Chromium's zlib fork at revision e00f703, deps/zlib in Node's tree),
 * built the way Node's scalar path computes it, so this tier's deflate
 * bytes are Node's bytes and its inflate fails where Node's fails, with
 * Node's message and code.
 *
 *   - Deflate: deflate.c (deflateInit2_ with Node's defaults — windowBits
 *     15, memLevel 8, Z_DEFAULT_STRATEGY — deflateReset, lm_init,
 *     fill_window, read_buf, slide_hash, longest_match's byte-compare
 *     path, deflate_stored / deflate_fast / deflate_slow under the
 *     configuration table, flush_pending, deflate()'s zlib header and
 *     adler32 trailer) with Chromium's changes: the multiplicative
 *     insert_string hash of contrib/optimizations/insert_string.h
 *     (hash_bits forced to 15), its four-byte fill_window insert rule,
 *     the zeroed WINDOW_PADDING window, and LIT_MEM's split d_buf/l_buf.
 *     trees.c entire (the static tables as tr_static_init computes them,
 *     init_block, pqdownheap, gen_bitlen, gen_codes, build_tree,
 *     scan_tree, send_tree, build_bl_tree, send_all_trees,
 *     compress_block, _tr_stored_block, _tr_flush_block, the 16-bit
 *     bit buffer). detect_data_type is left out: it only sets
 *     strm->data_type, which nothing here reads.
 *   - The driver is Node's processChunkSync: deflate(Z_FINISH) called
 *     with a fresh 16 KiB of avail_out for as long as a call fills it
 *     (deflate_stored sizes its blocks from avail_out, so level 0 needs
 *     the same chunks; levels 1-9 do not depend on them).
 *   - Inflate: inflate.c's state machine for a zlib stream (wrap 5,
 *     wbits 15: no gzip header), inftrees.c's inflate_table, and the
 *     fixed tables built as BUILDFIXED builds them. The stream is
 *     inflated in one call into an output that grows as needed, so the
 *     output is its own window: a distance past everything written is
 *     "invalid distance too far back", as zlib's window check answers.
 *     inflate_fast is not ported — it decodes the same codes with the
 *     same checks and only runs while at least 6 input bytes remain, so
 *     the slow path reaches the same output and the same error at the
 *     same point. Node's classification follows: Z_STREAM_END is
 *     success (bytes after the stream are ignored), Z_DATA_ERROR
 *     carries zlib's message, Z_NEED_DICT is "Missing dictionary", and
 *     running out of input is "unexpected end of file" (Z_BUF_ERROR).
 *
 * Everything lives in a linear-memory work area at the staging cursor
 * (aligned), grown once per call; the scalar state is module globals.
 * Input and output are GC byte arrays.
 *
 * zlib (C) 1995-2024 Jean-loup Gailly and Mark Adler, used under the
 * zlib license; Chromium's additions (C) The Chromium Authors, BSD-style.
 *
 * SEMANTICS.md S101 registers where this tier and Node part. */
import { A, Fn } from "./asm.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import type { ZlibDeps } from "./zlibb/deps.js";
import {
  AREA,
} from "./zlibb/area.js";
import { K } from "./zlibb/kernel.js";
import { installPart } from "../../partial-class/install-part.js";
import { zlIoPart } from "./zlibb/io.js";
import { zlWindowPart } from "./zlibb/window.js";
import { zlTreesBuildPart } from "./zlibb/trees-build.js";
import { zlTreesSendPart } from "./zlibb/trees-send.js";
import { zlDeflateStrategiesPart } from "./zlibb/deflate-strategies.js";
import { zlDeflatePart } from "./zlibb/deflate.js";
import { zlInflateTablePart } from "./zlibb/inflate-table.js";
import { zlInflatePart } from "./zlibb/inflate.js";

/* ── the builder ───────────────────────────────────────────────────────── */

export class ZlibBuilder {
  readonly fns = new Map<string, number>();
  readonly globals = new Map<string, number>();
  zbField: number | null = null;
  inField: number | null = null;
  outField: number | null = null;
  dBlob: number | null = null;
  iBlob: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: ZlibDeps,
  ) {}

  get B(): number {
    return this.deps.bufType();
  }
  get BT(): BytesStructType {
    return this.deps.bytesType();
  }
  get bRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.B };
  }
  get btRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.BT };
  }

  g(name: string): number {
    let idx = this.globals.get(name);
    if (idx === undefined) {
      idx = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
      this.globals.set(name, idx);
    }
    return idx;
  }
  get zb(): number {
    return (this.zbField ??= this.g("%zb"));
  }
  /** The input and output byte arrays of the running call. */
  get IN(): number {
    return (this.inField ??= this.mb.addGlobal(this.bRef, true, (w) => {
      w.u8(0xd0);
      w.sleb(this.B);
    }));
  }
  get OUT(): number {
    return (this.outField ??= this.mb.addGlobal(this.bRef, true, (w) => {
      w.u8(0xd0);
      w.sleb(this.B);
    }));
  }

  /** The inflate error global (ZLIB_ERRORS ids), read when inflate answers
   * null. */
  errGlobal(): number {
    return this.g("%ierr");
  }

  fn(name: string, params: ValType[], results: ValType[], build: (k: K) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.zlib.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    const k = new K(f, new A(f), this.zb, (n) => this.g(n));
    build(k);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  /** zb = the staging cursor rounded up to 16; memory grown to hold the
   * area; the static blob copied in. */
  enterArea(k: K, blob: Uint8Array, blobAt: number, which: "d" | "i"): void {
    const c = k.c;
    this.deps.ensureCapacity(c, () => c.i32Const(AREA + 16));
    k.S("%zb", k.$.and(k.$.add(k.$.g(this.deps.stageCursor()), k.i(15)), k.i(-16)));
    let off: number;
    if (which === "d") off = this.dBlob ??= this.mb.internData(blob);
    else off = this.iBlob ??= this.mb.internData(blob);
    k.abs(blobAt)();
    c.i32Const(off);
    c.i32Const(blob.length);
    c.memoryInit(0);
  }

  /** memset(area + off, 0, n) */
  zero(k: K, off: number, n: number): void {
    k.abs(off)();
    k.c.i32Const(0);
    k.c.i32Const(n);
    k.c.memoryFill();
  }
}

/* ZlibBuilder's methods that live in part files (zlibb/, partial-class/install-part.ts). */
installPart(ZlibBuilder, zlIoPart);
installPart(ZlibBuilder, zlWindowPart);
installPart(ZlibBuilder, zlTreesBuildPart);
installPart(ZlibBuilder, zlTreesSendPart);
installPart(ZlibBuilder, zlDeflateStrategiesPart);
installPart(ZlibBuilder, zlDeflatePart);
installPart(ZlibBuilder, zlInflateTablePart);
installPart(ZlibBuilder, zlInflatePart);
