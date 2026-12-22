/* %w.dyn.keyGet's FUNC arm (dynb/key-get.ts runs it after the indexed arms). */
import { F64 } from "../../module.js";
import { TYPED_CTOR_SIG } from "../../dyn-typed-ctor.js";
import { FN_PROTO_GENERATOR } from "../../../../ir/nodes.js";
import { DK, FN_CLOS, FN_SIG, FN_NAME, FN_ARITY, FN_PROTO, FN_PROTO_MEMBERS } from "../layout.js";
import { KEY_ABSENT, KEY_CONSTANT } from "../builtin-ctor-keys.js";
import { pushConvFnConstant, pushConvFnKeyIs, pushKeyIn } from "../conv-fn-members.js";
import type { DynBuilder } from "../../dyn.js";
import type { KeyGetFrame } from "./frame.js";

/** The FUNC arm: the own-property table, `name`, `length`, and the
 * constructor boxes' members. */
export function emitFuncArm(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K, MSG, FP, RESULT } = f;
  // A FUNC box answers its own-property table FIRST (P4: the
  // FN_CLOS-keyed side table above), then the two function-
  // instance members Node defines, `scr_dyn_fn_get` ported: `name`
  // (the empty string when the value is anonymous — C's
  // `d->v.fn.name ? : ""`) and `length` (the declared arity). BOTH
  // are compile-time approximations of Node's answers rather than
  // equal to them — SEMANTICS.md S020 has the cases. A `name`
  // entry IN THE TABLE wins over FN_NAME — the same precedence the
  // rendering side (inspect.ts) needs for a redefined name.
  // Everything else falls through to undefined, C's NULL answer
  // reaching the same place.
  this.arm(c, K, [DK.FUNC], () => {
    // A generator function's `prototype` is what its generator
    // objects inherit; they do not look up through it here, so a
    // read stops by name in every module (with or without the
    // object model).
    c.localGet(1);
    this.deps.lit(c, "prototype");
    c.call(this.deps.strEq());
    this.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.fnT(), FN_PROTO);
    c.i32Const(FN_PROTO_GENERATOR);
    c.i32And();
    c.i32Const(0);
    c.i32Ne();
    c.i32And();
    c.ifVoid();
    if (this.deps.fence !== undefined) {
      this.deps.fence(c, (x) => this.deps.lit(x, "a generator function's 'prototype' (the prototype its generator objects inherit) is not supported yet"));
    }
    c.refNull(dynT);
    c.return_();
    c.end();
    if (this.objModelLive) {
      // Unit U4: an ordinary function's `prototype`, made on first use.
      // (Item 10: not a typed-array constructor box's, which refuses
      // by name below; Node's is the real TypedArray prototype.)
      c.localGet(1);
      this.deps.lit(c, "prototype");
      c.call(this.deps.strEq());
      if (this.deps.bytesCtor !== undefined) {
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(TYPED_CTOR_SIG);
        c.i32Ne();
        c.i32And();
      }
      c.ifVoid();
      c.localGet(0);
      c.call(this.om.fnPrototype());
      c.return_();
      c.end();
    }
    this.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.fnT(), FN_CLOS);
    c.call(this.fnPropsFind());
    c.localTee(FP);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    // enumT first, then hidT — get-shaped surfaces ignore
    // enumerability (design §4's own measured split).
    this.objPayload(c, (x) => {
      x.localGet(FP);
      x.structGet(this.fnPropsT(), 1);
    });
    c.localGet(1);
    c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
    c.localTee(RESULT);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    // Units U3 + U4: an accessor runs with the function as receiver.
    if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
    c.localGet(RESULT);
    c.return_();
    c.end();
    this.objPayload(c, (x) => {
      x.localGet(FP);
      x.structGet(this.fnPropsT(), 2);
    });
    c.localGet(1);
    c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
    c.localTee(RESULT);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    // Units U3 + U4: an accessor runs with the function as receiver.
    if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
    c.localGet(RESULT);
    c.return_();
    c.end();
    c.end();
    c.localGet(1);
    this.deps.lit(c, "name");
    c.call(this.deps.strEq());
    c.ifVoid();
    this.stubFence(c, "name");
    this.boxStr(c, (x) => {
      this.fnPayload(x, (y) => y.localGet(0));
      x.structGet(this.fnT(), FN_NAME);
      x.localTee(MSG);
      x.refIsNull();
      x.ifResult(this.deps.strRef());
      this.deps.lit(x, "");
      x.else_();
      x.localGet(MSG);
      x.end();
    });
    c.return_();
    c.end();
    this.pushIsLength(c, (x) => x.localGet(1));
    c.ifVoid();
    this.stubFence(c, "length");
    // An arity of -1: a callback whose function the compiler could not
    // resolve (several, or none it can name) — its Node length is not
    // known, so the read stops by name.
    this.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.fnT(), FN_ARITY);
    c.i32Const(-1);
    c.i32Eq();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "reading the length of a callback parameter whose function this build cannot resolve (an optional or defaulted parameter makes it differ per function) is not supported yet"));
    c.unreachable();
    c.end();
    this.boxNum(c, (x) => {
      this.fnPayload(x, (y) => y.localGet(0));
      x.structGet(this.fnT(), FN_ARITY);
      x.f64ConvertI32U();
    });
    c.return_();
    c.end();
    if (this.deps.bytesCtor !== undefined) {
      // Unit I: a typed-array / Buffer `constructor` box (FN_SIG
      // TYPED_CTOR_SIG, dyn.bytesCtorFn) answers name and length above and its
      // BYTES_PER_ELEMENT here (1 for Uint8Array and Buffer, 8 for
      // Float64Array, 4 for the 32-bit kinds); every other static member (from, of,
      // prototype, isBuffer, …) refuses by name — the box carries
      // none of them, so undefined would be silently wrong.
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_SIG);
      c.i32Const(TYPED_CTOR_SIG);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      this.deps.lit(c, "BYTES_PER_ELEMENT");
      c.call(this.deps.strEq());
      c.ifVoid();
      this.boxNum(c, (x) => {
        this.fnPayload(x, (y) => y.localGet(0));
        x.structGet(this.fnT(), FN_NAME);
        this.deps.lit(x, "Uint8Array");
        x.call(this.deps.strEq());
        this.fnPayload(x, (y) => y.localGet(0));
        x.structGet(this.fnT(), FN_NAME);
        this.deps.lit(x, "Buffer");
        x.call(this.deps.strEq());
        x.i32Or();
        x.ifResult(F64);
        x.f64Const(1);
        x.else_();
        this.fnPayload(x, (y) => y.localGet(0));
        x.structGet(this.fnT(), FN_NAME);
        this.deps.lit(x, "Float64Array");
        x.call(this.deps.strEq());
        x.ifResult(F64);
        x.f64Const(8);
        x.else_();
        x.f64Const(4);
        x.end();
        x.end();
      });
      c.return_();
      c.end();
      this.deps.lit(c, "reading '");
      c.localGet(1);
      c.call(this.deps.concat());
      this.deps.lit(c, "' of a typed-array constructor read from a dynamic value is not supported yet");
      c.call(this.deps.concat());
      c.localSet(MSG);
      this.deps.fence(c, (x) => x.localGet(MSG));
      c.refNull(this.dynT());
      c.return_();
      c.end();
    }
    // GH #135: a constructor read from a dynamic value (SIG -2/-3,
    // the emitter's ctorGetHelper) carries name and length only;
    // its other members (prototype, statics) refuse by name. For
    // String, Number and Boolean a key Node's function lacks reads
    // undefined (GH #623, conv-fn-members.ts).
    this.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.fnT(), FN_SIG);
    c.i32Const(-2);
    c.i32Eq();
    this.fnPayload(c, (x) => x.localGet(0));
    c.structGet(this.fnT(), FN_SIG);
    c.i32Const(-3);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    pushConvFnKeyIs(this, c, KEY_CONSTANT);
    c.ifVoid();
    pushConvFnConstant(this, c);
    c.end();
    pushConvFnKeyIs(this, c, KEY_ABSENT);
    pushKeyIn(this, c, FN_PROTO_MEMBERS);
    c.i32Eqz();
    c.i32And();
    c.i32Eqz();
    c.ifVoid();
    this.deps.lit(c, "reading '");
    c.localGet(1);
    c.call(this.deps.concat());
    this.deps.lit(c, "' of a constructor read from a dynamic value (`x.constructor`) is not supported yet");
    c.call(this.deps.concat());
    c.localSet(MSG);
    this.deps.fence(c, (x) => x.localGet(MSG));
    c.refNull(this.dynT());
    c.return_();
    c.end();
    c.end();
    // Units U3 + U4: a key the function does not own is read from
    // Function.prototype (then Object.prototype) in Node; neither is
    // modeled as an object here, so with the object model their members
    // stop by name rather than reading undefined. (Calls of call/apply/bind
    // keep their own lowering.) Without it the rest keep S015's answers, but
    // `caller` and `arguments` stop as their dotted reads do
    // (protoFenceGetPropHelper): no function reads undefined there in Node
    // (null, or a TypeError; GH #893).
    pushKeyIn(this, c, this.objModelLive ? FN_PROTO_MEMBERS : ["arguments", "caller"]);
    c.ifVoid();
    this.deps.lit(c, "reading '");
    c.localGet(1);
    c.call(this.deps.concat());
    this.deps.lit(c, "' of a function held as a dynamic value (a Function.prototype member) is not supported yet");
    c.call(this.deps.concat());
    c.localSet(MSG);
    this.deps.fence(c, (x) => x.localGet(MSG));
    c.refNull(this.dynT());
    c.return_();
    c.end();
    c.globalGet(this.undefinedGlobal());
  });
}
