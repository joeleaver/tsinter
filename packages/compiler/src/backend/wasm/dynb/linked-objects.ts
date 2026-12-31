/* DynBuilder part: the island's linked objects (unit A2 and the object
 * model): prototype links, the builtin-table and template-strings
 * subtypes, accessor cells, getter calls, Object.create and member
 * lookup up the chain.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { F64, I32, type FieldType } from "../module.js";
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO, OBJ_PROTO_PLAIN, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynLinkedObjectsPart = {
  /** `$dynObjLinked <: $dynObj` — the OBJ payload with a prototype link. */
  objLinkedT(): number {
    if (this.objLinkedType !== null) return this.objLinkedType;
    const objT = this.objT();
    const entries = this.entriesArrayType();
    this.objLinkedType = this.mb.subStructType(
      "dyn:objLinked",
      [
        ...this.objBaseFields(),
        { storage: this.dynRef(), mutable: this.objModelLive },
        ...(this.objModelLive
          ? [
              { storage: { kind: "ref" as const, nullable: true, typeIndex: entries }, mutable: true },
              { storage: I32, mutable: true },
              { storage: I32, mutable: true },
            ]
          : []),
      ],
      objT,
      // non-final: an untyped Map/WeakMap/WeakSet payload (objBuiltinT)
      // extends the linked payload where the object model is live
      false,
    );
    return this.objLinkedType;
  },

  /** The linked payload's prototype field (after the `$dynObj` fields);
   * the object-model fields follow it. */
  olProto(): number {
    return this.objBaseCount();
  },

  /** A fresh empty linked OBJ payload whose prototype box (an OBJ box)
   * the caller pushes; `shaped` false for an exotic payload (an error
   * prototype). A shaped one starts at its prototype's root (U8d,
   * shapes.ts protoRoot), which also marks the prototype as one; so
   * `pushProto` runs twice when `shaped` and must be a plain read. */
  pushNewLinkedObj(c: Code, pushProto: (c: Code) => void, shaped = true): void {
    this.pushObjBaseWith(c, OBJ_PROTO_PLAIN, (x) => {
      if (!shaped) {
        x.refNull(this.shapes.shapeT());
        return;
      }
      pushProto(x);
      x.call(this.shapes.protoRootOf());
    });
    pushProto(c);
    this.pushOmTail(c);
    c.structNew(this.objLinkedT());
  },

  /** The object-model fields of a fresh linked payload (no hidden keys,
   * extensible). */
  pushOmTail(c: Code): void {
    if (!this.objModelLive) return;
    c.refNull(this.entriesArrayType());
    c.i32Const(0);
    c.i32Const(0);
  },

  objBuiltinT(): number {
    if (this.objBuiltinType !== null) return this.objBuiltinType;
    const entries = this.entriesArrayType();
    const linked = this.objModelLive;
    const base = linked ? this.objLinkedT() : this.objT();
    this.objBuiltinType = this.mb.subStructType(
      "dyn:objBuiltin",
      [
        ...this.objBaseFields(),
        ...(linked
          ? [
              { storage: this.dynRef(), mutable: true } as FieldType,
              { storage: { kind: "ref" as const, nullable: true, typeIndex: entries }, mutable: true } as FieldType,
              { storage: I32, mutable: true } as FieldType,
              { storage: I32, mutable: true } as FieldType,
            ]
          : []),
        { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      ],
      base,
    );
    return this.objBuiltinType;
  },

  /** The table field of `$dynObjBuiltin`. */
  builtinTableField(): number {
    return this.objBaseCount() + (this.objModelLive ? 4 : 0);
  },

  /** A fresh container OBJ payload with proto code `proto` over the table
   * the caller pushes. */
  pushNewBuiltinObj(c: Code, proto: number, pushTable: (c: Code) => void): void {
    this.pushObjBase(c, proto, false);
    if (this.objModelLive) {
      c.refNull(this.dynT());
      this.pushOmTail(c);
    }
    pushTable(c);
    c.structNew(this.objBuiltinT());
  },

  /** From the `$dyn` box in local `d`, the map<dyn, dyn> table of an
   * untyped Map or WeakMap, or null (not one). */
  builtinMapOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinTableFn());
    c.refCastNull(this.deps.builtinTables!.mapT());
  },

  /** ... the set<dyn> table of an untyped WeakSet, or null. */
  builtinSetOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinTableFn());
    c.refCastNull(this.deps.builtinTables!.setT());
  },

  /** The proto code of the container in local `d` (0 when `d` is no
   * untyped container). */
  builtinProtoOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinOf());
  },

  /** %w.dyn.builtinTable(d) → eqref: the container's table, or null. */
  builtinTableFn(): number {
    return this.cached("builtinTable", [this.dynRef()], [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult({ kind: "ref", nullable: true, typeIndex: EQ_HEAP });
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refTest(this.objBuiltinT());
      c.ifResult({ kind: "ref", nullable: true, typeIndex: EQ_HEAP });
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.objBuiltinT());
      c.structGet(this.objBuiltinT(), this.builtinTableField());
      c.else_();
      c.refNull(EQ_HEAP);
      c.end();
      c.else_();
      c.refNull(EQ_HEAP);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `$dynTpl <: $dyn` — an ARR box with its `raw` companion. */
  tplT(): number {
    if (this.tplType !== null) return this.tplType;
    const dynT = this.dynT();
    this.tplType = this.mb.subStructType(
      "dyn:tpl",
      [
        { storage: I32, mutable: false },
        { storage: F64, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
        { storage: this.dynRef(), mutable: false },
      ],
      dynT,
    );
    return this.tplType;
  },

  /** The accessor cell for the getter FUNC box the caller pushes. */
  pushAccessorCell(c: Code, pushGetter: (c: Code) => void): void {
    c.i32Const(DK.JSVAL);
    c.f64Const(0);
    pushGetter(c);
    c.structNew(this.dynT());
  },

  /** %w.dyn.protoOf(obj) → the prototype box of a linked OBJ payload, or
   * null for an unlinked one. */
  protoOf(): number {
    return this.cached("protoOf", [this.objRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.refTest(this.objLinkedT());
      c.ifResult(this.dynRef());
      c.localGet(0);
      c.refCast(this.objLinkedT());
      c.structGet(this.objLinkedT(), this.olProto());
      c.else_();
      c.refNull(this.dynT());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.callGetter(recv, cell) → the getter's answer with `this` =
   * recv, or null with its exception pending. */
  callGetter(): number {
    return this.cached("callGetter", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const R = 2;
      if (this.objModelLive) {
        // Units U3 + U4: a setter-only accessor reads undefined.
        c.localGet(1);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(this.dynT());
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
      }
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(1);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.dynT());
      this.pushNewArr(c);
      this.deps.lit(c, "getter");
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.objGetRaw(obj, key) — objGet's own-member scan with an
   * accessor cell answered AS the cell (objGet itself refuses one in a
   * module that can build it). The same function as objGet elsewhere. */
  objGetRaw(): number {
    if (!this.accessorsLive) return this.objGet();
    return this.cached("objGetRaw", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => this.emitObjGetBody(idx));
  },

  /** The member lookup keyGet, invoke, keySet and `in` share: own entry,
   * then (where links exist) each prototype's, answering the raw member
   * (an accessor cell stays a cell) or null. */
  memberLookup(): number {
    if (!this.protoLinkLive) return this.objGetRaw();
    return this.cached("chainGet", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const V = 2;
      const P = 3;
      c.block();
      c.loop();
      c.localGet(0);
      c.localGet(1);
      c.call(this.objGetRaw());
      c.localTee(V);
      c.refIsNull();
      c.i32Eqz();
      c.brIf(1);
      if (this.objModelLive) {
        // Units U3 + U4: the chain ends at a null or Object.prototype link.
        this.boxObj(c, (x) => x.localGet(0));
        c.call(this.om.protoBox());
      } else {
        c.localGet(0);
        c.call(this.protoOf());
      }
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(P));
      c.localSet(0);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [this.dynRef(), this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.objCreate(proto) → the island's `Object.create(proto)`, or
   * null with an error pending:
   *   - null: a fresh null-prototype object (the existing OBJ flag);
   *   - a plain object (or a linked one): a fresh LINKED object;
   *   - a primitive or undefined: V8's TypeError, "Object prototype may
   *     only be an Object or null: " and the value's ToString (measured:
   *     `undefined`, `42`, `abc`, `true`, `0` for -0, the empty string);
   *   - any other prototype — a null-prototype object or a built-in
   *     container stand-in (the chain would not end at Object.prototype),
   *     an array, a function, bytes, a promise, a handle — a named Error:
   *     reads through it are not modeled. */
  objCreate(): number {
    return this.cached("objCreate", [this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "Object.create over");
      this.symFence(c, K, "Object.create over");
      this.arm(c, K, [DK.NULL], () => this.boxObj(c, (x) => this.pushNewObj(x, true)));
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.structGet(this.objT(), OBJ_PROTO);
        c.i32Const(OBJ_PROTO_PLAIN);
        c.i32Ne();
        if (this.regexLive) {
          // Unit F1: an island RegExp is a built-in stand-in too (its
          // accessors would read a non-RegExp receiver).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.i32Or();
        }
        if (this.urlLive) {
          // Unit I: so is a URL (its getters would read a non-URL receiver).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objUrlT());
          c.i32Or();
        }
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "Object.create over a null-prototype or built-in object on the island is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.boxObj(c, (x) => this.pushNewLinkedObj(x, (y) => y.localGet(0)));
      });
      this.arm(c, K, [DK.UNDEF, DK.BOOL, DK.NUM, DK.STR], () => {
        this.deps.lit(c, "Object prototype may only be an Object or null: ");
        c.localGet(0);
        c.call(this.toStr());
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
      });
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "Object.create over an array, function, bytes, promise or handle prototype on the island is not supported yet"));
      c.refNull(dynT);
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** The named uncaught refusal of an accessor at a reader that cannot run
   * it (never returns). Only where accessors are live. */
  refuseAccessor(c: Code): void {
    const acc = this.deps.accessors;
    if (acc === undefined) throw new Error("wasm dyn builder: refuseAccessor without live accessors");
    acc.refuse(c);
  },

  /** With a raw entry VALUE on the stack: where accessors are live, the
   * named uncaught refusal when it is an accessor cell (a reader that
   * cannot run a getter — the typed conversion walkers, option records,
   * the assert renderer), else the value itself. Nothing elsewhere. */
  guardCell(c: Code): void {
    if (!this.accessorsLive) return;
    c.call(
      this.cached("cellGuard", [this.dynRef()], [this.dynRef()], (idx) => {
        const x = new Code();
        x.localGet(0);
        this.isAccessorCell(x);
        x.ifVoid();
        this.refuseAccessor(x);
        x.unreachable();
        x.end();
        x.localGet(0);
        this.mb.setBody(idx, [], x.bytes());
      }),
    );
  },

  /** With a member value on the stack, leaves i32: is it an accessor cell.
   * Only meaningful where accessors are live. */
  isAccessorCell(c: Code): void {
    if (this.typedLive) {
      // Unit I: a dynamic typed array is also JSVAL-tagged; a cell is the
      // one whose ref is a (FUNC) `$dyn` box.
      c.call(
        this.cached("isCell", [this.dynRef()], [I32], (idx) => {
          const x = new Code();
          x.localGet(0);
          x.structGet(this.dynT(), DYN_KIND);
          x.i32Const(DK.JSVAL);
          x.i32Eq();
          x.ifResult(I32);
          x.localGet(0);
          x.structGet(this.dynT(), DYN_REF);
          x.refTest(this.dynT());
          x.else_();
          x.i32Const(0);
          x.end();
          this.mb.setBody(idx, [], x.bytes());
        }),
      );
      return;
    }
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
  },

  /** With a raw member (non-null) in local `m` and the receiver in local
   * `recv`: replace an accessor cell in `m` by the getter's answer,
   * returning `nullAnswer` (pushed by the caller's callback) from the
   * enclosing function when the getter throws. Nothing where accessors
   * are not live. */
  resolveCellInto(c: Code, recv: number, m: number, returnPending: (c: Code) => void): void {
    if (!this.accessorsLive) return;
    c.localGet(m);
    this.isAccessorCell(c);
    c.ifVoid();
    c.localGet(recv);
    c.localGet(m);
    c.call(this.callGetter());
    c.localTee(m);
    c.refIsNull();
    c.ifVoid();
    returnPending(c);
    c.return_();
    c.end();
    c.end();
  },

  /** %w.dyn.memberValue(recv, member) → what a read of memberLookup's
   * member answers: itself, or its getter's answer (null with the getter's
   * exception pending). */
  memberValue(): number {
    return this.cached("memberValue", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.resolveCellInto(c, 0, 1, (x) => x.refNull(this.dynT()));
      c.localGet(1);
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    objLinkedT: (typeof dynLinkedObjectsPart)["objLinkedT"];
    olProto: (typeof dynLinkedObjectsPart)["olProto"];
    pushNewLinkedObj: (typeof dynLinkedObjectsPart)["pushNewLinkedObj"];
    pushOmTail: (typeof dynLinkedObjectsPart)["pushOmTail"];
    objBuiltinT: (typeof dynLinkedObjectsPart)["objBuiltinT"];
    builtinTableField: (typeof dynLinkedObjectsPart)["builtinTableField"];
    pushNewBuiltinObj: (typeof dynLinkedObjectsPart)["pushNewBuiltinObj"];
    builtinMapOf: (typeof dynLinkedObjectsPart)["builtinMapOf"];
    builtinSetOf: (typeof dynLinkedObjectsPart)["builtinSetOf"];
    builtinProtoOf: (typeof dynLinkedObjectsPart)["builtinProtoOf"];
    builtinTableFn: (typeof dynLinkedObjectsPart)["builtinTableFn"];
    tplT: (typeof dynLinkedObjectsPart)["tplT"];
    pushAccessorCell: (typeof dynLinkedObjectsPart)["pushAccessorCell"];
    protoOf: (typeof dynLinkedObjectsPart)["protoOf"];
    callGetter: (typeof dynLinkedObjectsPart)["callGetter"];
    memberValue: (typeof dynLinkedObjectsPart)["memberValue"];
    objGetRaw: (typeof dynLinkedObjectsPart)["objGetRaw"];
    memberLookup: (typeof dynLinkedObjectsPart)["memberLookup"];
    objCreate: (typeof dynLinkedObjectsPart)["objCreate"];
    refuseAccessor: (typeof dynLinkedObjectsPart)["refuseAccessor"];
    guardCell: (typeof dynLinkedObjectsPart)["guardCell"];
    isAccessorCell: (typeof dynLinkedObjectsPart)["isAccessorCell"];
    resolveCellInto: (typeof dynLinkedObjectsPart)["resolveCellInto"];
  }
}
