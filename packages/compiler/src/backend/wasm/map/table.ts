/* MapBuilder part: the table. A new map, the one shared probe (find,
 * with the string-key lookup memo), the bucket rebuild and the
 * tombstone compaction.
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { NENTRIES, NBUCKETS, KEYS, VALS, LIVE, BUCKETS, EMPTY, NO_MAPMEMO } from "./layout.js";
import type { MapBuilder, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const mapTablePart = {
  /** %w.map.new — () -> map, all four arrays allocated at zero length (no
   * null fields anywhere, arrays.ts's own precedent). */
  new_(m: MapInfo): number {
    return this.cached(`${m.key}:new`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [this.mapRef(m)]), `%w.map.new:${m.key}`);
      const c = new Code();
      c.i32Const(0); // nentries
      c.i32Const(0); // nlive
      c.i32Const(0); // nbuckets
      c.i32Const(0); // iterDepth
      c.i32Const(0);
      c.arrayNewDefault(m.keysBufType);
      c.i32Const(0);
      c.arrayNewDefault(m.valsBufType);
      c.i32Const(0);
      c.arrayNewDefault(m.liveBufType);
      c.i32Const(0);
      c.arrayNewDefault(m.bucketsBufType);
      if (this.idSlot) c.i32Const(0);
      if (m.keyKind === "str" && !NO_MAPMEMO) {
        c.refNull(this.deps.strType()); // memo probe key
        c.i32Const(0); // memo index
        c.refNull(this.deps.strType()); // memo stored key
        c.i32Const(0); // memo misses
      }
      if (m.level !== null) c.i32Const(0); // SEMANTICS.md S156: extensible
      c.structNew(m.struct);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.map.find — (map, key) -> i32 entry index or -1. The one shared
   * probe every other op composes from (scr_map_find's role). Never
   * touches K itself — hashing canonicalizes into emitHashKey's own
   * scratch, and equality (`emitKeyEq`) already handles -0/+0 (IEEE
   * f64Eq) and any-NaN-equals-any-NaN without needing K pre-normalized,
   * so K's exact input bits pass through untouched (irrelevant here since
   * find() never stores anything, but keeps this function's contract
   * simple: read-only in every local it did not itself allocate).
   * Probing never stops at a tombstone (only an EMPTY bucket slot ends
   * the chain) and always terminates: the growth policy keeps
   * nbuckets > nentries, so an empty slot always exists — an
   * unconditional `loop`/`br 0` is safe with no outer `block`, every exit
   * is a `return_`. */
  find(m: MapInfo): number {
    return this.cached(`${m.key}:find`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), m.keyVal], [I32]), `%w.map.find:${m.key}`);
      const c = new Code();
      const M = 0;
      const K = 1;
      let n = 2;
      const HASH = n++;
      const MASK = n++;
      const IDX = n++;
      const B = n++;
      const locals: ValType[] = [I32, I32, I32, I32];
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
      const S = n++; // scratch for the stored key at the candidate bucket
      locals.push(m.keyVal);

      // Empty map: never touch bucketsBuf (nbuckets == 0 is the guard the
      // C reference also gates find() on).
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(EMPTY);
      c.return_();
      c.end();

      const memo = m.keyKind === "str" && !NO_MAPMEMO;
      const MK = this.memoKeyField();
      if (memo) {
        // Perf unit P1: the lookup memo. The key reference this map found
        // last time answers its entry with no hash and no compare — when
        // that entry is live and still holds the key reference it held
        // then (a delete, a compaction or a rebuild fails the check, and
        // the probe below runs). Strings are immutable and keys unique by
        // content, so that entry IS the probe's.
        c.localGet(K);
        c.localGet(M);
        c.structGet(m.struct, MK);
        c.refEq();
        c.ifVoid();
        c.localGet(M);
        c.structGet(m.struct, MK + 1);
        c.localTee(B);
        c.localGet(M);
        c.structGet(m.struct, NENTRIES);
        c.i32LtU();
        c.ifVoid();
        c.localGet(M);
        c.structGet(m.struct, LIVE);
        c.localGet(B);
        c.arrayGetU(m.liveBufType);
        c.ifVoid();
        c.localGet(M);
        c.structGet(m.struct, KEYS);
        c.localGet(B);
        c.arrayGet(m.keysBufType);
        c.localGet(M);
        c.structGet(m.struct, MK + 2);
        c.refEq();
        c.ifVoid();
        c.localGet(B);
        c.return_();
        c.end();
        c.end();
        c.end();
        c.end();
      }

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

      c.loop();
      c.localGet(M);
      c.structGet(m.struct, BUCKETS);
      c.localGet(IDX);
      c.arrayGet(m.bucketsBufType);
      c.localSet(B);
      c.localGet(B);
      c.i32Const(EMPTY);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(EMPTY);
      c.return_();
      c.end();
      // live[B] && keyEq(keys[B], K) — explicit control flow (i32.and does
      // not short-circuit): only read keys[B] once B is confirmed live.
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(B);
      c.arrayGetU(m.liveBufType);
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(B);
      c.arrayGet(m.keysBufType);
      c.localSet(S);
      this.emitKeyEq(c, m, S, K);
      c.ifVoid();
      if (memo) {
        // Found: remember the probe's reference, the entry, and the key
        // reference the entry holds (the entry's array is never written)
        // — on the first miss and then every 8th, so a map probed with a
        // fresh key each time (a concatenation) does not pay two
        // reference writes per lookup.
        c.localGet(M);
        c.localGet(M);
        c.structGet(m.struct, MK + 3);
        c.i32Const(1);
        c.i32Add();
        c.localTee(HASH); // the hash is spent: reused as scratch
        c.structSet(m.struct, MK + 3);
        c.localGet(HASH);
        c.i32Const(7);
        c.i32And();
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        c.localGet(M);
        c.localGet(S);
        c.structSet(m.struct, MK + 2);
        c.localGet(M);
        c.localGet(K);
        c.structSet(m.struct, MK);
        c.localGet(M);
        c.localGet(B);
        c.structSet(m.struct, MK + 1);
        c.end();
      }
      c.localGet(B);
      c.return_();
      c.end();
      c.end();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localGet(MASK);
      c.i32And();
      c.localSet(IDX);
      c.br(0);
      c.end();
      // Every reachable path inside the loop exits via `return_` — the
      // loop's own (VOID) blocktype is what governs its contribution to
      // the surrounding stack at validation time, not a deeper analysis
      // of whether it truly falls through, so the function's declared
      // I32 result still needs satisfying right here. Same idiom as
      // unions.ts's dispatch() trailer.
      c.unreachable();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  /** %w.map.rebuildBuckets — (map, i32 newNbuckets) -> (). Fresh bucket
   * array, EMPTY-filled, every LIVE entry reinserted by its STORED key's
   * hash. The stored key is -0-normalized already (storage's own job) but
   * may still hold an arbitrary NaN payload (Node preserves it — file
   * header), so this still routes through emitHashKey's own NaN-sentinel
   * canonicalization rather than assuming the stored bits are hash-ready. */
  rebuildBuckets(m: MapInfo): number {
    return this.cached(`${m.key}:rebuildBuckets`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), I32], []), `%w.map.rebuildBuckets:${m.key}`);
      const c = new Code();
      const M = 0;
      const NB = 1;
      let n = 2;
      const NEWBUF = n++;
      const I = n++;
      const MASK = n++;
      const R = n++;
      const HASH = n++;
      const KL = n++;
      const locals: ValType[] = [this.nullableBuf(m.bucketsBufType), I32, I32, I32, I32, m.keyVal];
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

      c.localGet(NB);
      c.arrayNewDefault(m.bucketsBufType);
      c.localSet(NEWBUF);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(NB);
      c.i32GeS();
      c.brIf(1);
      c.localGet(NEWBUF);
      c.refAsNonNull();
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

      c.localGet(NB);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(MASK);
      c.i32Const(0);
      c.localSet(R);
      c.block();
      c.loop();
      c.localGet(R);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(R);
      c.arrayGetU(m.liveBufType);
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(R);
      c.arrayGet(m.keysBufType);
      c.localSet(KL);
      this.emitHashKey(c, m, KL, TMP, L, SI, ACC);
      c.localSet(HASH);
      c.localGet(HASH);
      c.localGet(MASK);
      c.i32And();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(NEWBUF);
      c.refAsNonNull();
      c.localGet(I);
      c.arrayGet(m.bucketsBufType);
      c.i32Const(EMPTY);
      c.i32Eq();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(MASK);
      c.i32And();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(NEWBUF);
      c.refAsNonNull();
      c.localGet(I);
      c.localGet(R);
      c.arraySet(m.bucketsBufType);
      c.end();
      c.localGet(R);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();

      c.localGet(M);
      c.localGet(NEWBUF);
      c.refAsNonNull();
      c.structSet(m.struct, BUCKETS);
      c.localGet(M);
      c.localGet(NB);
      c.structSet(m.struct, NBUCKETS);

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  /** %w.map.compact — (map) -> (). Drops tombstones, preserving insertion
   * order among survivors; only legal (and only ever called) when
   * iterDepth == 0. Rebuilds buckets at the CURRENT nbuckets afterward
   * (scr_map_compact's own contract) when one exists. */
  compact(m: MapInfo): number {
    return this.cached(`${m.key}:compact`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], []), `%w.map.compact:${m.key}`);
      const c = new Code();
      const M = 0;
      let n = 1;
      const R = n++;
      const W = n++;
      const N = n++;
      const locals: ValType[] = [I32, I32, I32];

      c.i32Const(0);
      c.localSet(W);
      c.i32Const(0);
      c.localSet(R);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(R);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(R);
      c.arrayGetU(m.liveBufType);
      c.ifVoid();
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(W);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(R);
      c.arrayGet(m.keysBufType);
      c.arraySet(m.keysBufType);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(W);
      c.localGet(M);
      c.structGet(m.struct, VALS);
      c.localGet(R);
      this.emitValRead(c, m);
      c.arraySet(m.valsBufType);
      c.localGet(M);
      c.structGet(m.struct, LIVE);
      c.localGet(W);
      c.i32Const(1);
      c.arraySet(m.liveBufType);
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.end();
      c.localGet(R);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.br(0);
      c.end();
      c.end();

      c.localGet(M);
      c.localGet(W);
      c.structSet(m.struct, NENTRIES);

      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(M);
      c.localGet(M);
      c.structGet(m.struct, NBUCKETS);
      c.call(this.rebuildBuckets(m));
      c.end();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    new_: (typeof mapTablePart)["new_"];
    find: (typeof mapTablePart)["find"];
    rebuildBuckets: (typeof mapTablePart)["rebuildBuckets"];
    compact: (typeof mapTablePart)["compact"];
  }
}
