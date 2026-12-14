/* MapBuilder part: iteration. The dense count, liveness, key and value
 * reads, and the iteration depth that defers compaction.
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { NENTRIES, NLIVE, ITERDEPTH, KEYS, VALS, LIVE } from "./layout.js";
import type { MapBuilder, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const mapIterPart = {
  /** %w.map.iterCount — (map) -> f64 (dense count INCLUDING tombstones;
   * re-read each pass by the caller so callback-appended entries are
   * visited — the desugar's contract, not this helper's). */
  iterCount(m: MapInfo): number {
    return this.cached(`${m.key}:iterCount`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], [F64]), `%w.map.iterCount:${m.key}`);
      const c = new Code();
      c.localGet(0);
      c.structGet(m.struct, NENTRIES);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.map.iterLive — (map, f64 i) -> i32 bool. OOB answers false —
   * unlike iterKey/iterValue, this NEVER traps (scr_map_iter_live's own
   * contract: the desugar polls it before deciding whether to read). A
   * NaN index must ALSO answer false, matching scr_map_iter_live's own
   * `!(i >= 0)` idiom (NOT `i < 0` — an earlier draft used `f64Lt`, which
   * IEEE-754 makes false for a NaN operand exactly like `f64Ge` is, so a
   * NaN slipped past BOTH guards into `i32TruncF64S`, which traps on NaN
   * — review MINOR-4). Testing `!(i >= 0)` via `f64Ge` + `i32Eqz` instead
   * catches negative AND NaN in one guard, matching the C reference. */
  iterLive(m: MapInfo): number {
    return this.cached(`${m.key}:iterLive`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), F64], [I32]), `%w.map.iterLive:${m.key}`);
      const c = new Code();
      const M = 0;
      const IF = 1;
      c.localGet(IF);
      c.f64Const(0);
      c.f64Ge();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(IF);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(IF);
      c.i32TruncF64S();
      c.arrayGetU(m.liveBufType);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Bounds+liveness check shared by iterKey/iterValue: traps (internal
   * error — the desugar is expected to have already polled iterLive) on
   * an out-of-range or dead index, else leaves the truncated i32 index in
   * local I2. */
  emitIterIndexCheck(c: Code, m: MapInfo, M: number, IF: number, I2: number): void {
    c.localGet(IF);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(IF);
    c.localGet(M);
    c.structGet(m.struct, NENTRIES);
    c.f64ConvertI32S();
    c.f64Ge();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(IF);
    c.i32TruncF64S();
    c.localSet(I2);
    c.localGet(M);
    c.structGet(m.struct, LIVE);
    c.localGet(I2);
    c.arrayGetU(m.liveBufType);
    c.i32Eqz();
    c.ifVoid();
    c.unreachable();
    c.end();
  },

  /** %w.map.iterKey — (map, f64 i) -> key (also Set's element read: a Set
   * has no separate elem accessor, iterKey doubles as it). */
  iterKey(m: MapInfo): number {
    return this.cached(`${m.key}:iterKey`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), F64], [m.keyVal]), `%w.map.iterKey:${m.key}`);
      const c = new Code();
      const M = 0;
      const IF = 1;
      const I2 = 2;
      this.emitIterIndexCheck(c, m, M, IF, I2);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(I2);
      c.arrayGet(m.keysBufType);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.map.iterValue — (map, f64 i) -> val (Map only; Set never calls
   * this — no iterValue in IrSetIntrinsicMethod — but nothing stops the
   * struct/helper from existing when a Set and a Map happen to share one
   * MapInfo, per the "ONE representation" collapse). */
  iterValue(m: MapInfo): number {
    return this.cached(`${m.key}:iterValue`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.mapRef(m), F64], [m.valVal]),
        `%w.map.iterValue:${m.key}`,
      );
      const c = new Code();
      const M = 0;
      const IF = 1;
      const I2 = 2;
      this.emitIterIndexCheck(c, m, M, IF, I2);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(I2);
      this.emitValRead(c, m);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.map.iterEnter — (map) -> (). iterDepth++. */
  iterEnter(m: MapInfo): number {
    return this.cached(`${m.key}:iterEnter`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], []), `%w.map.iterEnter:${m.key}`);
      const c = new Code();
      c.localGet(0);
      c.localGet(0);
      c.structGet(m.struct, ITERDEPTH);
      c.i32Const(1);
      c.i32Add();
      c.structSet(m.struct, ITERDEPTH);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.map.iterExit — (map) -> (). iterDepth-- (guarded at 0), then an
   * opportunistic compact when the depth returns to 0 and the map is
   * mostly tombstones — bounds memory under forEach-heavy add/delete
   * workloads without disturbing any indices an ACTIVE iteration needs. */
  iterExit(m: MapInfo): number {
    return this.cached(`${m.key}:iterExit`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], []), `%w.map.iterExit:${m.key}`);
      const c = new Code();
      const M = 0;
      c.localGet(M);
      c.structGet(m.struct, ITERDEPTH);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(M);
      c.localGet(M);
      c.structGet(m.struct, ITERDEPTH);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(m.struct, ITERDEPTH);
      c.end();

      c.localGet(M);
      c.structGet(m.struct, ITERDEPTH);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(2);
      c.i32DivS();
      c.i32LeS();
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(16);
      c.i32GeS();
      c.ifVoid();
      c.localGet(M);
      c.call(this.compact(m));
      c.end();
      c.end();
      c.end();

      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    iterCount: (typeof mapIterPart)["iterCount"];
    iterLive: (typeof mapIterPart)["iterLive"];
    emitIterIndexCheck: (typeof mapIterPart)["emitIterIndexCheck"];
    iterKey: (typeof mapIterPart)["iterKey"];
    iterValue: (typeof mapIterPart)["iterValue"];
    iterEnter: (typeof mapIterPart)["iterEnter"];
    iterExit: (typeof mapIterPart)["iterExit"];
  }
}
