/* MapBuilder part: has, get, delete, size and clear.
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { NENTRIES, NLIVE, NBUCKETS, ITERDEPTH, KEYS, VALS, LIVE, BUCKETS, EMPTY } from "./layout.js";
import type { MapBuilder, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const mapOpsPart = {
  /** %w.map.has — (map, key) -> i32 bool. */
  has(m: MapInfo): number {
    return this.cached(`${m.key}:has`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), m.keyVal], [I32]), `%w.map.has:${m.key}`);
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.find(m));
      c.i32Const(EMPTY);
      c.i32Ne();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.map.get — (map, key) -> (i32 found, val). The union construction
   * (wrapping into `V | undefined`) is type-directed and lives in
   * emitter.ts (needs UnionBuilder and a case split on whether V is
   * itself already union-typed — see emitMapIntrinsic's `get` case doc
   * for why that split is required, not optional); this just answers the
   * raw found+value pair, matching a bare `if (found) ... else ...`
   * rather than the former C map's ref/scalar representation split — WasmGC's
   * multi-value returns plus real GC (no retain to skip on a miss) make
   * that particular split unnecessary here. */
  get(m: MapInfo): number {
    return this.cached(`${m.key}:get`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.mapRef(m), m.keyVal], [I32, m.valVal]),
        `%w.map.get:${m.key}`,
      );
      const c = new Code();
      const M = 0;
      const K = 1;
      let n = 2;
      const E = n++;
      const FOUND = n++;
      const VAL = n++;
      const locals: ValType[] = [I32, I32, m.valVal];

      c.localGet(M);
      c.localGet(K);
      c.call(this.find(m));
      c.localSet(E);
      c.localGet(E);
      c.i32Const(EMPTY);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(FOUND);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(E);
      this.emitValRead(c, m);
      c.localSet(VAL);
      c.else_();
      c.i32Const(0);
      c.localSet(FOUND);
      this.pushZero(c, m.valVal);
      c.localSet(VAL);
      c.end();
      c.localGet(FOUND);
      c.localGet(VAL);

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  pushZero(c: Code, t: ValType): void {
    switch (t.kind) {
      case "f64":
        c.f64Const(0);
        return;
      case "i32":
        c.i32Const(0);
        return;
      case "ref":
        c.refNull(t.typeIndex);
        return;
      case "i64":
        throw new Error("map value never represented as i64");
    }
  },

  /** %w.map.delete — (map, key) -> i32 bool (was it found+removed). The
   * bucket slot stays pointing at the dead entry (probe chains intact);
   * key/value slots of a REF kind are nulled so the delete releases the
   * reference for GC the same instant the former C map's release calls did
   * (not RC bookkeeping — just not leaking a stale ref until the next
   * compact/grow happens to overwrite the slot). */
  deleteM(m: MapInfo): number {
    return this.cached(`${m.key}:delete`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), m.keyVal], [I32]), `%w.map.delete:${m.key}`);
      const c = new Code();
      const M = 0;
      const K = 1;
      let n = 2;
      const E = n++;
      const locals: ValType[] = [I32];

      c.localGet(M);
      c.localGet(K);
      c.call(this.find(m));
      c.localSet(E);
      c.localGet(E);
      c.i32Const(EMPTY);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(E);
      c.i32Const(0);
      c.arraySet(m.liveBufType);
      c.localGet(M);
      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(m.struct, NLIVE);
      if (this.isRefKeyKind(m.keyKind, m)) {
        c.localGet(M);
        c.structGet(m.struct, KEYS);
        c.localGet(E);
        c.refNull((m.keyVal as ValType & { kind: "ref" }).typeIndex);
        c.arraySet(m.keysBufType);
      }
      if (m.valKind === "ref") {
        c.localGet(M);
        c.structGet(m.struct, VALS);
        c.localGet(E);
        c.refNull((m.valVal as ValType & { kind: "ref" }).typeIndex);
        c.arraySet(m.valsBufType);
      }
      c.i32Const(1);
      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  /** %w.map.size — (map) -> f64 (nlive). */
  size(m: MapInfo): number {
    return this.cached(`${m.key}:size`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], [F64]), `%w.map.size:${m.key}`);
      const c = new Code();
      c.localGet(0);
      c.structGet(m.struct, NLIVE);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.map.clear — (map) -> (). Every live row tombstoned; if
   * iterDepth == 0 the dense span itself resets to 0 (a full reset — the
   * next append starts overwriting from position 0), otherwise the
   * entries array STAYS at its current length so an active iteration's
   * indices survive (measured against Node: entries appended by a
   * forEach callback AFTER a mid-iteration clear() are still visited).
   * Every bucket slot resets to EMPTY either way. */
  clear(m: MapInfo): number {
    return this.cached(`${m.key}:clear`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], []), `%w.map.clear:${m.key}`);
      const c = new Code();
      const M = 0;
      let n = 1;
      const I = n++;
      const N = n++;
      const locals: ValType[] = [I32, I32];

      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(I);
      c.arrayGetU(m.liveBufType);
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(I);
      c.i32Const(0);
      c.arraySet(m.liveBufType);
      if (this.isRefKeyKind(m.keyKind, m)) {
        c.localGet(M);
        c.structGet(m.struct, KEYS);
        c.localGet(I);
        c.refNull((m.keyVal as ValType & { kind: "ref" }).typeIndex);
        c.arraySet(m.keysBufType);
      }
      if (m.valKind === "ref") {
        c.localGet(M);
        c.structGet(m.struct, VALS);
        c.localGet(I);
        c.refNull((m.valVal as ValType & { kind: "ref" }).typeIndex);
        c.arraySet(m.valsBufType);
      }
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(M);
      c.i32Const(0);
      c.structSet(m.struct, NLIVE);
      c.localGet(M);
      c.structGet(m.struct, ITERDEPTH);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.i32Const(0);
      c.structSet(m.struct, NENTRIES);
      c.end();

      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.structGet(m.struct, BUCKETS);
      c.localGet(I);
      c.i32Const(EMPTY);
      c.arraySet(m.bucketsBufType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    has: (typeof mapOpsPart)["has"];
    get: (typeof mapOpsPart)["get"];
    pushZero: (typeof mapOpsPart)["pushZero"];
    deleteM: (typeof mapOpsPart)["deleteM"];
    size: (typeof mapOpsPart)["size"];
    clear: (typeof mapOpsPart)["clear"];
  }
}
