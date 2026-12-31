/* DynBuilder part: the key index of a large entry table (GH #1416).
 *
 * A table of more than SHAPE_MAX_KEYS entries has no shape, so no inline
 * cache holds for it; a lookup by key in one goes through a hash index
 * instead of walking the entries. It serves both tables of an OBJ payload
 * (the entries and, with the object model, the hidden keys). A smaller
 * table is walked as ever and carries nothing.
 *
 * Where it lives. The index is a `$dynIndex <: $dynEntry` in the LAST slot
 * of the table's own buffer, so no object has a field for it. The one place
 * a table gets a new buffer (emitTableRoom) keeps that slot free in every
 * buffer of more than SHAPE_MAX_KEYS slots, and hands the index on. A
 * lookup never replaces a buffer, and no reader sees the slot: it is past
 * every length the table had in that buffer.
 *
 * What it holds: for each of the table's first `count` entries its key's
 * hash and its position, open-addressed (two words a slot: the hash, the
 * position + 1; 0 is a free slot). What the writers of a table owe it:
 *   - an append: nothing, the next lookup adds the new entries;
 *   - a value or an entry replaced under the same key (om/entries.ts
 *     setEntryAt, om/define.ts): nothing, the index holds no entry;
 *   - ANY other change (om/entries.ts removeAt and mainInsert):
 *     emitIndexDrop, which forgets everything.
 *
 * When it is built. Walks are counted by the entries they read past the
 * first WALK_FREE (a shorter walk costs less than hashing the key, so a
 * table read only there is never indexed), and the index is built once they
 * have read `wait` times the table's length since the last drop. Each drop of a built index doubles `wait`, up to
 * WAIT_MAX: a table that keeps losing entries between reads is walked, or
 * spends on indexes a small part of what it spends on walks.
 *
 * Every entry lies within MAX_PROBES slots of its hash's place. A table
 * with a key that finds no place there is walked from then on.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { SHAPE_MAX_KEYS } from "../shapes.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { ENTRY_KEY } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** `$dynIndex`'s fields, after `$dynEntry`'s two (both null): the slots
 * (null until built), the entries covered, the entries walked since the
 * last drop (WALK_FREE of each walk not counted), and the walks to wait
 * for (WAIT_EVER: walk for good). */
const IX_SLOTS = 2;
const IX_COUNT = 3;
const IX_WALKED = 4;
const IX_WAIT = 5;

const WAIT_FIRST = 4;
const WAIT_MAX = 64;
const WAIT_EVER = -1;
const MAX_PROBES = 128;
const WALK_FREE = 8;
/** Code units hashed at each end of a key longer than both. */
const HASH_END = 32;

export const dynKeyIndexPart = {
  ixSlotsRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.mb.arrayType(I32, true) };
  },

  indexT(): number {
    return this.mb.subStructType(
      "dyn:index",
      [
        { storage: this.deps.strRef(), mutable: false },
        { storage: this.dynRef(), mutable: true },
        { storage: this.ixSlotsRef(), mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
      ],
      this.entryT(),
    );
  },

  indexRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.indexT() };
  },

  entriesNullRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.entriesArrayType() };
  },

  /** Is the table whose length is in local `n` one that indexFind looks
   * keys up in? Leaves an i32. */
  pushIndexed(c: Code, n: number): void {
    c.localGet(n);
    c.i32Const(SHAPE_MAX_KEYS);
    c.i32GtU();
  },

  /** Before an append: with a table's holder pushed by `pushHolder` (its
   * entries in field `field` of struct `T`) and its length in local `n`,
   * gives it a buffer with room for one more. `buf` is a scratch local of
   * the nullable entries array. */
  emitTableRoom(c: Code, pushHolder: (c: Code) => void, T: number, field: number, n: number, buf: number): void {
    pushHolder(c);
    c.structGet(T, field);
    c.localTee(buf);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    // full, the index's slot not counted
    c.localGet(n);
    c.localGet(buf);
    c.arrayLen();
    c.i32Const(SHAPE_MAX_KEYS);
    c.i32GtU();
    c.i32Add();
    c.localGet(buf);
    c.arrayLen();
    c.i32GeU();
    c.end();
    c.ifVoid();
    pushHolder(c);
    c.localGet(buf);
    c.localGet(n);
    c.call(this.grownTable());
    c.structSet(T, field);
    c.end();
  },

  /** %w.dyn.grownTable(buffer, n) → a buffer twice as large (4 slots for
   * none) with the first n entries and the index. */
  grownTable(): number {
    return this.cached("grownTable", [this.entriesNullRef(), I32], [this.entriesNullRef()], (idx) => {
      const entries = this.entriesArrayType();
      const c = new Code();
      const LEN = 2;
      const NB = 3;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(4);
      c.arrayNewDefault(entries);
      c.return_();
      c.end();
      c.localGet(0);
      c.arrayLen();
      c.localTee(LEN);
      c.i32Const(2);
      c.i32Mul();
      c.arrayNewDefault(entries);
      c.localTee(NB);
      c.i32Const(0);
      c.localGet(0);
      c.i32Const(0);
      c.localGet(1);
      c.arrayCopy(entries, entries);
      c.localGet(LEN);
      c.i32Const(SHAPE_MAX_KEYS);
      c.i32GtU();
      c.ifVoid();
      c.localGet(NB);
      c.localGet(LEN);
      c.i32Const(2);
      c.i32Mul();
      c.i32Const(1);
      c.i32Sub();
      this.pushIndexSlot(c, 0);
      c.arraySet(entries);
      c.end();
      c.localGet(NB);
      this.mb.setBody(idx, [I32, this.entriesNullRef()], c.bytes());
    });
  },

  /** The last slot of the buffer in local `buf`: its index, or null. */
  pushIndexSlot(c: Code, buf: number): void {
    c.localGet(buf);
    c.localGet(buf);
    c.arrayLen();
    c.i32Const(1);
    c.i32Sub();
    c.arrayGet(this.entriesArrayType());
  },

  /** %w.dyn.keyHash(key) → i32. Not Map's string hash (assembler/keys/
   * hash-eq.ts keyStrHashFn), which reads the whole key: a walk tells keys
   * of different lengths apart without reading them, so for a very long key
   * that would cost more than the walk did. */
  keyHash(): number {
    const s = this.deps.strType();
    return this.cached("keyHash", [this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const F = 1;
      const L = 2;
      const I = 3;
      const H = 4;
      c.localGet(0);
      emitFlatCast(c, s);
      c.localTee(F);
      c.arrayLen();
      c.localTee(L);
      c.localSet(H);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeU();
      c.brIf(1);
      c.localGet(H);
      c.i32Const(31);
      c.i32Mul();
      c.localGet(F);
      c.localGet(I);
      c.arrayGetU(s);
      c.i32Add();
      c.localSet(H);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localTee(I);
      c.i32Const(HASH_END);
      c.i32Eq();
      c.localGet(L);
      c.i32Const(2 * HASH_END);
      c.i32GtU();
      c.i32And();
      c.ifVoid();
      c.localGet(L);
      c.i32Const(HASH_END);
      c.i32Sub();
      c.localSet(I);
      c.end();
      c.br(0);
      c.end();
      c.end();
      // spread: the slot is the hash's low bits
      c.localGet(H);
      c.localGet(H);
      c.i32Const(15);
      c.i32ShrU();
      c.i32Xor();
      c.i32Const(0x9e3779b1 | 0);
      c.i32Mul();
      c.localTee(H);
      c.localGet(H);
      c.i32Const(16);
      c.i32ShrU();
      c.i32Xor();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: s }, I32, I32, I32], c.bytes());
    });
  },

  /** Pushes the array of the slots in local `slots` and the place of word
   * `word` (0 the hash, 1 the position + 1) of slot local `i` in it. */
  pushSlot(c: Code, slots: number, i: number, word: 0 | 1): void {
    c.localGet(slots);
    c.localGet(i);
    c.i32Const(1);
    c.i32Shl();
    if (word === 1) {
      c.i32Const(1);
      c.i32Or();
    }
  },

  /** With a hash on the stack: into local `h`, and its slot into local `i`,
   * with the slots in local `slots`; no probe made yet (local `probes`). */
  emitFirstSlot(c: Code, slots: number, h: number, i: number, probes: number): void {
    c.localTee(h);
    this.pushSlotMask(c, slots);
    c.i32And();
    c.localSet(i);
    c.i32Const(0);
    c.localSet(probes);
  },

  /** Local `i` = the slot after it; leaves an i32: may it be probed? */
  emitNextSlot(c: Code, slots: number, i: number, probes: number): void {
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    this.pushSlotMask(c, slots);
    c.i32And();
    c.localSet(i);
    c.localGet(probes);
    c.i32Const(1);
    c.i32Add();
    c.localTee(probes);
    c.i32Const(MAX_PROBES);
    c.i32LtU();
  },

  /** The number of slots, a power of two, less one. */
  pushSlotMask(c: Code, slots: number): void {
    c.localGet(slots);
    c.arrayLen();
    c.i32Const(1);
    c.i32ShrU();
    c.i32Const(1);
    c.i32Sub();
  },

  /** %w.dyn.indexFind(buffer, n, key) → the key's position among the
   * buffer's first n entries (all there are, more than SHAPE_MAX_KEYS), or
   * -1. */
  indexFind(): number {
    return this.cached("indexFind", [this.entriesNullRef(), I32, this.deps.strRef()], [I32], (idx) => {
      const X = this.indexT();
      const entries = this.entriesArrayType();
      const c = new Code();
      const IX = 3;
      this.pushIndexSlot(c, 0);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      c.localGet(0);
      c.arrayLen();
      c.i32Const(1);
      c.i32Sub();
      c.refNull(this.deps.strType());
      c.refNull(this.dynT());
      c.refNull(this.mb.arrayType(I32, true));
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(WAIT_FIRST);
      c.structNew(X);
      c.arraySet(entries);
      c.end();
      this.pushIndexSlot(c, 0);
      c.refCast(X);
      c.localTee(IX);
      c.structGet(X, IX_SLOTS);
      c.refIsNull();
      c.ifVoid();
      // not built: walk, unless enough was walked already
      c.localGet(IX);
      c.structGet(X, IX_WAIT);
      c.i32Const(WAIT_EVER);
      c.i32Eq();
      c.localGet(IX);
      c.structGet(X, IX_WALKED);
      c.localGet(IX);
      c.structGet(X, IX_WAIT);
      c.localGet(1);
      c.i32Mul();
      c.i32LtU();
      c.i32Or();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.localGet(IX);
      c.call(this.indexWalk());
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(IX);
      c.call(this.indexCover());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.localGet(IX);
      c.call(this.indexWalk());
      c.return_();
      c.end();
      const SLOTS = 4;
      const H = 5;
      const I = 6;
      const PROBES = 7;
      const P = 8;
      c.localGet(IX);
      c.structGet(X, IX_SLOTS);
      c.localSet(SLOTS);
      c.localGet(2);
      c.call(this.keyHash());
      this.emitFirstSlot(c, SLOTS, H, I, PROBES);
      c.loop();
      this.pushSlot(c, SLOTS, I, 1);
      c.arrayGet(this.mb.arrayType(I32, true));
      c.localTee(P);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      this.pushSlot(c, SLOTS, I, 0);
      c.arrayGet(this.mb.arrayType(I32, true));
      c.localGet(H);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(P);
      c.i32Const(1);
      c.i32Sub();
      c.localTee(P);
      c.arrayGet(entries);
      c.structGet(this.entryT(), ENTRY_KEY);
      c.localGet(2);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(P);
      c.return_();
      c.end();
      c.end();
      this.emitNextSlot(c, SLOTS, I, PROBES);
      c.brIf(0);
      c.end();
      c.i32Const(-1);
      this.mb.setBody(idx, [this.indexRef(), this.ixSlotsRef(), I32, I32, I32, I32], c.bytes());
    });
  },

  /** %w.dyn.indexWalk(buffer, n, key, index) → indexFind's answer, by
   * reading the entries in order; the index counts them. */
  indexWalk(): number {
    const params = [this.entriesNullRef(), I32, this.deps.strRef(), this.indexRef()];
    return this.cached("indexWalk", params, [I32], (idx) => {
      const X = this.indexT();
      const c = new Code();
      const I = 4;
      const FOUND = 5;
      c.i32Const(-1);
      c.localSet(FOUND);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(1);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGet(this.entriesArrayType());
      c.structGet(this.entryT(), ENTRY_KEY);
      c.localGet(2);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(I);
      c.localSet(FOUND);
      c.br(2);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(WALK_FREE);
      c.i32GtU();
      c.ifVoid();
      c.localGet(3);
      c.localGet(3);
      c.structGet(X, IX_WALKED);
      c.localGet(I);
      c.i32Add();
      c.i32Const(WALK_FREE);
      c.i32Sub();
      c.structSet(X, IX_WALKED);
      c.end();
      c.localGet(FOUND);
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** %w.dyn.indexCover(buffer, n, index) → i32: makes the index cover all n
   * entries, starting it over when it has no slots or too few for this
   * buffer; 0 when a key found no place, and the table is walked for good. */
  indexCover(): number {
    return this.cached("indexCover", [this.entriesNullRef(), I32, this.indexRef()], [I32], (idx) => {
      const X = this.indexT();
      const ints = this.mb.arrayType(I32, true);
      const c = new Code();
      const SLOTS = 3;
      const P = 4;
      const H = 5;
      const I = 6;
      const PROBES = 7;
      c.localGet(2);
      c.structGet(X, IX_COUNT);
      c.localTee(P);
      c.localGet(1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(2);
      c.structGet(X, IX_SLOTS);
      c.localTee(SLOTS);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(SLOTS);
      c.arrayLen();
      c.localGet(0);
      c.arrayLen();
      c.i32Const(4);
      c.i32Mul();
      c.i32LtU();
      c.end();
      c.ifVoid();
      // two slots, of two words, or more for each place in the buffer
      c.localGet(2);
      c.i32Const(4);
      c.i32Const(32);
      c.localGet(0);
      c.arrayLen();
      c.i32Const(1);
      c.i32Sub();
      c.i32Clz();
      c.i32Sub();
      c.i32Shl();
      c.arrayNewDefault(ints);
      c.localTee(SLOTS);
      c.structSet(X, IX_SLOTS);
      c.i32Const(0);
      c.localSet(P);
      c.end();
      c.loop(); // each entry not covered yet
      c.localGet(0);
      c.localGet(P);
      c.arrayGet(this.entriesArrayType());
      c.structGet(this.entryT(), ENTRY_KEY);
      c.call(this.keyHash());
      this.emitFirstSlot(c, SLOTS, H, I, PROBES);
      c.block(); // $free
      c.loop();
      this.pushSlot(c, SLOTS, I, 1);
      c.arrayGet(ints);
      c.i32Eqz();
      c.brIf(1);
      this.emitNextSlot(c, SLOTS, I, PROBES);
      c.brIf(0);
      c.end();
      this.emitIndexForget(c, 2);
      c.localGet(2);
      c.i32Const(WAIT_EVER);
      c.structSet(X, IX_WAIT);
      c.i32Const(0);
      c.return_();
      c.end();
      this.pushSlot(c, SLOTS, I, 0);
      c.localGet(H);
      c.arraySet(ints);
      this.pushSlot(c, SLOTS, I, 1);
      c.localGet(P);
      c.i32Const(1);
      c.i32Add();
      c.localTee(P);
      c.arraySet(ints);
      c.localGet(P);
      c.localGet(1);
      c.i32LtU();
      c.brIf(0);
      c.end();
      c.localGet(2);
      c.localGet(1);
      c.structSet(X, IX_COUNT);
      c.i32Const(1);
      this.mb.setBody(idx, [this.ixSlotsRef(), I32, I32, I32, I32], c.bytes());
    });
  },

  /** The index in local `ix` covers nothing and has walked nothing. */
  emitIndexForget(c: Code, ix: number): void {
    const X = this.indexT();
    c.localGet(ix);
    c.refNull(this.mb.arrayType(I32, true));
    c.structSet(X, IX_SLOTS);
    c.localGet(ix);
    c.i32Const(0);
    c.structSet(X, IX_COUNT);
    c.localGet(ix);
    c.i32Const(0);
    c.structSet(X, IX_WALKED);
  },

  /** After a change of the buffer `pushBuf` pushes that is neither an
   * append nor a replacement under the same key. */
  emitIndexDrop(c: Code, pushBuf: (c: Code) => void): void {
    pushBuf(c);
    c.arrayLen();
    c.i32Const(SHAPE_MAX_KEYS);
    c.i32GtU();
    c.ifVoid();
    pushBuf(c);
    c.call(this.indexDrop());
    c.end();
  },

  /** %w.dyn.indexDrop(buffer): its index, if it has one, starts over, and
   * waits longer if it was built. */
  indexDrop(): number {
    return this.cached("indexDrop", [this.entriesNullRef()], [], (idx) => {
      const X = this.indexT();
      const c = new Code();
      const IX = 1;
      this.pushIndexSlot(c, 0);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.pushIndexSlot(c, 0);
      c.refCast(X);
      c.localTee(IX);
      c.structGet(X, IX_SLOTS);
      c.refIsNull();
      c.i32Eqz();
      c.localGet(IX);
      c.structGet(X, IX_WAIT);
      c.i32Const(WAIT_MAX);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      c.localGet(IX);
      c.localGet(IX);
      c.structGet(X, IX_WAIT);
      c.i32Const(2);
      c.i32Mul();
      c.structSet(X, IX_WAIT);
      c.end();
      this.emitIndexForget(c, IX);
      this.mb.setBody(idx, [this.indexRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    ixSlotsRef: (typeof dynKeyIndexPart)["ixSlotsRef"];
    indexT: (typeof dynKeyIndexPart)["indexT"];
    indexRef: (typeof dynKeyIndexPart)["indexRef"];
    entriesNullRef: (typeof dynKeyIndexPart)["entriesNullRef"];
    pushIndexed: (typeof dynKeyIndexPart)["pushIndexed"];
    emitTableRoom: (typeof dynKeyIndexPart)["emitTableRoom"];
    grownTable: (typeof dynKeyIndexPart)["grownTable"];
    pushIndexSlot: (typeof dynKeyIndexPart)["pushIndexSlot"];
    keyHash: (typeof dynKeyIndexPart)["keyHash"];
    pushSlot: (typeof dynKeyIndexPart)["pushSlot"];
    emitFirstSlot: (typeof dynKeyIndexPart)["emitFirstSlot"];
    emitNextSlot: (typeof dynKeyIndexPart)["emitNextSlot"];
    pushSlotMask: (typeof dynKeyIndexPart)["pushSlotMask"];
    indexFind: (typeof dynKeyIndexPart)["indexFind"];
    indexWalk: (typeof dynKeyIndexPart)["indexWalk"];
    indexCover: (typeof dynKeyIndexPart)["indexCover"];
    emitIndexForget: (typeof dynKeyIndexPart)["emitIndexForget"];
    emitIndexDrop: (typeof dynKeyIndexPart)["emitIndexDrop"];
    indexDrop: (typeof dynKeyIndexPart)["indexDrop"];
  }
}
