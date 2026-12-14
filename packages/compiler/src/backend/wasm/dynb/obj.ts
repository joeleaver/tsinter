/* DynBuilder part: the OBJ payload: its entry and object types, the
 * object model's base fields, the box and its payload, and member reads
 * and writes over the entry table.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32, type FieldType, type ValType } from "../module.js";
import {
  DK,
  DYN_REF,
  ENTRY_KEY,
  ENTRY_VALUE,
  OBJ_LEN,
  OBJ_ENTRIES,
  OBJ_PROTO_PLAIN,
  OBJ_PROTO_NULL,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynObjPart = {
  /* ── the OBJ payload ────────────────────────────────────────────────── */

  /** One OBJ member: `{ key, value }` — the key immutable, the value not
   * (obj_put replaces in place). */
  entryT(): number {
    this.entryType ??= this.mb.openStructType("dyn:entry", [
      { storage: this.deps.strRef(), mutable: false },
      { storage: this.dynRef(), mutable: true },
    ]);
    return this.entryType;
  },

  entryRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.entryT() };
  },

  /** The OBJ payload: a flat entry table with a LINEAR SCAN, which is
   * exactly what the C runtime does (`scr_dyn_obj_get` is a memcmp walk —
   * the dyn path has no hashmap and no shape cache, and porting one here
   * would be a different data structure answering different questions
   * about iteration order). */
  objT(): number {
    if (this.objType !== null) return this.objType;
    this.objType = this.mb.openStructType("dyn:obj", this.objBaseFields());
    return this.objType;
  },

  /** `$dynObj`'s fields, which every payload subtype repeats first: len,
   * entries, the prototype code, the identity-hash slot where the module
   * has one (OBJ_IDH), U8b's shape (objShapeField, shapes.ts) and, where
   * prototype links exist, U8d's prototype root (objProotField,
   * proto-ic.ts). */
  objBaseFields(): FieldType[] {
    return [
      { storage: I32, mutable: true },
      { storage: { kind: "ref", nullable: true, typeIndex: this.entriesArrayTypeRaw() }, mutable: true },
      { storage: I32, mutable: false },
      ...(this.deps.idSlot === true ? [{ storage: I32, mutable: true } as FieldType] : []),
      { storage: this.shapes.shapeRef(), mutable: true },
      ...(this.protoLinkLive ? [{ storage: this.shapes.shapeRef(), mutable: true } as FieldType] : []),
    ];
  },

  /** The entries array type, minted before `$dynObj` itself (its fields
   * name it). */
  entriesArrayTypeRaw(): number {
    this.objEntriesType ??= this.mb.arrayType(this.entryRef(), true);
    return this.objEntriesType;
  },

  /** The number of `$dynObj` fields; a subtype's own fields follow them. */
  objBaseCount(): number {
    return this.objShapeField() + (this.protoLinkLive ? 2 : 1);
  },

  /** U8b: the `shape` field of every OBJ payload (shapes.ts). */
  objShapeField(): number {
    return this.deps.idSlot === true ? 4 : 3;
  },

  /** U8d: the `proot` field of every OBJ payload where prototype links
   * exist: null until the object becomes a prototype, then the root shape
   * of the objects it is the prototype of (proto-ic.ts). */
  objProotField(): number {
    if (!this.protoLinkLive) throw new Error("objProotField: no prototype links in this module");
    return this.objShapeField() + 1;
  },

  /** Pushes a fresh payload's `$dynObj` fields: no entries, prototype code
   * `proto`, identity hash 0, the shape `pushShape` pushes, and (where
   * links exist) no prototype root yet. */
  pushObjBaseWith(c: Code, proto: number, pushShape: (c: Code) => void): void {
    c.i32Const(0);
    c.refNull(this.entriesArrayType());
    c.i32Const(proto);
    if (this.deps.idSlot === true) c.i32Const(0); // OBJ_IDH
    pushShape(c);
    if (this.protoLinkLive) c.refNull(this.shapes.shapeT());
  },

  /** pushObjBaseWith with the shape of a fresh unlinked payload: its
   * prototype code's root when `shaped` (a plain object), else null
   * (dictionary mode: the exotic payloads). */
  pushObjBase(c: Code, proto: number, shaped: boolean): void {
    this.pushObjBaseWith(c, proto, (x) => this.shapes.pushInitial(x, shaped, proto));
  },

  /** The builder internals shapes.ts and ic-read.ts emit with. */
  shapesKit() {
    return {
      mb: this.mb,
      deps: this.deps,
      cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number => this.cached(name, params, results, build),
    };
  },

  /** The field index of a URL / RegExp OBJ payload's own slot (after the
   * `$dynObj` fields). */
  objPayloadSlot(): number {
    return this.objBaseCount();
  },

  objRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.objT() };
  },

  /** The OBJ payload's entries-array type index — public because the
   * width-CAPTURE walkers (assembler/dyn/'s dynCheck/dynMatch/dynFrom record
   * arms) iterate a source object's RAW entries directly (storage/
   * insertion order, not objWalk's own-key-order transform), the same way
   * emitter.ts already pokes UnionBuilder's base struct fields directly. */
  entriesArrayType(): number {
    this.objT();
    return this.entriesArrayTypeRaw();
  },

  /** A fresh empty OBJ payload (C's `scr_dyn_new_obj` /
   * `scr_dyn_new_obj_null_proto`): len 0, no buffer yet — obj_put
   * allocates the first one, matching C's `cap ? cap * 2 : 4`. */
  pushNewObj(c: Code, proto: boolean | number, shaped = true): void {
    const code = typeof proto === "number" ? proto : proto ? OBJ_PROTO_NULL : OBJ_PROTO_PLAIN;
    // U8b: a plain object starts at the root shape; a container stand-in
    // (codes 2-4) never takes one (keyGet answers it through its arms).
    this.pushObjBase(c, code, shaped && code <= OBJ_PROTO_NULL);
    if (this.objModelLive) {
      // Units U3 + U4: every object can take attributes and a prototype.
      c.refNull(this.dynT());
      this.pushOmTail(c);
      c.structNew(this.objLinkedT());
      return;
    }
    c.structNew(this.objT());
  },

  /** Wrap an OBJ payload the caller pushes into an OBJ box. */
  boxObj(c: Code, pushObj: (c: Code) => void): void {
    c.i32Const(DK.OBJ);
    c.f64Const(0);
    pushObj(c);
    c.structNew(this.dynT());
  },

  /** From a `$dyn` the caller pushes, its OBJ payload. */
  objPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    if (this.viewsLive) {
      // Unit H: a view's payload is a snapshot of its static value.
      c.call(this.objOf());
      return;
    }
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.objT());
  },

  /** %w.vec.push1:dyn — the ARR builders' append. */
  arrPush(): number {
    return this.deps.arrPush();
  },

  /** %w.dyn.objGet(obj, key) → the member, or NULL when absent — the
   * linear scan of `scr_dyn_obj_get`. A null answer is what the record
   * walkers test for (C's `if (!m)`), and kindName renders it
   * "undefined", so a missing member reports exactly like a present
   * undefined one. In a module that can build an island accessor (unit
   * A2), a member that is an accessor cell refuses by name here — this is
   * the reader the option records, the error encoding and the typed
   * conversions share, none of which can run a getter; the readers that
   * can go through `objGetRaw`. */
  objGet(): number {
    return this.cached("objGet", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const acc = this.deps.accessors;
      if (acc !== undefined) {
        const c = new Code();
        const V = 2;
        c.localGet(0);
        c.localGet(1);
        c.call(this.objGetRaw());
        c.localTee(V);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(V);
        this.isAccessorCell(c);
        c.ifVoid();
        acc.refuse(c);
        c.unreachable();
        c.end();
        c.end();
        c.localGet(V);
        this.mb.setBody(idx, [this.dynRef()], c.bytes());
        return;
      }
      this.emitObjGetBody(idx);
    });
  },

  emitObjGetBody(idx: number): void {
    if (this.objModelLive) {
      // Units U3 + U4: an own key lives in either table.
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.om.ownEntry());
      c.localTee(2);
      c.refIsNull();
      c.ifResult(this.dynRef());
      c.refNull(this.dynT());
      c.else_();
      c.localGet(2);
      c.structGet(this.entryT(), ENTRY_VALUE);
      c.end();
      this.mb.setBody(idx, [this.entryRef()], c.bytes());
      return;
    }
    {
      const objT = this.objT();
      const entries = this.entriesArrayType();
      const entryT = this.entryT();
      const c = new Code();
      const I = 2;
      const N = 3;
      const E = 4;
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.refNull(this.dynT());
      this.mb.setBody(idx, [I32, I32, this.entryRef()], c.bytes());
    }
  },

  /** %w.dyn.objPut(obj, key, value) — `scr_dyn_obj_put` ported, LATER
   * DUPLICATES WIN: an existing key has its VALUE replaced in place and
   * the surviving entry keeps its ORIGINAL key string (C frees the new
   * key buffer and leaves `e->key` alone; we simply never store the new
   * one). Otherwise the entry appends, growing `cap ? cap * 2 : 4`. */
  objPut(): number {
    if (this.objModelLive) {
      return this.cached("objPut", [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
        // Units U3 + U4: an existing key (either table) keeps its entry.
        const c = new Code();
        c.localGet(0);
        c.localGet(1);
        c.call(this.om.ownEntry());
        c.localTee(3);
        c.refIsNull();
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(this.objAppend());
        c.else_();
        this.shapes.emitReplace(c, 0, 2);
        c.localGet(3);
        c.localGet(2);
        c.structSet(this.entryT(), ENTRY_VALUE);
        c.end();
        this.mb.setBody(idx, [this.entryRef()], c.bytes());
      });
    }
    return this.objPutBody("objPut", true);
  },

  /** %w.dyn.objAppend(obj, key, value) — objPut's append alone (the key is
   * known absent). */
  objAppend(): number {
    return this.objPutBody("objAppend", false);
  },

  objPutBody(name: string, scan: boolean): number {
    return this.cached(name, [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const objT = this.objT();
      const entries = this.entriesArrayType();
      const entryT = this.entryT();
      const c = new Code();
      const I = 3;
      const N = 4;
      const E = 5;
      const NB = 6;
      const SH = 7;
      // the store's reserved-key check (storeKeyGuard)
      this.storeKeyGuard(c, (x) => x.localGet(1));
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      if (scan) {
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      // Replace the VALUE; the entry keeps the key it was created with.
      this.shapes.emitReplace(c, 0, 2);
      c.localGet(E);
      c.localGet(2);
      c.structSet(entryT, ENTRY_VALUE);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      }
      // U8b: the shape walks to the key's child (or drops to dictionary
      // mode), and a shaped append stores the child's canonical key.
      this.shapes.emitAppend(c, 0, 1, 2, SH);
      this.emitEntryPush(c, 0, N, 1, 2, NB);
      this.mb.setBody(
        idx,
        [I32, I32, this.entryRef(), { kind: "ref", nullable: true, typeIndex: entries }, this.shapes.shapeRef()],
        c.bytes(),
      );
    });
  },

  /** The append of objPutBody, for a key known absent and the shape
   * already walked: with the payload in local `obj`, its length in local
   * `n`, the key in local `key` and the value in local `value`, grows the
   * table when it is full (C's `cap ? cap * 2 : 4`) and stores the entry
   * at `n`. `nb` is a scratch local of the nullable entries array. Shared
   * with the U8c append cache (ic-write.ts), so both grow alike. */
  emitEntryPush(c: Code, obj: number, n: number, key: number, value: number, nb: number): void {
    const objT = this.objT();
    const entries = this.entriesArrayType();
    const entryT = this.entryT();
    // Append. Capacity is the buffer's length; C starts at 4 and
    // doubles, and a null buffer is the "no capacity yet" state.
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(1); // no buffer yet — C's `cap == 0`
    c.else_();
    c.localGet(n);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.arrayLen();
    c.i32GeU();
    c.end();
    c.ifVoid();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(4);
    c.else_();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.arrayLen();
    c.i32Const(2);
    c.i32Mul();
    c.end();
    c.arrayNewDefault(entries);
    c.localSet(nb);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(nb);
    c.i32Const(0);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.i32Const(0);
    c.localGet(n);
    c.arrayCopy(entries, entries);
    c.end();
    c.localGet(obj);
    c.localGet(nb);
    c.structSet(objT, OBJ_ENTRIES);
    c.end();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(n);
    c.localGet(key);
    c.localGet(value);
    c.structNew(entryT);
    c.arraySet(entries);
    c.localGet(obj);
    c.localGet(n);
    c.i32Const(1);
    c.i32Add();
    c.structSet(objT, OBJ_LEN);
    // U8d: a new key on a prototype moves the prototype epoch.
    this.protoIc.emitBump(c, (x) => x.localGet(obj));
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    entryT: (typeof dynObjPart)["entryT"];
    entryRef: (typeof dynObjPart)["entryRef"];
    objT: (typeof dynObjPart)["objT"];
    objBaseFields: (typeof dynObjPart)["objBaseFields"];
    entriesArrayTypeRaw: (typeof dynObjPart)["entriesArrayTypeRaw"];
    objBaseCount: (typeof dynObjPart)["objBaseCount"];
    objShapeField: (typeof dynObjPart)["objShapeField"];
    objProotField: (typeof dynObjPart)["objProotField"];
    pushObjBaseWith: (typeof dynObjPart)["pushObjBaseWith"];
    pushObjBase: (typeof dynObjPart)["pushObjBase"];
    shapesKit: (typeof dynObjPart)["shapesKit"];
    objPayloadSlot: (typeof dynObjPart)["objPayloadSlot"];
    objRef: (typeof dynObjPart)["objRef"];
    entriesArrayType: (typeof dynObjPart)["entriesArrayType"];
    pushNewObj: (typeof dynObjPart)["pushNewObj"];
    boxObj: (typeof dynObjPart)["boxObj"];
    objPayload: (typeof dynObjPart)["objPayload"];
    arrPush: (typeof dynObjPart)["arrPush"];
    objGet: (typeof dynObjPart)["objGet"];
    emitObjGetBody: (typeof dynObjPart)["emitObjGetBody"];
    objPut: (typeof dynObjPart)["objPut"];
    objAppend: (typeof dynObjPart)["objAppend"];
    objPutBody: (typeof dynObjPart)["objPutBody"];
    emitEntryPush: (typeof dynObjPart)["emitEntryPush"];
  }
}
