/* ObjModel part: unit U4's dynamic constructors. A function's
 * `prototype`, `new` on a dynamic callee (construct) and instanceof.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { bytesChain, bytesInstance, bytesProtoLive } from "../dynb/bytes-proto.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, ENTRY_VALUE, FN_CLOS, FN_PROTO, FN_SIG } from "../dynb/layout.js";
import { TYPED_CTOR_SIG } from "../dyn-typed-ctor.js";
import { FN_PROTO_GENERATOR } from "../../../ir/nodes.js";
import { I32 } from "../module.js";
import { SYM_HAS_INSTANCE, F_NC, F_HID } from "./layout.js";
import { emitConvFnPrototype } from "../dynb/conv-fn-members.js";
import { builtinInstance } from "./builtin-instance.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omConstructPart = {
  /* ── U4: dynamic constructors ───────────────────────────────────────── */

  /** %w.om.fnPrototype(F) → F.prototype, created on first use (a fresh
   * object with a non-enumerable `constructor` back-link, held as F's
   * non-enumerable, non-configurable own `prototype`); undefined for a
   * function that has none (an arrow, a method). */
  fnPrototype(): number {
    const dynT = this.d.dynT();
    return this.fn("fnPrototypeRead", [this.d.dynRef()], [this.d.dynRef()], [], (c) => {
      // S132's Function value: Node's Function.prototype is itself a
      // function (no model here)
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.d.fnT(), FN_SIG);
      c.i32Const(-4);
      c.i32Eq();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "Function.prototype read through the Function constructor taken as a value is not supported yet"));
      c.end();
      // Units U3 + U4: the Error value's prototype is Node's
      // Error.prototype, which no dynamic value models
      this.d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.d.fnT(), FN_SIG);
      c.i32Const(-6);
      c.i32Eq();
      c.ifVoid();
      // GH #238: Error.prototype is the Error kind's prototype object
      // (identity only; dyn.errProtoGuard stops every other use)
      if (this.d.errProtoLive) {
        c.call(this.d.errorProto(0));
        c.return_();
      } else {
        this.k.deps.fence(c, (x) => this.lit(x, "Error.prototype read through the Error constructor held as a dynamic value is not supported yet"));
      }
      c.end();
      // GH #647: String, Number and Boolean have their own prototype
      // objects (dyn.errorProto); another built-in constructor read
      // from a dynamic value has no prototype model.
      emitConvFnPrototype(this.d, c);
      this.d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.d.fnT(), FN_SIG);
      c.i32Const(-2);
      c.i32Eq();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "reading 'prototype' of a constructor read from a dynamic value (`x.constructor`) is not supported yet"));
      c.end();
      // A generator function's `prototype` is the prototype its generator
      // objects inherit (not a constructor prototype); generator objects
      // here do not look up through it, so using it stops by name.
      this.d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.d.fnT(), FN_PROTO);
      c.i32Const(FN_PROTO_GENERATOR);
      c.i32And();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "a generator function's 'prototype' (the prototype its generator objects inherit) is not supported yet"));
      c.end();
      if (this.d.formlessFns) this.d.stubFence(c, "prototype");
      c.end();
      c.localGet(0);
      c.call(this.fnPrototypeRaw());
    });
  },

  /** fnPrototype without the S132 fence: construction's own read (the
   * Function value throws its EvalError before any prototype is used). */
  fnPrototypeRaw(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "fnPrototype",
      [this.d.dynRef()],
      [this.d.dynRef()],
      [this.k.fnPropsRef(), this.d.objRef(), this.d.entryRef(), this.d.objRef(), this.strRef()],
      (c) => {
        const FP = 1;
        const T = 2;
        const E = 3;
        const P = 4;
        const KEY = 5;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        c.globalGet(this.d.undefinedGlobal());
        c.return_();
        c.end();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_CLOS);
        c.call(this.k.fnPropsEnsure());
        c.localSet(FP);
        this.lit(c, "prototype");
        c.localSet(KEY);
        // enumT (an assigned prototype) or its hidden table
        this.d.objPayload(c, (x) => { x.localGet(FP); x.structGet(this.k.fnPropsT(), 1); });
        c.localTee(T);
        c.localGet(KEY);
        c.call(this.ownEntry());
        c.localTee(E);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(E);
        c.structGet(this.d.entryT(), ENTRY_VALUE);
        c.return_();
        c.end();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_PROTO);
        c.i32Const(3);
        c.i32And();
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        c.globalGet(this.d.undefinedGlobal());
        c.return_();
        c.end();
        this.d.pushNewObj(c, false);
        c.localTee(P);
        c.refCast(this.d.objLinkedT());
        this.lit(c, "constructor");
        c.localGet(0);
        c.i32Const(F_HID);
        c.structNew(this.entryAT());
        c.call(this.hiddenPush());
        this.pushHidden(c, T, (x) => x.localGet(KEY), (x) => this.d.boxObj(x, (y) => y.localGet(P)), F_HID | F_NC);
        c.localGet(T);
        c.localGet(KEY);
        c.call(this.ownEntry());
        c.structGet(this.d.entryT(), ENTRY_VALUE);
      },
    );
  },

  /** %w.om.construct(F, args, what) → `new F(...args)`. */
  construct(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "construct",
      [this.d.dynRef(), this.d.arrRef(), this.strRef()],
      [this.d.dynRef()],
      [this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), I32],
      (c) => {
        const PR = 3;
        const O = 4;
        const R = 5;
        const RK = 6;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        this.throwType(c, (x) => {
          x.localGet(2);
          this.lit(x, " is not a constructor");
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        // A bound function constructs its target with the bound arguments
        // first (its bound `this` is ignored, as in Node).
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-5);
        c.i32Eq();
        c.ifVoid();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_CLOS);
        c.refCast(this.boundT());
        c.structGet(this.boundT(), 0);
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_CLOS);
        c.refCast(this.boundT());
        c.structGet(this.boundT(), 2);
        c.localGet(1);
        c.call(this.concatArgs());
        c.localGet(2);
        c.call(this.construct());
        c.return_();
        c.end();
        // A generator is never a constructor (Node: "G is not a
        // constructor"), though it owns a `prototype`.
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_PROTO);
        c.i32Const(FN_PROTO_GENERATOR);
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) => {
          x.localGet(2);
          this.lit(x, " is not a constructor");
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        // Item 10: a typed-array constructor box builds Node's typed array
        // (dyn-typed-ctor.ts).
        if (this.k.deps.bytesCtor !== undefined) {
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_SIG);
          c.i32Const(TYPED_CTOR_SIG);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          c.localGet(1);
          c.call(this.d.typedCtor.construct());
          c.return_();
          c.end();
        }
        // A builtin's stand-in (SIG -2/-3: a constructor read from a
        // dynamic value, String/Number/Boolean as function values): `new`
        // would build Node's wrapper object or class instance, which this
        // tier does not model.
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-2);
        c.i32Eq();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-3);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "constructing a builtin read as a function value (`new String(...)` builds a wrapper object) is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        // The Error value (SIG -6): its thunk builds the error itself; the
        // receiver object is never seen (and Error.prototype has no model).
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-6);
        c.i32Eq();
        c.ifVoid();
        this.d.boxObj(c, (x) => this.d.pushNewObj(x, false));
        c.call(this.d.thisPush());
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(this.d.callFn());
        c.localSet(R);
        c.call(this.d.thisPop());
        c.localGet(R);
        c.return_();
        c.end();
        c.localGet(0);
        c.call(this.fnPrototypeRaw());
        c.localTee(PR);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifVoid();
        this.throwType(c, (x) => {
          x.localGet(2);
          this.lit(x, " is not a constructor");
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        this.d.boxObj(c, (x) => this.d.pushNewObj(x, false));
        c.localSet(O);
        c.localGet(PR);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        c.localGet(O);
        c.localGet(PR);
        c.call(this.setProto());
        c.drop();
        c.end();
        c.localGet(O);
        c.call(this.d.thisPush());
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(this.d.callFn());
        c.localSet(R);
        c.call(this.d.thisPop());
        c.localGet(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.localTee(RK);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.localGet(RK);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.i32Or();
        c.localGet(RK);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.i32Or();
        c.ifResult(this.d.dynRef());
        c.localGet(R);
        c.else_();
        c.localGet(O);
        c.end();
      },
    );
  },

  /** %w.om.instanceOf(v, F) → i32, or 0 with a TypeError pending. */
  instanceOf(): number {
    const dynT = this.d.dynT();
    return this.fn("instanceOf", [this.d.dynRef(), this.d.dynRef()], [I32], [this.d.dynRef(), this.d.dynRef(), I32, this.d.dynRef(), this.d.arrRef()], (c) => {
      // GH #914: a byte array whose prototype was replaced answers with its
      // new chain; a Symbol.hasInstance method gets the array itself.
      const replaced = bytesProtoLive(this.d);
      const pushChain = (): void => {
        c.localGet(0);
        if (replaced) c.call(bytesChain(this.d));
      };
      const PR = 2;
      const W = 3;
      const G = 4;
      const H = 5;
      const A = 6;
      // GH #238 (review): an error prototype object on the left
      this.d.errProtoGuard(c, (x) => x.localGet(0), "'instanceof' with, on its left,");
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Right-hand side of 'instanceof' is not an object"));
      c.i32Const(0);
      c.return_();
      c.end();
      // The Error constructor read as a value: Node's answer is the
      // value's error-ness (an error from any construction path).
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.d.fnPayload(c, (x) => x.localGet(1));
      c.structGet(this.d.fnT(), FN_SIG);
      c.i32Const(-6);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      if (replaced) c.call(bytesInstance(this.d));
      c.call(this.d.isError());
      c.return_();
      c.end();
      // Item 10: a typed-array constructor box answers from the value's
      // own kind (dyn-typed-ctor.ts); its prototype is not modeled.
      if (this.k.deps.bytesCtor !== undefined) {
        this.d.fnPayload(c, (x) => x.localGet(1));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(TYPED_CTOR_SIG);
        c.i32Eq();
        c.ifVoid();
        pushChain();
        c.localGet(1);
        c.call(this.d.typedCtor.isInstance());
        c.return_();
        c.end();
      }
      c.end();
      // A defined Symbol.hasInstance answers first (its truthiness), on any
      // object; only then must the right side be callable.
      c.localGet(1);
      this.lit(c, SYM_HAS_INSTANCE);
      c.i32Const(0);
      c.call(this.d.keyGet());
      c.localTee(H);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(H);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.d.pushNewArr(c);
      c.localSet(A);
      c.localGet(A);
      c.localGet(0);
      c.call(this.k.deps.arrPush());
      c.localGet(1);
      c.call(this.d.thisPush());
      c.localGet(H);
      c.localGet(A);
      this.lit(c, "[Symbol.hasInstance]");
      c.call(this.d.callFn());
      c.localSet(H);
      c.call(this.d.thisPop());
      c.localGet(H);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(H);
      c.call(this.d.truthy());
      c.return_();
      c.end();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Right-hand side of 'instanceof' is not callable"));
      c.i32Const(0);
      c.return_();
      c.end();
      // GH #647: the Function and Object constructors held as values
      if (replaced) {
        pushChain();
        c.localSet(0);
      }
      c.localGet(0);
      c.localGet(1);
      c.call(builtinInstance(this));
      c.localTee(G);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(G);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(G);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.fnPrototype());
      c.localTee(PR);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Function has non-object prototype 'undefined' in instanceof check"));
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.protoBox());
      c.localSet(W);
      c.block();
      c.loop();
      c.localGet(W);
      c.refIsNull();
      c.brIf(1);
      c.localGet(W);
      c.structGet(dynT, DYN_REF);
      c.localGet(PR);
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(G);
      c.i32Const(1);
      c.i32Add();
      c.localTee(G);
      c.i32Const(100000);
      c.i32GtU();
      c.brIf(1);
      c.localGet(W);
      c.call(this.protoBox());
      c.localSet(W);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      void DYN_NUM;
      void DYN_KIND;
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    fnPrototype: (typeof omConstructPart)["fnPrototype"];
    fnPrototypeRaw: (typeof omConstructPart)["fnPrototypeRaw"];
    construct: (typeof omConstructPart)["construct"];
    instanceOf: (typeof omConstructPart)["instanceOf"];
  }
}
