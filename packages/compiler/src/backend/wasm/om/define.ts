/* ObjModel part: ValidateAndApplyPropertyDescriptor (define), and the
 * define from a descriptor object, read by ToPropertyDescriptor
 * (defineFromDesc).
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../dynb/layout.js";
import { I32 } from "../module.js";
import {
  F_RO,
  F_NC,
  F_HID,
  MARK_SHIFT,
  OF_NONEXT,
  HAS_VALUE,
  HAS_GET,
  HAS_SET,
  HAS_WRITABLE,
  HAS_ENUM,
  HAS_CONF,
  A_W,
  A_E,
  A_C,
} from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omDefinePart = {
  /* ── defineProperty ─────────────────────────────────────────────────── */

  /** %w.om.define(obj, key, value, get, set, mask) → i32 ok: the
   * ValidateAndApplyPropertyDescriptor subset over one OBJ payload. On
   * failure the TypeError is pending and 0 answers. */
  define(): number {
    const dynT = this.d.dynT();
    const entryT = this.d.entryT();
    const L = this.d.objLinkedT();
    const objT = this.d.objT();
    return this.fn(
      "define",
      [this.d.objRef(), this.strRef(), this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), I32],
      [I32],
      [I32, this.d.entryRef(), I32, I32, I32, I32, this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), I32, I32],
      (c) => {
        const IDX = 6;
        const E = 7;
        const CF = 8; // current flags
        const CACC = 9; // current is accessor
        const NF = 10; // new flags
        const NACC = 11; // new is accessor
        const NV = 12;
        const G = 13;
        const S = 14;
        const ENUMNEW = 15;
        const ENUMCUR = 16;
        const M = 5;
        const fail = (msgKey: boolean): void => {
          this.throwType(c, (x) => {
            this.lit(x, "Cannot redefine property: ");
            x.localGet(1);
            this.d.keyText(x);
            this.concat(x);
          });
          void msgKey;
          c.i32Const(0);
          c.return_();
        };
        const has = (bit: number): void => {
          c.localGet(M);
          c.i32Const(bit);
          c.i32And();
          c.i32Const(0);
          c.i32Ne();
        };
        // U8b: defineProperty leaves the shape (dictionary mode), whatever
        // it defines (docs/design/u8-dynamic-speed.md §3).
        this.d.shapes.drop(c, (x) => x.localGet(0));
        c.localGet(0);
        c.localGet(1);
        c.call(this.ownIdx());
        c.localTee(IDX);
        c.i32Const(-1);
        c.i32Eq();
        c.ifVoid();
        // ── a new property ──
        c.localGet(0);
        c.refTest(L);
        c.ifVoid();
        c.localGet(0);
        c.refCast(L);
        c.structGet(L, this.d.olProto() + 3);
        c.i32Const(OF_NONEXT);
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) => {
          this.lit(x, "Cannot define property ");
          x.localGet(1);
          this.d.keyText(x);
          this.concat(x);
          this.lit(x, ", object is not extensible");
          this.concat(x);
        });
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
        has(HAS_GET | HAS_SET);
        c.localSet(NACC);
        c.localGet(NACC);
        c.ifResult(this.d.dynRef());
        has(HAS_GET);
        c.ifResult(this.d.dynRef());
        c.localGet(3);
        c.else_();
        c.globalGet(this.d.undefinedGlobal());
        c.end();
        c.localSet(G);
        has(HAS_SET);
        c.ifResult(this.d.dynRef());
        c.localGet(4);
        c.else_();
        c.globalGet(this.d.undefinedGlobal());
        c.end();
        c.localSet(S);
        this.pushCell(c, G, S);
        c.else_();
        has(HAS_VALUE);
        c.ifResult(this.d.dynRef());
        c.localGet(2);
        c.else_();
        c.globalGet(this.d.undefinedGlobal());
        c.end();
        c.end();
        c.localSet(NV);
        // flags: RO unless writable (data only), NC unless configurable
        c.i32Const(0);
        c.localGet(NACC);
        c.i32Eqz();
        has(A_W);
        c.i32Eqz();
        c.i32And();
        c.ifResult(I32);
        c.i32Const(F_RO);
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Or();
        has(A_C);
        c.i32Eqz();
        c.ifResult(I32);
        c.i32Const(F_NC);
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Or();
        c.localSet(NF);
        has(A_E);
        c.ifVoid();
        // enumerable: append to the main table
        c.localGet(0);
        c.localGet(1);
        c.localGet(NV);
        c.call(this.d.objAppend());
        c.localGet(NF);
        c.ifVoid();
        c.localGet(0);
        c.structGet(objT, OBJ_ENTRIES);
        c.localGet(0);
        c.structGet(objT, OBJ_LEN);
        c.i32Const(1);
        c.i32Sub();
        c.localGet(1);
        c.localGet(NV);
        c.localGet(NF);
        c.structNew(this.entryAT());
        c.arraySet(this.d.entriesArrayType());
        c.end();
        c.else_();
        c.localGet(0);
        c.refTest(L);
        c.i32Eqz();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "defining a non-enumerable property on this kind of dynamic object is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.refCast(L);
        c.localGet(1);
        c.localGet(NV);
        c.localGet(NF);
        c.i32Const(F_HID);
        c.i32Or();
        c.localGet(0);
        c.structGet(objT, OBJ_LEN);
        c.i32Const(MARK_SHIFT);
        c.i32Shl();
        c.i32Or();
        c.structNew(this.entryAT());
        c.call(this.hiddenPush());
        c.end();
        c.i32Const(1);
        c.return_();
        c.end();
        // ── an existing property ──
        this.pushEntryAt(c, 0, IDX);
        c.localTee(E);
        this.entryFlags(c);
        c.localSet(CF);
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.d.isAccessorCell(c);
        c.localSet(CACC);
        c.localGet(CF);
        c.i32Const(F_HID);
        c.i32And();
        c.i32Eqz();
        c.localSet(ENUMCUR);
        // The result is an accessor when the descriptor is one, or when it
        // is generic (neither value nor writable, get nor set) over an
        // accessor: a generic descriptor changes attributes only.
        has(HAS_GET | HAS_SET);
        c.i32Const(0);
        c.i32Ne();
        c.localGet(CACC);
        has(HAS_VALUE | HAS_WRITABLE);
        c.i32Eqz();
        c.i32And();
        c.i32Or();
        c.localSet(NACC);
        // Non-configurable: the checks that fail.
        c.localGet(CF);
        c.i32Const(F_NC);
        c.i32And();
        c.ifVoid();
        has(HAS_CONF);
        has(A_C);
        c.i32And();
        c.ifVoid();
        fail(true);
        c.end();
        has(HAS_ENUM);
        c.ifVoid();
        has(A_E);
        c.i32Const(0);
        c.i32Ne();
        c.localGet(ENUMCUR);
        c.i32Ne();
        c.ifVoid();
        fail(true);
        c.end();
        c.end();
        // a kind change (data <-> accessor)
        c.localGet(NACC);
        has(HAS_VALUE | HAS_WRITABLE);
        c.i32Const(0);
        c.i32Ne();
        c.i32Or();
        c.ifVoid();
        c.localGet(NACC);
        c.localGet(CACC);
        c.i32Ne();
        c.ifVoid();
        fail(true);
        c.end();
        c.end();
        c.localGet(CACC);
        c.ifVoid();
        has(HAS_GET);
        c.ifVoid();
        c.localGet(3);
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.cellGetter(c);
        c.call(this.d.sameValueDyn());
        c.i32Eqz();
        c.ifVoid();
        fail(true);
        c.end();
        c.end();
        has(HAS_SET);
        c.ifVoid();
        c.localGet(4);
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.cellSetter(c);
        c.call(this.d.sameValueDyn());
        c.i32Eqz();
        c.ifVoid();
        fail(true);
        c.end();
        c.end();
        c.else_();
        c.localGet(CF);
        c.i32Const(F_RO);
        c.i32And();
        c.ifVoid();
        has(HAS_WRITABLE);
        has(A_W);
        c.i32And();
        c.ifVoid();
        fail(true);
        c.end();
        has(HAS_VALUE);
        c.ifVoid();
        c.localGet(2);
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        c.call(this.d.sameValueDyn());
        c.i32Eqz();
        c.ifVoid();
        fail(true);
        c.end();
        c.end();
        c.end();
        c.end();
        c.end();
        // ── apply ──
        // the new value
        c.localGet(NACC);
        c.ifResult(this.d.dynRef());
        has(HAS_GET);
        c.ifResult(this.d.dynRef());
        c.localGet(3);
        c.else_();
        c.localGet(CACC);
        c.ifResult(this.d.dynRef());
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.cellGetter(c);
        c.else_();
        c.globalGet(this.d.undefinedGlobal());
        c.end();
        c.end();
        c.localSet(G);
        has(HAS_SET);
        c.ifResult(this.d.dynRef());
        c.localGet(4);
        c.else_();
        c.localGet(CACC);
        c.ifResult(this.d.dynRef());
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.cellSetter(c);
        c.else_();
        c.globalGet(this.d.undefinedGlobal());
        c.end();
        c.end();
        c.localSet(S);
        this.pushCell(c, G, S);
        c.else_();
        has(HAS_VALUE);
        c.ifResult(this.d.dynRef());
        c.localGet(2);
        c.else_();
        c.localGet(CACC);
        c.ifResult(this.d.dynRef());
        c.globalGet(this.d.undefinedGlobal());
        c.else_();
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        c.end();
        c.end();
        c.end();
        c.localSet(NV);
        // the new flags
        c.i32Const(0);
        // RO
        c.localGet(NACC);
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        has(HAS_WRITABLE);
        c.ifResult(I32);
        has(A_W);
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.i32Const(F_RO);
        c.end();
        c.else_();
        c.localGet(CACC);
        c.ifResult(I32);
        c.i32Const(F_RO);
        c.else_();
        c.localGet(CF);
        c.i32Const(F_RO);
        c.i32And();
        c.end();
        c.end();
        c.end();
        c.i32Or();
        // NC
        has(HAS_CONF);
        c.ifResult(I32);
        has(A_C);
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.i32Const(F_NC);
        c.end();
        c.else_();
        c.localGet(CF);
        c.i32Const(F_NC);
        c.i32And();
        c.end();
        c.i32Or();
        c.localSet(NF);
        has(HAS_ENUM);
        c.ifResult(I32);
        has(A_E);
        c.i32Const(0);
        c.i32Ne();
        c.else_();
        c.localGet(ENUMCUR);
        c.end();
        c.localSet(ENUMNEW);
        c.localGet(ENUMNEW);
        c.localGet(ENUMCUR);
        c.i32Eq();
        c.ifVoid();
        // same table: replace in place (keeping a hidden entry's marker)
        c.localGet(ENUMCUR);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(NF);
        c.localGet(CF);
        c.i32Const(~0xff);
        c.i32And();
        c.i32Or();
        c.i32Const(F_HID);
        c.i32Or();
        c.localSet(NF);
        c.end();
        this.setEntryAt(c, 0, IDX, (x) => this.pushNewEntry(x, 1, (y) => y.localGet(NV), NF));
        c.i32Const(1);
        c.return_();
        c.end();
        c.localGet(ENUMCUR);
        c.ifVoid();
        // main -> hidden, at its position
        c.localGet(0);
        c.refTest(L);
        c.i32Eqz();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "making a property non-enumerable on this kind of dynamic object is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.localGet(IDX);
        c.call(this.removeAt());
        c.localGet(0);
        c.refCast(L);
        c.localGet(1);
        c.localGet(NV);
        c.localGet(NF);
        c.i32Const(F_HID);
        c.i32Or();
        c.localGet(IDX);
        c.i32Const(MARK_SHIFT);
        c.i32Shl();
        c.i32Or();
        c.structNew(this.entryAT());
        c.call(this.hiddenPush());
        c.else_();
        // hidden -> main, at its marker
        c.localGet(0);
        c.localGet(CF);
        c.i32Const(MARK_SHIFT);
        c.i32ShrU();
        this.pushNewEntry(c, 1, (y) => y.localGet(NV), NF);
        c.i32Const(-2);
        c.localGet(IDX);
        c.i32Sub();
        c.call(this.mainInsert());
        // drop the hidden one (its index is unchanged by the insert)
        c.localGet(0);
        c.localGet(IDX);
        c.call(this.removeAt());
        c.end();
        c.i32Const(1);
        void dynT;
      },
    );
  },

  /** %w.om.toDesc(target box, key, desc box) → i32 ok: ToPropertyDescriptor
   * over `desc` (field reads in the spec's order, through [[Get]] so a
   * prototype or a getter answers), then the define on the target. */
  defineFromDesc(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "defineFromDesc",
      [this.d.dynRef(), this.strRef(), this.d.dynRef()],
      [I32],
      [I32, I32, this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), I32],
      (c) => {
        const M = 3;
        const DK_ = 4;
        const V = 5;
        const G = 6;
        const S = 7;
        const T = 8;
        const TK = 9;
        c.localGet(2);
        c.structGet(dynT, DYN_KIND);
        c.localTee(DK_);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.localGet(DK_);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.i32And();
        c.localGet(DK_);
        c.i32Const(DK.ARR);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) => {
          this.lit(x, "Property description must be an object: ");
          x.localGet(2);
          x.call(this.d.toStr());
          this.concat(x);
        });
        c.i32Const(0);
        c.return_();
        c.end();
        const field = (name: string, hasBit: number, onPresent: () => void): void => {
          c.localGet(2);
          this.lit(c, name);
          c.call(this.d.hasKey());
          c.ifVoid();
          c.localGet(M);
          c.i32Const(hasBit);
          c.i32Or();
          c.localSet(M);
          c.localGet(2);
          this.lit(c, name);
          c.i32Const(0);
          c.call(this.d.keyGet());
          c.localTee(T);
          c.refIsNull();
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
          onPresent();
          c.end();
        };
        const flagBit = (attr: number): void => {
          c.localGet(T);
          c.call(this.d.truthy());
          c.ifVoid();
          c.localGet(M);
          c.i32Const(attr);
          c.i32Or();
          c.localSet(M);
          c.end();
        };
        c.globalGet(this.d.undefinedGlobal());
        c.localSet(V);
        c.globalGet(this.d.undefinedGlobal());
        c.localSet(G);
        c.globalGet(this.d.undefinedGlobal());
        c.localSet(S);
        field("enumerable", HAS_ENUM, () => flagBit(A_E));
        field("configurable", HAS_CONF, () => flagBit(A_C));
        field("value", HAS_VALUE, () => {
          c.localGet(T);
          c.localSet(V);
        });
        field("writable", HAS_WRITABLE, () => flagBit(A_W));
        const accessor = (name: string, bit: number, local: number, what: string): void =>
          field(name, bit, () => {
            c.localGet(T);
            c.structGet(dynT, DYN_KIND);
            c.localTee(TK);
            c.i32Const(DK.FUNC);
            c.i32Ne();
            c.localGet(TK);
            c.i32Const(DK.UNDEF);
            c.i32Ne();
            c.i32And();
            c.ifVoid();
            this.throwType(c, (x) => {
              this.lit(x, `${what} must be a function: `);
              x.localGet(T);
              x.call(this.d.toStr());
              this.concat(x);
            });
            c.i32Const(0);
            c.return_();
            c.end();
            c.localGet(T);
            c.localSet(local);
          });
        accessor("get", HAS_GET, G, "Getter");
        accessor("set", HAS_SET, S, "Setter");
        c.localGet(M);
        c.i32Const(HAS_GET | HAS_SET);
        c.i32And();
        c.i32Const(0);
        c.i32Ne();
        c.localGet(M);
        c.i32Const(HAS_VALUE | HAS_WRITABLE);
        c.i32And();
        c.i32Const(0);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) =>
          this.lit(x, "Invalid property descriptor. Cannot both specify accessors and a value or writable attribute, #<Object>"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.localGet(1);
        c.localGet(V);
        c.localGet(G);
        c.localGet(S);
        c.localGet(M);
        // SEMANTICS.md S155: where the globalThis box exists, its builtin
        // `console` takes a descriptor as Node's data property would
        // (console-swap.ts; every other define goes on to defineOn).
        c.call(this.d.consoleDefine?.() ?? this.defineOn());
      },
    );
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    define: (typeof omDefinePart)["define"];
    defineFromDesc: (typeof omDefinePart)["defineFromDesc"];
  }
}
