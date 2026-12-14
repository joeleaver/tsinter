/* Assembler part: the engine island's host shims, served inside the
 * module: the WASI imports, the entropy read and the zone name.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { TZ_OP_NAME } from "../../abi.js";
import { RANDOM_CHUNK } from "../../crypto.js";
import { Code } from "../../code.js";
import { ENGINE_MEMORY } from "../../codeb/state.js";
import { EngineFormatError, type EngineImage } from "../../engine.js";
import { F64, I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const islandShimsPart = {
  /** The engine's WASI imports, served inside the module. Only these five
   * exist (wasi-libc's clock and stdio); any other is an artifact the
   * merger does not understand, refused by name. */
  islandWasiShim(img: EngineImage, imp: EngineImage["imports"][number]): number {
    const t = img.types[imp.type]!;
    const sig = `${t.params.map((p) => p.kind).join(",")}->${t.results.map((r) => r.kind).join(",")}`;
    if (imp.module === "tsinter_engine" && imp.name === "math_random" && sig === "->f64") {
      // The engine's Math.random IS the static side's generator (S068's
      // xorshift128+, seeded once from `seed`): one sequence, as in Node.
      return this.randomHelper();
    }
    if (imp.module === "tsinter_engine" && imp.name === "random" && sig === "i32,i32->") {
      return this.islandRandomShim(t);
    }
    if (imp.module === "tsinter_engine" && imp.name === "pow" && sig === "f64,f64->f64") {
      // The engine's Math.pow (scr_jsmath.h's scr_js_pow, general case) IS
      // the static `**`: V8's math::pow over the tier's glibc pow (S079).
      return this.jsPowHelper();
    }
    if (imp.module === "tsinter_engine" && imp.name === "tz_offset" && sig === "f64->f64") {
      // The engine's local time IS the static tier's: tzCall OFFSET,
      // clamped and checked by %w.date.zoneOffset (SEMANTICS.md S113).
      return this.date.zoneOffsetHelper();
    }
    if (imp.module === "tsinter_engine" && imp.name === "tz_name" && sig === "f64,i32,i32->i32") {
      return this.islandTzNameShim(t);
    }
    if (imp.module === "tsinter_engine" && imp.name === "perf_now" && sig === "->f64") {
      // Event#timeStamp: performance.now as the static side reads it.
      const idx = this.mb.declareFunc(this.mb.funcType(t.params, t.results), "%isl.perfNow");
      const c = new Code();
      c.call(this.nowFuncOrThrow());
      c.globalGet(this.perfT0Global());
      c.f64Sub();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    }
    const want: Record<string, string> = {
      clock_time_get: "i32,i64,i32->i32",
      fd_close: "i32->i32",
      fd_fdstat_get: "i32,i32->i32",
      fd_seek: "i32,i64,i32,i32->i32",
      fd_write: "i32,i32,i32,i32->i32",
    };
    if (imp.module !== "wasi_snapshot_preview1" || want[imp.name] !== sig) {
      throw new EngineFormatError(`unexpected engine import ${imp.module}.${imp.name} (${sig})`);
    }
    const idx = this.mb.declareFunc(this.mb.funcType(t.params, t.results), `%isl.wasi.${imp.name}`);
    const c = new Code();
    const locals: ValType[] = [];
    switch (imp.name) {
      case "clock_time_get": {
        // (clock id, precision, *out u64 ns): REALTIME (0) is the host's
        // wall clock, every other clock its monotonic one — abi.ts's two
        // clocks, nanoseconds.
        c.localGet(2);
        c.localGet(0);
        c.i32Eqz();
        c.ifResult(F64);
        c.call(this.wallClockFunc!);
        c.else_();
        c.call(this.nowFunc!);
        c.end();
        c.f64Const(1e6);
        c.f64Mul();
        c.i64TruncSatF64U();
        c.store64In(ENGINE_MEMORY, 0);
        c.i32Const(0);
        break;
      }
      case "fd_close":
        c.i32Const(0);
        break;
      case "fd_seek":
        c.i32Const(70); // ESPIPE: stdio streams do not seek
        break;
      case "fd_fdstat_get":
        // A character device with no seek/tell rights: wasi-libc's isatty
        // answers yes, so engine stdio is line-buffered and never sits in
        // a buffer nobody flushes.
        for (const off of [0, 8, 16]) {
          c.localGet(1);
          c.i64Const(0n);
          c.store64In(ENGINE_MEMORY, off);
        }
        c.localGet(1);
        c.i32Const(2); // __WASI_FILETYPE_CHARACTER_DEVICE
        c.store8In(ENGINE_MEMORY, 0);
        c.i32Const(0);
        break;
      case "fd_write": {
        // (fd, iovs, iovs_len, *nwritten): each iovec's bytes are staged
        // into OUR memory in 4096-byte chunks and handed to `write`.
        const I = 4, TOTAL = 5, P = 6, LEN = 7, CH = 8;
        locals.push(I32, I32, I32, I32, I32);
        c.i32Const(0);
        c.localSet(TOTAL);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(2);
        c.i32GeU();
        c.brIf(1);
        c.localGet(1);
        c.localGet(I);
        c.i32Const(3);
        c.i32Shl();
        c.i32Add();
        c.localSet(P);
        c.localGet(P);
        c.load32In(ENGINE_MEMORY, 4);
        c.localSet(LEN);
        c.localGet(P);
        c.load32In(ENGINE_MEMORY, 0);
        c.localSet(P);
        c.localGet(TOTAL);
        c.localGet(LEN);
        c.i32Add();
        c.localSet(TOTAL);
        c.block();
        c.loop();
        c.localGet(LEN);
        c.i32Eqz();
        c.brIf(1);
        c.localGet(LEN);
        c.i32Const(4096);
        c.localGet(LEN);
        c.i32Const(4096);
        c.i32LtU();
        c.select();
        c.localSet(CH);
        // Copied to the free space ABOVE the staging cursor (grown if
        // needed) — never over a line the program has staged but not yet
        // flushed — and written from there; the cursor does not move.
        this.emitEnsureCapacity(c, () => c.localGet(CH));
        c.globalGet(this.cursorGlobal);
        c.localGet(P);
        c.localGet(CH);
        c.memoryCopy(undefined, ENGINE_MEMORY);
        c.localGet(0);
        c.globalGet(this.cursorGlobal);
        c.localGet(CH);
        c.call(this.writeFunc);
        c.localGet(P);
        c.localGet(CH);
        c.i32Add();
        c.localSet(P);
        c.localGet(LEN);
        c.localGet(CH);
        c.i32Sub();
        c.localSet(LEN);
        c.br(0);
        c.end();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(3);
        c.localGet(TOTAL);
        c.store32In(ENGINE_MEMORY, 0);
        c.i32Const(0);
        break;
      }
    }
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** The engine's entropy read (isl_core.c's `tsinter_engine.random(p, n)`,
   * the web prelude's crypto): the module's own `tsinter.random` import
   * fills RANDOM_CHUNK-sized pieces above OUR staging cursor (never over a
   * staged line), each copied into the engine's memory at p. */
  islandRandomShim(t: { params: ValType[]; results: ValType[] }): number {
    const random = this.randomFunc;
    if (random === null) throw new Error("emitter bug: an engine module without tsinter.random");
    const idx = this.mb.declareFunc(this.mb.funcType(t.params, t.results), "%isl.random");
    const c = new Code();
    const P = 0, N = 1, CH = 2;
    c.block();
    c.loop();
    c.localGet(N);
    c.i32Eqz();
    c.brIf(1);
    c.localGet(N);
    c.i32Const(RANDOM_CHUNK);
    c.localGet(N);
    c.i32Const(RANDOM_CHUNK);
    c.i32LtU();
    c.select();
    c.localSet(CH);
    this.emitEnsureCapacity(c, () => c.localGet(CH));
    c.globalGet(this.cursorGlobal);
    c.localGet(CH);
    c.call(random);
    c.localGet(P);
    c.globalGet(this.cursorGlobal);
    c.localGet(CH);
    c.memoryCopy(ENGINE_MEMORY, undefined);
    c.localGet(P);
    c.localGet(CH);
    c.i32Add();
    c.localSet(P);
    c.localGet(N);
    c.localGet(CH);
    c.i32Sub();
    c.localSet(N);
    c.br(0);
    c.end();
    c.end();
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** The engine's zone name (isl_core.c's `tsinter_engine.tz_name(ms, p,
   * cap)`): tzCall NAME into OUR memory above the staging cursor, then the
   * units copied into the engine's memory at p when they fit — hostStr's
   * retry contract passed through (the engine asks again with room). An
   * answer that is not a non-negative integer is the named trap. */
  islandTzNameShim(t: { params: ValType[]; results: ValType[] }): number {
    const tz = this.tzCallFunc;
    if (tz === null) throw new Error("emitter bug: an engine module without tsinter.tzCall");
    const idx = this.mb.declareFunc(this.mb.funcType(t.params, t.results), "%isl.tzName");
    const c = new Code();
    const MS = 0, P = 1, CAP = 2, V = 3, LEN = 4;
    this.emitEnsureCapacity(c, () => {
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
    });
    c.i32Const(TZ_OP_NAME);
    c.localGet(MS);
    c.globalGet(this.cursorGlobal);
    c.localGet(CAP);
    c.call(tz);
    c.localSet(V);
    c.localGet(V);
    c.localGet(V);
    c.f64Trunc();
    c.f64Ne();
    c.localGet(V);
    c.f64Const(0);
    c.f64Lt();
    c.i32Or();
    c.localGet(V);
    c.f64Const(0x7fffffff);
    c.f64Gt();
    c.i32Or();
    c.ifVoid();
    this.date.emitTzHostFailure(c);
    c.end();
    c.localGet(V);
    c.i32TruncF64S();
    c.localSet(LEN);
    c.localGet(LEN);
    c.localGet(CAP);
    c.i32LeS();
    c.ifVoid();
    c.localGet(P);
    c.globalGet(this.cursorGlobal);
    c.localGet(LEN);
    c.i32Const(1);
    c.i32Shl();
    c.memoryCopy(ENGINE_MEMORY, undefined);
    c.end();
    c.localGet(LEN);
    this.mb.setBody(idx, [F64, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    islandWasiShim: (typeof islandShimsPart)["islandWasiShim"];
    islandRandomShim: (typeof islandShimsPart)["islandRandomShim"];
    islandTzNameShim: (typeof islandShimsPart)["islandTzNameShim"];
  }
}
