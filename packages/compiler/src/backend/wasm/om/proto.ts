/* ObjModel part: prototypes. The prototype link an object holds and
 * where its chain ends, Object.getPrototypeOf, Object.setPrototypeOf
 * and Object.create.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO, OBJ_PROTO_NULL } from "../dynb/layout.js";
import { I32, type ValType } from "../module.js";
import { bytesChain, bytesProtoLive, emitSetBytesProto } from "../dynb/bytes-proto.js";
import { PRIM_PROTO } from "../dynb/conv-fn-members.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omProtoPart = {
  /** %w.om.protoBox(box) → the OBJ box an OBJ's own prototype link holds,
   * or null where the chain ends (Object.prototype, a null prototype, a
   * non-object box, an unlinked object). */
  protoBox(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    return this.fn("protoBox", [this.d.dynRef()], [this.d.dynRef()], [this.d.dynRef()], (c) => {
      const P = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refTest(L);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refCast(L);
      c.structGet(L, this.d.olProto());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      // GH #238 (review): a chain walk (a member lookup, instanceof, for-in)
      // that reaches an error prototype stops — its members and its
      // place in the Error family are not modeled (a constructor whose
      // prototype was set to one, a linked object).
      this.d.errProtoGuard(c, (x) => x.localGet(P), "walking a prototype chain that reaches");
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      c.call(this.objectProto());
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.i32Or();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(P);
    });
  },

  /** %w.om.protoEnd(obj payload) → i32: 0 the chain ends at
   * Object.prototype, 1 the object's own prototype is null, 2 a prototype
   * further up the chain is null-prototyped. */
  protoEnd(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    return this.fn("protoEnd", [this.d.objRef()], [I32], [this.d.objRef(), this.d.dynRef(), I32], (c) => {
      const O = 1;
      const P = 2;
      const DEPTH = 3;
      c.localGet(0);
      c.localSet(O);
      c.block();
      c.loop();
      c.localGet(DEPTH);
      c.i32Const(100000);
      c.i32GtU();
      c.brIf(1);
      // a null-prototype payload (Object.create(null))
      c.localGet(O);
      c.structGet(this.d.objT(), OBJ_PROTO);
      c.i32Const(OBJ_PROTO_NULL);
      c.i32Eq();
      c.ifVoid();
      c.localGet(DEPTH);
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.return_();
      c.end();
      c.localGet(O);
      c.refTest(L);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(O);
      c.refCast(L);
      c.structGet(L, this.d.olProto());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      if (bytesProtoLive(this.d) && this.d.viewsLive) {
        // GH #914: a view of a class instance or a record has no payload of
        // this kind; its class's chain ends at Object.prototype.
        this.d.isView(c, (x) => x.localGet(P));
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
      }
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.ifVoid();
      c.localGet(DEPTH);
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      c.call(this.objectProto());
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.d.objT());
      c.localSet(O);
      c.localGet(DEPTH);
      c.i32Const(1);
      c.i32Add();
      c.localSet(DEPTH);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
    });
  },

  /* ── prototypes ─────────────────────────────────────────────────────── */

  /** %w.om.getProto(v) → the prototype: an OBJ's link, the
   * Object.prototype stand-in, or null. An error's encoding answers its
   * builtin kind's prototype object (GH #238). */
  getProto(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.k.deps.errT() };
    return this.fn("getProto", [this.d.dynRef()], [this.d.dynRef()], [I32, this.d.dynRef(), errRef, I32], (c) => {
      // (an error prototype object answers its own link: its identity)
      this.d.globalReflectGuard(c, (x) => x.localGet(0), false);
      if (bytesProtoLive(this.d)) {
        // GH #914: a byte array whose prototype was replaced
        c.localGet(0);
        c.call(bytesChain(this.d));
        c.localSet(0);
      }
      const K = 1;
      const P = 2;
      const ER = 3;
      const EK = 4;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.k.arm(c, K, [DK.OBJ], () => {
        // SEMANTICS.md S161: a view of a record whose prototype is a
        // prototype literal, which dynamic code never holds as a value.
        if (this.d.viewInhLive) {
          c.localGet(0);
          c.call(this.d.viewInhSet());
          c.ifVoid();
          this.k.deps.fence(c, (x) => this.lit(x, "Dynamic code reading the prototype of a value shared from typed code, whose prototype is a prototype literal, is not supported yet (SEMANTICS.md S161)"));
          c.refNull(dynT);
          c.return_();
          c.end();
        }
        // GH #238: an error's encoding (the GH #137 marker) answers the
        // prototype of its exact builtin kind — Error, TypeError,
        // RangeError, SyntaxError; any other class (a program's own
        // subclass, DOMException) stops by name.
        const exact = this.k.deps.errExactKind;
        if (this.d.errProtoLive && exact !== undefined) {
          this.d.objPayload(c, (x) => x.localGet(0));
          c.call(this.d.errLinkOf());
          c.localTee(ER);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(ER);
          c.call(exact());
          c.localSet(EK);
          for (let k = 0; k < 4; k++) {
            c.localGet(EK);
            c.i32Const(k);
            c.i32Eq();
            c.ifVoid();
            c.call(this.d.errorProto(k));
            c.return_();
            c.end();
          }
          this.k.deps.fence(c, (x) => this.lit(x, "Object.getPrototypeOf of an error held as a dynamic value whose class is not Error, TypeError, RangeError or SyntaxError (a program's own Error subclass, a DOMException, or an error the runtime builds as a URIError, ReferenceError, EvalError, AggregateError or AssertionError) is not supported yet"));
          c.refNull(dynT);
          c.return_();
          c.end();
        }
        // the stand-in itself: null
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.call(this.objectProto());
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.ifVoid();
        c.globalGet(this.d.nullGlobal());
        c.return_();
        c.end();
        this.d.objPayload(c, (x) => x.localGet(0));
        c.refTest(L);
        c.ifVoid();
        this.d.objPayload(c, (x) => x.localGet(0));
        c.refCast(L);
        c.structGet(L, this.d.olProto());
        c.localTee(P);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(P);
        c.return_();
        c.end();
        c.end();
        this.d.objPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.objT(), OBJ_PROTO);
        c.i32Const(OBJ_PROTO_NULL);
        c.i32Eq();
        c.ifResult(this.d.dynRef());
        c.globalGet(this.d.nullGlobal());
        c.else_();
        c.call(this.objectProto());
        c.end();
      });
      this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.throwType(c, (x) => this.lit(x, "Cannot convert undefined or null to object"));
        c.refNull(dynT);
      });
      // GH #647: a string's, number's or boolean's prototype (CONV_FNS order)
      [DK.STR, DK.NUM, DK.BOOL].forEach((kind, i) => {
        this.k.arm(c, K, [kind], () => c.call(this.d.errorProto(PRIM_PROTO + i)));
      });
      this.k.deps.fence(c, (x) => this.lit(x, "Object.getPrototypeOf of a non-plain dynamic value (an array, function or primitive) is not supported yet"));
      c.refNull(dynT);
    });
  },

  /** %w.om.setProto(o, p) → o. */
  setProto(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    return this.fn("setProto", [this.d.dynRef(), this.d.dynRef()], [this.d.dynRef()], [I32, this.d.dynRef(), I32, this.d.dynRef(), this.linkedRef(), this.d.shapes.shapeRef()], (c) => {
        this.tplFence(c, "Object.setPrototypeOf", (x) => x.globalGet(this.d.undefinedGlobal()));
      this.d.errMirrorGuard(c, (x) => x.localGet(0), null, "Object.setPrototypeOf");
      // GH #238 (review): an object linked to an error prototype is an
      // error-like object in Node (instanceof, name, toString through the
      // chain), which this tier does not model.
      this.d.errProtoGuard(c, (x) => x.localGet(1), "linking an object (Object.create, Object.setPrototypeOf, __proto__) to");
      emitSetBytesProto(this.d, c); // GH #914
      const PK = 2;
      const W = 3;
      const G = 4;
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(PK);
      c.localGet(PK);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(PK);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      this.throwType(c, (x) => {
        this.lit(x, "Object prototype may only be an Object or null: ");
        x.localGet(1);
        x.call(this.d.toStr());
        this.concat(x);
      });
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Object.setPrototypeOf called on null or undefined"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "Object.setPrototypeOf on a function is not supported yet"));
      c.end();
      c.localGet(0);
      c.return_();
      c.end();
      this.d.objPayload(c, (x) => x.localGet(0));
      c.refTest(L);
      c.i32Eqz();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "Object.setPrototypeOf on this kind of dynamic object is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // A cycle: V8's "Cyclic __proto__ value".
      c.localGet(1);
      c.localSet(W);
      c.block();
      c.loop();
      c.localGet(W);
      c.refIsNull();
      c.brIf(1);
      c.localGet(W);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.brIf(1);
      c.localGet(W);
      c.structGet(dynT, DYN_REF);
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Cyclic __proto__ value"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(W);
      c.call(this.protoBox());
      c.localSet(W);
      c.localGet(G);
      c.i32Const(1);
      c.i32Add();
      c.localTee(G);
      c.i32Const(100000);
      c.i32GtU();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      const LK = 5;
      const O = 6;
      const SH = 7;
      c.localGet(PK);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.ifResult(this.d.dynRef());
      c.globalGet(this.d.nullGlobal());
      c.else_();
      // the Object.prototype stand-in is the default link
      c.localGet(1);
      c.structGet(dynT, DYN_REF);
      c.call(this.objectProto());
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.ifResult(this.d.dynRef());
      c.refNull(dynT);
      c.else_();
      c.localGet(1);
      c.end();
      c.end();
      c.localSet(LK);
      this.d.objPayload(c, (x) => x.localGet(0));
      c.refCast(L);
      c.localTee(O);
      c.localGet(LK);
      c.structSet(L, this.d.olProto());
      // U8b + U8d: a shape never outlives a change of its object's
      // prototype; an empty plain object moves to the new prototype's
      // root, and a new prototype is marked as one (shapes.ts emitRelink).
      this.d.shapes.emitRelink(c, (x) => x.localGet(O), LK, SH);
      c.localGet(0);
    });
  },

  /** %w.om.create(proto, props) → Object.create(proto, props). */
  create(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    return this.fn("create", [this.d.dynRef(), this.d.dynRef()], [this.d.dynRef()], [this.d.dynRef(), I32], (c) => {
      const O = 2;
      const PK = 3;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(PK);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.ifVoid();
      this.d.boxObj(c, (x) => this.d.pushNewObj(x, true));
      c.localSet(O);
      c.else_();
      c.localGet(PK);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      this.throwType(c, (x) => {
        this.lit(x, "Object prototype may only be an Object or null: ");
        x.localGet(0);
        x.call(this.d.toStr());
        this.concat(x);
      });
      c.refNull(dynT);
      c.return_();
      c.end();
      this.d.boxObj(c, (x) => this.d.pushNewObj(x, false));
      c.localTee(O);
      c.localGet(0);
      c.call(this.setProto());
      c.drop();
      c.end();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.ifVoid();
      c.localGet(O);
      c.localGet(1);
      c.call(this.defineProperties());
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.end();
      c.localGet(O);
      void L;
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    protoBox: (typeof omProtoPart)["protoBox"];
    protoEnd: (typeof omProtoPart)["protoEnd"];
    getProto: (typeof omProtoPart)["getProto"];
    setProto: (typeof omProtoPart)["setProto"];
    create: (typeof omProtoPart)["create"];
  }
}
