/* ObjModel part: the own-entry tables. Lookup of an own key in the
 * enumerable and hidden tables, an entry's read, replacement and
 * flags, and the writers: the hidden-table push, the positional
 * insert into the main table, the append and the removal.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { ENTRY_KEY, OBJ_ENTRIES, OBJ_LEN } from "../dynb/layout.js";
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { F_RO, MARK_SHIFT } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omEntriesPart = {
  /* ── own-entry lookup ────────────────────────────────────────────────── */

  /** %w.om.ownIdx(obj, key) → i32: >= 0 the main-table index, <= -2 the
   * hidden-table index as -(i + 2), -1 absent. */
  ownIdx(): number {
    const objT = this.d.objT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    const L = this.d.objLinkedT();
    return this.fn("ownIdx", [this.d.objRef(), this.strRef()], [I32], [I32, this.linkedRef(), I32], (c) => {
      const I = 2;
      const LO = 3;
      // the store's reserved-key check (dyn.ts storeKeyGuard)
      this.d.storeKeyGuard(c, (x) => x.localGet(1));
      // a large table answers through its index (dynb/key-index.ts)
      const N = 4;
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      this.d.pushIndexed(c, N);
      c.ifVoid();
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(N);
      c.localGet(1);
      c.call(this.d.indexFind());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(I);
      c.return_();
      c.end();
      c.else_();
      this.forI(c, I, (x) => x.localGet(N), () => {
        c.localGet(0);
        c.structGet(objT, OBJ_ENTRIES);
        c.localGet(I);
        c.arrayGet(entries);
        c.structGet(entryT, ENTRY_KEY);
        c.localGet(1);
        c.call(this.k.deps.strEq());
        c.ifVoid();
        c.localGet(I);
        c.return_();
        c.end();
      });
      c.end();
      c.localGet(0);
      c.refTest(L);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.localGet(0);
      c.refCast(L);
      c.localTee(LO);
      c.structGet(L, this.d.olProto() + 2);
      c.localSet(N);
      this.d.pushIndexed(c, N);
      c.ifVoid();
      c.localGet(LO);
      c.structGet(L, this.d.olProto() + 1);
      c.localGet(N);
      c.localGet(1);
      c.call(this.d.indexFind());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(-2);
      c.localGet(I);
      c.i32Sub();
      c.return_();
      c.end();
      c.else_();
      this.forI(c, I, (x) => x.localGet(N), () => {
        c.localGet(LO);
        c.structGet(L, this.d.olProto() + 1);
        c.localGet(I);
        c.arrayGet(entries);
        c.structGet(entryT, ENTRY_KEY);
        c.localGet(1);
        c.call(this.k.deps.strEq());
        c.ifVoid();
        c.i32Const(-2);
        c.localGet(I);
        c.i32Sub();
        c.return_();
        c.end();
      });
      c.end();
      c.i32Const(-1);
    });
  },

  /** The entry at code `idx` (ownIdx's answer, not -1) of obj. */
  pushEntryAt(c: Code, obj: number, idx: number): void {
    const objT = this.d.objT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    c.localGet(idx);
    c.i32Const(0);
    c.i32GeS();
    c.ifResult(this.d.entryRef());
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(idx);
    c.arrayGet(entries);
    c.else_();
    c.localGet(obj);
    c.refCast(L);
    c.structGet(L, this.d.olProto() + 1);
    c.i32Const(-2);
    c.localGet(idx);
    c.i32Sub();
    c.arrayGet(entries);
    c.end();
  },

  /** Replace the entry at code `idx` by the entry the caller pushes. */
  setEntryAt(c: Code, obj: number, idx: number, pushEntry: (c: Code) => void): void {
    const objT = this.d.objT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    // U8b: an attributed (or replaced) entry ends the shape's promise.
    this.d.shapes.drop(c, (x) => x.localGet(obj));
    c.localGet(idx);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(idx);
    pushEntry(c);
    c.arraySet(entries);
    c.else_();
    c.localGet(obj);
    c.refCast(L);
    c.structGet(L, this.d.olProto() + 1);
    c.i32Const(-2);
    c.localGet(idx);
    c.i32Sub();
    pushEntry(c);
    c.arraySet(entries);
    c.end();
  },

  /** %w.om.ownEntry(obj, key) → the own entry (either table) or null. */
  ownEntry(): number {
    return this.fn("ownEntry", [this.d.objRef(), this.strRef()], [this.d.entryRef()], [I32], (c) => {
      const IDX = 2;
      c.localGet(0);
      c.localGet(1);
      c.call(this.ownIdx());
      c.localTee(IDX);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.refNull(this.d.entryT());
      c.return_();
      c.end();
      this.pushEntryAt(c, 0, IDX);
    });
  },

  /** %w.om.replaceData(obj, key, value, ro): obj's own entry `key` (it
   * must exist) becomes a data entry holding `value`, read-only when `ro`,
   * keeping its table, position and other flags (non-configurable,
   * hidden). For a property the program sees as a writable data property
   * though it is held as something else (SEMANTICS.md S155: the builtin
   * console), so ValidateAndApply's checks over what it holds do not
   * apply; the caller has made Node's. */
  replaceData(): number {
    return this.fn("replaceData", [this.d.objRef(), this.strRef(), this.d.dynRef(), I32], [], [I32, I32], (c) => {
      const IDX = 4;
      const NF = 5;
      c.localGet(0);
      c.localGet(1);
      c.call(this.ownIdx());
      c.localSet(IDX);
      this.pushEntryAt(c, 0, IDX);
      this.entryFlags(c);
      c.i32Const(~F_RO);
      c.i32And();
      c.i32Const(F_RO);
      c.i32Const(0);
      c.localGet(3);
      c.select();
      c.i32Or();
      c.localSet(NF);
      this.setEntryAt(c, 0, IDX, (x) => this.pushNewEntry(x, 1, (y) => y.localGet(2), NF));
    });
  },

  /** With an entry on the stack: its flags (0 for a plain entry). */
  entryFlags(c: Code): void {
    c.call(
      this.fn("entryFlags", [this.d.entryRef()], [I32], [], (x) => {
        x.localGet(0);
        x.refTest(this.entryAT());
        x.ifResult(I32);
        x.localGet(0);
        x.refCast(this.entryAT());
        x.structGet(this.entryAT(), 2);
        x.else_();
        x.i32Const(0);
        x.end();
      }),
    );
  },

  /** A fresh entry (key, value, flags): plain when flags is 0. */
  pushNewEntry(c: Code, key: number, value: (c: Code) => void, flags: number): void {
    c.localGet(flags);
    c.ifResult(this.d.entryRef());
    c.localGet(key);
    value(c);
    c.localGet(flags);
    c.structNew(this.entryAT());
    c.else_();
    c.localGet(key);
    value(c);
    c.structNew(this.d.entryT());
    c.end();
  },

  /** Appends a hidden entry with `flags` to the linked object in local
   * `t`, for a property that existed before the program ran: its place in
   * creation order (the flags' mark, 0) is before every main entry. */
  pushHidden(c: Code, t: number, pushKey: (c: Code) => void, pushValue: (c: Code) => void, flags: number): void {
    c.localGet(t);
    c.refCast(this.d.objLinkedT());
    pushKey(c);
    pushValue(c);
    c.i32Const(flags);
    c.structNew(this.entryAT());
    c.call(this.hiddenPush());
  },

  /** %w.om.hiddenPush(lobj, entry) — append to the hidden table. */
  hiddenPush(): number {
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    return this.fn("hiddenPush", [this.linkedRef(), this.d.entryRef()], [], [I32, this.entriesRef()], (c) => {
      const N = 2;
      const NB = 3;
      this.d.storeKeyGuard(c, (x) => {
        x.localGet(1);
        x.structGet(this.d.entryT(), ENTRY_KEY);
      });
      // U8b: a shaped object has no hidden key.
      this.d.shapes.drop(c, (x) => x.localGet(0));
      c.localGet(0);
      c.structGet(L, this.d.olProto() + 2);
      c.localSet(N);
      this.d.emitTableRoom(c, (x) => x.localGet(0), L, this.d.olProto() + 1, N, NB);
      c.localGet(0);
      c.structGet(L, this.d.olProto() + 1);
      c.localGet(N);
      c.localGet(1);
      c.arraySet(entries);
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(L, this.d.olProto() + 2);
    });
  },

  /** %w.om.mainInsert(obj, at, entry) — insert into the main table at
   * position `at` (shifting later entries; hidden markers past it move). */
  mainInsert(): number {
    const objT = this.d.objT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    return this.fn("mainInsert", [this.d.objRef(), I32, this.d.entryRef(), I32], [], [I32, I32, this.d.entryRef()], (c) => {
      // params: obj, at, entry, selfHidden (the hidden index the entry
      // leaves, -1 for none; markers equal to `at` after it shift too)
      const N = 4;
      const I = 5;
      const E = 6;
      // Append (objPut grows the table), then rotate into place.
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.localGet(0);
      c.localGet(2);
      c.structGet(entryT, ENTRY_KEY);
      c.globalGet(this.d.undefinedGlobal());
      c.call(this.appendFn());
      // U8b: the rotation below reorders the table against its shape.
      this.d.shapes.drop(c, (x) => x.localGet(0));
      // entries[at+1..N] = entries[at..N-1]; entries[at] = entry
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(1);
      c.i32Const(1);
      c.i32Add();
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(1);
      c.localGet(N);
      c.localGet(1);
      c.i32Sub();
      c.arrayCopy(entries, entries);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(1);
      c.localGet(2);
      c.arraySet(entries);
      this.d.emitIndexDrop(c, (x) => { x.localGet(0); x.structGet(objT, OBJ_ENTRIES); });
      // Hidden markers at or past `at` move one along (those equal to it
      // and before the entry's own former hidden slot stay put).
      c.localGet(0);
      c.refTest(L);
      c.ifVoid();
      this.forI(c, I, (x) => { x.localGet(0); x.refCast(L); x.structGet(L, this.d.olProto() + 2); }, () => {
        c.localGet(0);
        c.refCast(L);
        c.structGet(L, this.d.olProto() + 1);
        c.localGet(I);
        c.arrayGet(entries);
        c.localTee(E);
        c.refTest(this.entryAT());
        c.ifVoid();
        c.localGet(E);
        c.refCast(this.entryAT());
        c.structGet(this.entryAT(), 2);
        c.i32Const(MARK_SHIFT);
        c.i32ShrU();
        c.localGet(1);
        c.i32GtS();
        c.localGet(E);
        c.refCast(this.entryAT());
        c.structGet(this.entryAT(), 2);
        c.i32Const(MARK_SHIFT);
        c.i32ShrU();
        c.localGet(1);
        c.i32Eq();
        c.localGet(I);
        c.localGet(3);
        c.i32GtS();
        c.localGet(3);
        c.i32Const(0);
        c.i32GeS();
        c.i32And();
        c.i32And();
        c.i32Or();
        c.ifVoid();
        c.localGet(E);
        c.refCast(this.entryAT());
        c.localGet(E);
        c.refCast(this.entryAT());
        c.structGet(this.entryAT(), 2);
        c.i32Const(1 << MARK_SHIFT);
        c.i32Add();
        c.structSet(this.entryAT(), 2);
        c.end();
        c.end();
      });
      c.end();
    });
  },

  /** objPut's append path, as a function: (obj, key, value). Appends even
   * when the key exists (callers ensured it does not). */
  appendFn(): number {
    return this.d.objAppend();
  },

  /** %w.om.removeAt(obj, idx) — remove the own entry at code idx. */
  removeAt(): number {
    const objT = this.d.objT();
    const L = this.d.objLinkedT();
    const entries = this.d.entriesArrayType();
    return this.fn("removeAt", [this.d.objRef(), I32], [], [I32, I32, this.d.entryRef(), I32, this.d.shapes.shapeRef()], (c) => {
      const N = 2;
      const I = 3;
      const E = 4;
      const H = 5;
      const SH = 6;
      c.localGet(1);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      // U8b: the last-added key rolls the shape back; any other drops it.
      this.d.shapes.emitRemove(c, 0, 1, SH);
      this.d.emitIndexDrop(c, (x) => { x.localGet(0); x.structGet(objT, OBJ_ENTRIES); });
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(1);
      c.i32Const(1);
      c.i32Add();
      c.localGet(N);
      c.localGet(1);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.arrayCopy(entries, entries);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.refNull(this.d.entryT());
      c.arraySet(entries);
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(objT, OBJ_LEN);
      // Hidden markers past the removed position move back one.
      c.localGet(0);
      c.refTest(L);
      c.ifVoid();
      this.forI(c, I, (x) => { x.localGet(0); x.refCast(L); x.structGet(L, this.d.olProto() + 2); }, () => {
        c.localGet(0);
        c.refCast(L);
        c.structGet(L, this.d.olProto() + 1);
        c.localGet(I);
        c.arrayGet(entries);
        c.localTee(E);
        c.refCast(this.entryAT());
        c.structGet(this.entryAT(), 2);
        c.i32Const(MARK_SHIFT);
        c.i32ShrU();
        c.localGet(1);
        c.i32GtS();
        c.ifVoid();
        c.localGet(E);
        c.refCast(this.entryAT());
        c.localGet(E);
        c.refCast(this.entryAT());
        c.structGet(this.entryAT(), 2);
        c.i32Const(1 << MARK_SHIFT);
        c.i32Sub();
        c.structSet(this.entryAT(), 2);
        c.end();
      });
      c.end();
      c.return_();
      c.end();
      // Hidden: shift down. No shape or epoch work (shapes.ts emitRemove
      // says why).
      c.i32Const(-2);
      c.localGet(1);
      c.i32Sub();
      c.localSet(H);
      this.d.emitIndexDrop(c, (x) => { x.localGet(0); x.refCast(L); x.structGet(L, this.d.olProto() + 1); });
      c.localGet(0);
      c.refCast(L);
      c.structGet(L, this.d.olProto() + 2);
      c.localSet(N);
      c.localGet(0);
      c.refCast(L);
      c.structGet(L, this.d.olProto() + 1);
      c.localGet(H);
      c.localGet(0);
      c.refCast(L);
      c.structGet(L, this.d.olProto() + 1);
      c.localGet(H);
      c.i32Const(1);
      c.i32Add();
      c.localGet(N);
      c.localGet(H);
      c.i32Sub();
      c.i32Const(1);
      c.i32Sub();
      c.arrayCopy(entries, entries);
      c.localGet(0);
      c.refCast(L);
      c.structGet(L, this.d.olProto() + 1);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.refNull(this.d.entryT());
      c.arraySet(entries);
      c.localGet(0);
      c.refCast(L);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(L, this.d.olProto() + 2);
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    ownIdx: (typeof omEntriesPart)["ownIdx"];
    pushEntryAt: (typeof omEntriesPart)["pushEntryAt"];
    setEntryAt: (typeof omEntriesPart)["setEntryAt"];
    ownEntry: (typeof omEntriesPart)["ownEntry"];
    replaceData: (typeof omEntriesPart)["replaceData"];
    entryFlags: (typeof omEntriesPart)["entryFlags"];
    pushNewEntry: (typeof omEntriesPart)["pushNewEntry"];
    pushHidden: (typeof omEntriesPart)["pushHidden"];
    hiddenPush: (typeof omEntriesPart)["hiddenPush"];
    mainInsert: (typeof omEntriesPart)["mainInsert"];
    appendFn: (typeof omEntriesPart)["appendFn"];
    removeAt: (typeof omEntriesPart)["removeAt"];
  }
}
