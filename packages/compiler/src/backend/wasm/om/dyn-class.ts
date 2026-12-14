/* ObjModel part: `class X extends <dynamic>` (dynClass) and its
 * closure type.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF, FN_NAME, FN_PROTO, FN_SIG, FN_SRC } from "../dynb/layout.js";
import { I32 } from "../module.js";
import { EQ_HEAP } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omDynClassPart = {
  /** The closure of a dynamically derived class: its base, and its own box
   * (set right after the box is built). */
  dynClassT(): number {
    this.dynClassType ??= this.k.mb.openStructType("om:dynClass", [
      { storage: this.d.dynRef(), mutable: false },
      { storage: this.d.dynRef(), mutable: true },
    ]);
    return this.dynClassType;
  },

  /** %w.om.dynClass(P, name) → a class `class name extends P {}` with no
   * members, over a dynamic base: a FUNC whose prototype object inherits
   * P.prototype. Constructing it runs P's construction (the default
   * derived constructor's `super(...args)`) and gives the object the
   * class's prototype; calling it without `new` throws V8's TypeError. */
  dynClass(): number {
    const dynT = this.d.dynT();
    const fnT = this.d.fnT();
    const B = this.dynClassT();
    const thunk = this.fn("dynClassThunk", [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, this.d.arrRef()], [this.d.dynRef()],
      [{ kind: "ref", nullable: true, typeIndex: B }, this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), this.d.dynRef()], (c) => {
        const BC = 2;
        const T = 3;
        const PR = 4;
        const R = 5;
        const TP = 6;
        c.localGet(0);
        c.refCast(B);
        c.localSet(BC);
        c.call(this.d.thisGet());
        c.localSet(T);
        c.localGet(BC);
        c.structGet(B, 1);
        c.call(this.fnPrototype());
        c.localSet(PR);
        // constructed: `this` is the object om.construct made over the
        // class's prototype
        c.localGet(T);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifResult(I32);
        c.localGet(T);
        c.call(this.protoBox());
        c.localTee(TP);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.localGet(TP);
        c.structGet(dynT, DYN_REF);
        c.localGet(PR);
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.end();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.ifVoid();
        this.throwType(c, (x) => {
          this.lit(x, "Class constructor ");
          this.d.fnPayload(x, (y) => {
            y.localGet(BC);
            y.structGet(B, 1);
          });
          x.structGet(this.d.fnT(), FN_NAME);
          this.concat(x);
          this.lit(x, " cannot be invoked without 'new'");
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        // Node constructs the base with new.target = this class (the base
        // sees this class's prototype and overrides from the start; a base
        // returning an object keeps it unlinked). Modeled only for the
        // Object value (which builds a fresh object either way) and another
        // such member-less class (whose own construction applies the same
        // rule); any other base — an ES5 function, the Error value — stops
        // by name.
        c.localGet(BC);
        c.structGet(B, 0);
        c.localTee(R);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifResult(I32);
        this.d.fnPayload(c, (x) => x.localGet(R));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-7);
        c.i32Ne();
        this.d.fnPayload(c, (x) => x.localGet(R));
        c.structGet(this.d.fnT(), FN_SIG);
        c.i32Const(-8);
        c.i32Ne();
        c.i32And();
        c.else_();
        c.i32Const(1);
        c.end();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "constructing a class that extends a constructor held in a dynamic value other than Object (Node runs the base with new.target) is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(BC);
        c.structGet(B, 0);
        c.localGet(1);
        this.lit(c, "super");
        c.call(this.construct());
        c.localTee(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        c.localGet(R);
        c.localGet(PR);
        c.call(this.setProto());
        c.drop();
        c.end();
        c.localGet(R);
      });
    this.k.mb.declareFuncRef(thunk);
    return this.fn("dynClass", [this.d.dynRef(), this.strRef()], [this.d.dynRef()],
      [{ kind: "ref", nullable: true, typeIndex: B }, this.d.dynRef(), this.d.dynRef(), this.d.dynRef()], (c) => {
        const BC = 2;
        const F = 3;
        const PR = 4;
        const PP = 5;
        // A program function whose box does not record whether it owns
        // `prototype` (a method or arrow read off a typed record and
        // converted as a field): whether it constructs is not known here,
        // so the class stops by name rather than guess.
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifResult(I32);
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_PROTO);
        c.i32Const(3);
        c.i32And();
        c.i32Eqz();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SIG);
        c.i32Const(0);
        c.i32GeS();
        c.i32And();
        c.else_();
        c.i32Const(0);
        c.end();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "a class extending a function value whose constructibility this build did not record (a method or arrow converted as a record field) is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        // not a constructor: neither a function nor null, or a function
        // with no [[Construct]] (an arrow, a method: no own prototype)
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifResult(I32);
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_PROTO);
        c.i32Const(3);
        c.i32And();
        c.i32Const(2);
        c.i32Eq();
        // (the Error and Object values have no prototype flag but construct)
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SIG);
        c.i32Const(-6);
        c.i32Ne();
        c.i32And();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SIG);
        c.i32Const(-7);
        c.i32Ne();
        c.i32And();
        c.else_();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Ne();
        c.end();
        c.ifVoid();
        // V8 renders the value without side effects: a primitive as its
        // string, a function as its source text. A function whose source
        // text this build does not keep, and any other object (V8's
        // `#<Object>`-style rendering), stop by name rather than render
        // differently.
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifResult(I32);
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SRC);
        c.refIsNull();
        c.else_();
        c.i32Const(1);
        for (const k of [DK.NUM, DK.STR, DK.BOOL, DK.UNDEF]) {
          c.localGet(0);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(k);
          c.i32Ne();
          c.i32And();
        }
        c.end();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "a class extending a value that is not a constructor, where V8's rendering of that value (its source text) is not kept here, is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.throwType(c, (x) => {
          this.lit(x, "Class extends value ");
          // a function: its kept source text (toStr renders the
          // native-code form, S019); a primitive: its string
          x.localGet(0);
          x.structGet(dynT, DYN_KIND);
          x.i32Const(DK.FUNC);
          x.i32Eq();
          x.ifResult(this.strRef());
          this.d.fnPayload(x, (y) => y.localGet(0));
          x.structGet(fnT, FN_SRC);
          x.refAsNonNull();
          x.else_();
          x.localGet(0);
          x.call(this.d.toStr());
          x.end();
          this.concat(x);
          this.lit(x, " is not a constructor or null");
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "a class extending null is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SIG);
        c.i32Const(-5);
        c.i32Eq();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "a class extending a bound function is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(0);
        c.globalGet(this.d.undefinedGlobal());
        c.structNew(B);
        c.localSet(BC);
        this.d.boxFunc(c, (x) => {
          x.localGet(BC);
          x.refFunc(thunk);
          x.i32Const(-8);
          x.localGet(1);
          x.i32Const(0);
          x.refNull(this.k.deps.strType());
          x.i32Const(1);
          x.structNew(fnT);
        });
        c.localSet(F);
        c.localGet(BC);
        c.localGet(F);
        c.structSet(B, 1);
        c.localGet(F);
        c.call(this.fnPrototype());
        c.localSet(PR);
        // over the Error value: instances answer instanceof Error by their
        // error-ness (om.instanceOf), and Error.prototype has no model
        this.d.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_SIG);
        c.i32Const(-6);
        c.i32Eq();
        c.ifVoid();
        c.localGet(F);
        c.return_();
        c.end();
        c.localGet(0);
        this.lit(c, "prototype");
        c.i32Const(0);
        c.call(this.d.keyGet());
        c.localTee(PP);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        // the base's prototype must be an object or null (V8's TypeError)
        c.localGet(PP);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.localGet(PP);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) => {
          // (V8's text names no value before the property)
          this.lit(x, "Class extends value does not have valid prototype property ");
          x.localGet(PP);
          x.call(this.d.toStr());
          this.concat(x);
        });
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(PR);
        c.localGet(PP);
        c.call(this.setProto());
        c.drop();
        c.localGet(F);
      });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    dynClassT: (typeof omDynClassPart)["dynClassT"];
    dynClass: (typeof omDynClassPart)["dynClass"];
  }
}
