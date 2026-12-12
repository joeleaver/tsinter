/* MapBuilder part: insertion. The append reservation (scr_map's
 * reserve_append) and set.
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { NENTRIES, NLIVE, NBUCKETS, ITERDEPTH, KEYS, VALS, LIVE, BUCKETS, EMPTY } from "./layout.js";
import type { MapBuilder, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const mapInsertPart = {
  /** %w.map.reserveAppend — (map) -> (). scr_map_reserve_append ported
   * whole: prefer compaction to growth when idle and tombstone-heavy,
   * otherwise grow the entry arrays (doubling from 8) and/or rebuild
   * buckets (doubling from 16, keeping load <= 50% incl. tombstones). */
  reserveAppend(m: MapInfo): number {
    return this.cached(`${m.key}:reserveAppend`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], []), `%w.map.reserveAppend:${m.key}`);
      const c = new Code();
      const M = 0;
      let n = 1;
      const ECAP = n++;
      const CAP = n++;
      const NEWKEYS = n++;
      const NEWVALS = n++;
      const NEWLIVE = n++;
      const locals: ValType[] = [
        I32,
        I32,
        this.nullableBuf(m.keysBufType),
        this.nullableBuf(m.valsBufType),
        this.nullableBuf(m.liveBufType),
      ];

      // Fast path: room in the entries arrays AND the bucket load is fine.
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.arrayLen();
      c.i32LtS();
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(1);
      c.i32Shl();
      c.i32GeS();
      c.i32And();
      c.ifVoid();
      c.return_();
      c.end();

      // Prefer compaction when idle and at most half the dense span is live.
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
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(M);
      c.call(this.compact(m));
      c.end();
      c.end();
      c.end();

      // Grow the entry arrays if the (possibly just-compacted) nentries
      // reached capacity.
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.arrayLen();
      c.localSet(ECAP);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localGet(ECAP);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ECAP);
      c.ifResult(I32);
      c.localGet(ECAP);
      c.else_();
      c.i32Const(8);
      c.end();
      c.localSet(CAP);
      c.block();
      c.loop();
      c.localGet(CAP);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(1);
      c.i32Add();
      c.i32GeS();
      c.brIf(1);
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(m.keysBufType);
      c.localSet(NEWKEYS);
      c.localGet(NEWKEYS);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.arrayCopy(m.keysBufType, m.keysBufType);
      c.localGet(CAP);
      c.arrayNewDefault(m.valsBufType);
      c.localSet(NEWVALS);
      c.localGet(NEWVALS);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.arrayCopy(m.valsBufType, m.valsBufType);
      c.localGet(CAP);
      c.arrayNewDefault(m.liveBufType);
      c.localSet(NEWLIVE);
      c.localGet(NEWLIVE);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.i32Const(0);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.arrayCopy(m.liveBufType, m.liveBufType);
      c.localGet(M);
      c.localGet(NEWKEYS);
      c.refAsNonNull();
      c.structSet(m.struct, KEYS);
      c.localGet(M);
      c.localGet(NEWVALS);
      c.refAsNonNull();
      c.structSet(m.struct, VALS);
      c.localGet(M);
      c.localGet(NEWLIVE);
      c.refAsNonNull();
      c.structSet(m.struct, LIVE);
      c.end();

      // Rebuild buckets if the load factor now demands more of them.
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(1);
      c.i32Shl();
      c.i32LtS();
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.ifResult(I32);
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.else_();
      c.i32Const(16);
      c.end();
      c.localSet(CAP);
      c.block();
      c.loop();
      c.localGet(CAP);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(1);
      c.i32Shl();
      c.i32GeS();
      c.brIf(1);
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      c.br(0);
      c.end();
      c.end();
      c.localGet(M);
      c.localGet(CAP);
      c.call(this.rebuildBuckets(m));
      c.end();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  /** %w.map.set — (map, key, val) -> (). Overwrite keeps the entry's
   * position (only the value replaces); a new key reserves room FIRST
   * (compaction/growth may rebuild buckets) then appends and probes for
   * its bucket slot. Canonicalizes an f64 key's -0 -> +0 BEFORE find (so
   * the stored bits — and hence a later `keys()` readback — are already
   * +0), but never touches a NaN payload (Node preserves it; see the
   * header). */
  set(m: MapInfo): number {
    return this.cached(`${m.key}:set`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), m.keyVal, m.valVal], []), `%w.map.set:${m.key}`);
      const c = new Code();
      const M = 0;
      const K = 1;
      const V = 2;
      let n = 3;
      const E = n++;
      const locals: ValType[] = [I32];

      // -0-to-+0 canonicalization: f64 ONLY. str and sym both stay `if`,
      // not a switch — neither needs a branch (a string's bits ARE its
      // content, and a symbol key is a struct reference with no -0/NaN-
      // shaped equivalence class), so "no branch" is the CORRECT answer
      // for both, not an omitted case; turning this into an exhaustive
      // switch would force writing two identical empty arms.
      if (m.keyKind === "f64") {
        c.localGet(K);
        c.f64Const(0);
        c.f64Eq();
        c.ifVoid();
        c.f64Const(0);
        c.localSet(K);
        c.end();
      }
      if (m.keyKind === "custom" && m.keyFns!().norm !== undefined) {
        c.localGet(K);
        c.call(m.keyFns!().norm!);
        c.localSet(K);
      }

      c.localGet(M);
      c.localGet(K);
      c.call(this.find(m));
      c.localSet(E);
      c.localGet(E);
      c.i32Const(EMPTY);
      c.i32Ne();
      c.ifVoid();
      // Overwrite: value only, position and stored key untouched.
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(E);
      c.localGet(V);
      c.arraySet(m.valsBufType);
      c.return_();
      c.end();

      c.localGet(M);
      c.call(this.reserveAppend(m));
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localSet(E);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(E);
      c.localGet(K);
      c.arraySet(m.keysBufType);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(E);
      c.localGet(V);
      c.arraySet(m.valsBufType);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(E);
      c.i32Const(1);
      c.arraySet(m.liveBufType);
      c.localGet(M);
      c.localGet(E);
      c.i32Const(1);
      c.i32Add();
      c.structSet(m.struct, NENTRIES);
      c.localGet(M);
      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.i32Const(1);
      c.i32Add();
      c.structSet(m.struct, NLIVE);

      // Probe from the (already-rebuilt-if-needed) hash for an empty slot.
      let TMP = -1;
      let L = -1;
      let SI = -1;
      let ACC = -1;
      if (this.hashNeedsF64Scratch(m.keyKind)) {
        TMP = n++;
        locals.push(F64);
      } else {
        L = n++;
        SI = n++;
        ACC = n++;
        locals.push(I32, I32, I32);
      }
      const HASH = n++;
      const MASK = n++;
      const IDX = n++;
      locals.push(I32, I32, I32);
      this.emitHashKey(c, m, K, TMP, L, SI, ACC);
      c.localSet(HASH);
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(MASK);
      c.localGet(HASH);
      c.localGet(MASK);
      c.i32And();
      c.localSet(IDX);
      c.block();
      c.loop();
      c.localGet(M);
      c.structGet(m.struct, BUCKETS);
      c.localGet(IDX);
      c.arrayGet(m.bucketsBufType);
      c.i32Const(EMPTY);
      c.i32Eq();
      c.brIf(1);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localGet(MASK);
      c.i32And();
      c.localSet(IDX);
      c.br(0);
      c.end();
      c.end();
      c.localGet(M);
      c.structGet(m.struct, BUCKETS);
      c.localGet(IDX);
      c.localGet(E);
      c.arraySet(m.bucketsBufType);

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    reserveAppend: (typeof mapInsertPart)["reserveAppend"];
    set: (typeof mapInsertPart)["set"];
  }
}
