/* MapBuilder part: to and from arrays. A Set seeded from an array
 * (addAll), the live entries as an array (toArray), and the keys in
 * JS own-key order (keysJsOrder).
 *
 * Installed on MapBuilder.prototype by installPart (maps.ts). */
import { BUF, LEN } from "../vec/layout.js";
import { Code } from "../code.js";
import { emitFlat } from "../stringsb/flat.js";
import { F64, I32, type ValType } from "../module.js";
import { NENTRIES, NLIVE, KEYS, LIVE } from "./layout.js";
import type { MapBuilder, MapInfo } from "../maps.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const mapConvertPart = {
  /** %w.map.addAll — (map, srcVec) -> (). `new Set(values)`: add() every
   * element of one borrowed T[] in order — duplicates collapse (first
   * insertion position wins, SameValueZero), matching a plain source-
   * order loop of `set(map, elem, 0)` calls. `vecStruct` is
   * the seed array's OWN vector struct (arrays.ts's VecInfo shape, threaded
   * in by the caller rather than imported as a full VecInfo — maps.ts
   * stays decoupled from arrays.ts's BUILDER the way it stays decoupled
   * from IrType, but the vec struct's (LEN, BUF) FIELD LAYOUT is imported
   * directly from vec/layout.ts rather than assumed as bare 0/1 (review
   * MINOR-2 — a silent layout drift there would corrupt every read/write
   * here with no type error to catch it). The cache key folds in
   * `vecStruct`'s own type index (review MINOR-1): this function's BODY
   * bakes that index in via `structGet(vecStruct, ...)`, so two calls for
   * the same map-key with a DIFFERENT vec type must not share one cached
   * function — nothing distinguishes them today (a Set's seed element
   * kind always equals its own key kind), but the cache must not rely on
   * that staying true. The element read itself is the caller's
   * `readElem`, (buf, i) on the stack: arrays.ts's `emitVecRead` with class
   * "get" (GH #214), which reads packed storage unsigned (a boolean[]
   * seed) and an `any[]` seed's dyn slots through the dyn-array accessors,
   * where H1 maps a hole to `undefined` — `new Set([, 1])` holds
   * `undefined`. A str-kind element gets the same defensive `refAsNonNull`
   * vec/read.ts's own `emitElemRead` uses for ref-typed reads. */
  addAll(m: MapInfo, vecStruct: number, readElem: (c: Code) => void): number {
    return this.cached(`${m.key}:addAll:${vecStruct}`, () => {
      const vecRefT: ValType = { kind: "ref", nullable: true, typeIndex: vecStruct };
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m), vecRefT], []), `%w.map.addAll:${m.key}`);
      const c = new Code();
      const M = 0;
      const SRC = 1;
      let n = 2;
      const L = n++;
      const I = n++;
      const locals: ValType[] = [I32, I32];

      c.localGet(SRC);
      c.structGet(vecStruct, LEN);
      c.localSet(L);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.localGet(SRC);
      c.structGet(vecStruct, BUF);
      c.localGet(I);
      readElem(c);
      // (unit U, SEMANTICS.md S119: an undefined string element is a key)
      if (this.isRefKeyKind(m.keyKind, m) && m.keyKind !== "str" && m.keyKind !== "custom") c.refAsNonNull();
      // A string[] seed holds string VALUES; the key store is flat.
      if (m.keyKind === "str") emitFlat(c, this.deps.strType());
      c.f64Const(0);
      c.call(this.set(m));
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

  /** %w.map.toArray — (map) -> fresh elem vec, live entries in insertion
   * order. `[...set]`'s one runtime call. `vecStruct`/`vecBufType` are the
   * target array's OWN vector type (arrays.ts's VecInfo shape, threaded in
   * by the caller — see `addAll`'s note on the imported (LEN, BUF) layout
   * and the vecStruct-qualified cache key, both apply here too). Sized to
   * nlive up front (vec/write.ts's newLen shape: push the length twice, once
   * for the struct field and once consumed by arrayNewDefault) — nlive is
   * exactly the number of live rows the walk below writes, so the buffer
   * is never over- or under-sized. */
  toArray(m: MapInfo, vecStruct: number, vecBufType: number): number {
    return this.cached(`${m.key}:toArray:${vecStruct}`, () => {
      const vecRefT: ValType = { kind: "ref", nullable: true, typeIndex: vecStruct };
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], [vecRefT]), `%w.map.toArray:${m.key}`);
      const c = new Code();
      const M = 0;
      let n = 1;
      const OUT = n++;
      const R = n++;
      const N = n++;
      const W = n++;
      const locals: ValType[] = [this.nullableBuf(vecStruct), I32, I32, I32];

      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.arrayNewDefault(vecBufType);
      c.structNew(vecStruct);
      c.localSet(OUT);

      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(W);
      c.i32Const(0);
      c.localSet(R);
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
      c.localGet(OUT);
      c.refAsNonNull();
      c.structGet(vecStruct, BUF);
      c.localGet(W);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(R);
      c.arrayGet(m.keysBufType);
      c.arraySet(vecBufType);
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

      c.localGet(OUT);
      c.refAsNonNull();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },

  /** %w.map.keysJsOrder — (map) -> fresh string[] of the LIVE keys in JS
   * OWN-KEY order: canonical array-index keys ("0".."4294967294", the
   * idxKey predicate — dyn.ts's own, shared rather than reimplemented per
   * the increment-17 stage B house rule: ONE own-key-order classification
   * in the whole tier) ascending numerically FIRST, then the rest in
   * insertion order (scr_map_keys_js_order ported). Str-keyed maps only
   * — the record overflow store; a plain user Map never needs this (Map
   * iteration is always insertion order, JS never reorders it).
   *
   * Structurally an O(n^2) SELECTION scan — "repeatedly find the
   * smallest index-key strictly greater than the last one emitted" —
   * rather than an auxiliary sorted buffer, mirroring dyn.ts's own
   * objWalk OBJ arm exactly (which this shares idxKey with); the ONE
   * addition objWalk's dense/tombstone-free entries array never needed is
   * the LIVE gate on every candidate read here, since this map's dense
   * span can hold tombstones objWalk's never does. */
  keysJsOrder(m: MapInfo, vecStruct: number, vecBufType: number): number {
    if (m.keyKind !== "str") throw new Error(`wasm emitter bug: keysJsOrder on a non-string-keyed map ${m.key}`);
    return this.cached(`${m.key}:keysJsOrder:${vecStruct}`, () => {
      const vecRefT: ValType = { kind: "ref", nullable: true, typeIndex: vecStruct };
      const idx = this.mb.declareFunc(this.mb.funcType([this.mapRef(m)], [vecRefT]), `%w.map.keysJsOrder:${m.key}`);
      const c = new Code();
      const M = 0;
      const OUT = 1;
      const N = 2; // i32 dense entry count (NENTRIES)
      const W = 3; // i32 output write cursor
      const I = 4; // i32 scan cursor
      const BEST = 5; // i32 best candidate's dense index, -1 = none yet
      const BESTV = 6; // f64 best candidate's idxKey() value
      const LAST = 7; // f64 last-emitted idxKey() value
      const IV = 8; // f64 scratch: idxKey() of the current candidate
      const locals: ValType[] = [this.nullableBuf(vecStruct), I32, I32, I32, I32, F64, F64, F64];

      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.localGet(M);
      c.structGet(m.struct, NLIVE);
      c.arrayNewDefault(vecBufType);
      c.structNew(vecStruct);
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(W);
      c.localGet(M);
      c.structGet(m.struct, NENTRIES);
      c.localSet(N);

      // Pass 1: canonical-index keys, ascending.
      c.f64Const(-1);
      c.localSet(LAST);
      c.block();
      c.loop();
      c.i32Const(-1);
      c.localSet(BEST);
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
      c.structGet(m.struct, KEYS);
      c.localGet(I);
      c.arrayGet(m.keysBufType);
      c.call(this.deps.idxKey());
      c.localTee(IV);
      c.localGet(LAST);
      c.f64Gt();
      c.ifVoid();
      // `BEST < 0 || IV < BESTV` — BESTV is only meaningful once BEST is
      // set, so the two tests nest rather than combine via i32Or (no
      // memory read on either side here, but nesting mirrors objWalk's
      // own structure exactly, which this is a direct port of).
      c.localGet(BEST);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(IV);
      c.localGet(BESTV);
      c.f64Lt();
      c.end();
      c.ifVoid();
      c.localGet(I);
      c.localSet(BEST);
      c.localGet(IV);
      c.localSet(BESTV);
      c.end();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(BEST);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(BESTV);
      c.localSet(LAST);
      c.localGet(OUT);
      c.refAsNonNull();
      c.structGet(vecStruct, BUF);
      c.localGet(W);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(BEST);
      c.arrayGet(m.keysBufType);
      c.arraySet(vecBufType);
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.br(0);
      c.end();
      c.end();

      // Pass 2: everything else, insertion order.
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
      c.structGet(m.struct, KEYS);
      c.localGet(I);
      c.arrayGet(m.keysBufType);
      c.call(this.deps.idxKey());
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(OUT);
      c.refAsNonNull();
      c.structGet(vecStruct, BUF);
      c.localGet(W);
      c.localGet(M);
      c.structGet(m.struct, KEYS);
      c.localGet(I);
      c.arrayGet(m.keysBufType);
      c.arraySet(vecBufType);
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(OUT);
      c.refAsNonNull();

      this.mb.setBody(idx, locals, c.bytes());
      return idx;
    });
  },
} satisfies ThisType<MapBuilder> & PartMethods;

declare module "../maps.js" {
  interface MapBuilder {
    addAll: (typeof mapConvertPart)["addAll"];
    toArray: (typeof mapConvertPart)["toArray"];
    keysJsOrder: (typeof mapConvertPart)["keysJsOrder"];
  }
}
