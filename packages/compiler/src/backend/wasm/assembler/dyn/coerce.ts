/* Assembler part: the conversions of a dyn value. dyn.argStr's argument
 * check, and ECMA-262 ToString, ToNumber and ToPrimitive over a dyn
 * value, with the member lookup they share.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { toNumberThrowingKinds } from "../../to-number-throws.js";
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynCoercePart = {
  /** %w.dyn.argStr(d, name, expected, wide) → string: IrLibFn "dyn.argStr". */
  dynArgStrHelper(): number {
    if (this.dynArgStrFunc !== null) return this.dynArgStrFunc;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, this.strRef, this.strRef, I32], [this.strRef]), "%w.dyn.argStr");
    this.dynArgStrFunc = idx;
    const dynT = this.dyn.dynT();
    const c = new Code();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.strType);
    c.return_();
    c.end();
    c.localGet(3);
    c.ifVoid();
    // a Buffer, typed array or URL Node takes here, in a form this
    // lowering does not carry
    c.localGet(0);
    c.call(this.dyn.isBinaryLike());
    c.localGet(3);
    c.i32Const(2);
    c.i32Eq();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.i32And();
    c.i32Or();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => {
      x.localGet(1);
      this.pushStrLitInto(x, " argument held in a dynamic value as a Buffer, typed array, URL or file descriptor is not supported yet");
      x.call(this.concatHelper());
    }, null);
    c.end();
    c.end();
    // wide 3: Node's own answer for a non-path is not an error (existsSync
    // answers false) — the caller tests for the undefined
    c.localGet(3);
    c.i32Const(3);
    c.i32Eq();
    c.ifVoid();
    c.refNull(this.strType);
    c.return_();
    c.end();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      this.pushStrLitInto(x, 'The "');
      x.localGet(1);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, '" argument must be ');
      x.call(this.concatHelper());
      x.localGet(2);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, ". Received ");
      x.call(this.concatHelper());
      x.localGet(0);
      x.call(this.dyn.specificType());
      x.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    c.refNull(this.strType);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.dyn.toStringCoerce(d) -> str` — `${d}`, ToPrimitive with the
   * string hint (the URLSearchParams USVString conversions): an object's
   * OWN callable toString is called with the object as `this`, then its
   * own valueOf; a primitive answer converts, a throw propagates, and
   * neither giving a primitive is Node's "Cannot convert object to
   * primitive value". An object with no own toString answers the
   * inherited Object.prototype.toString ("[object Object]"). Kinds whose
   * inherited conversion would itself run user code (arrays, functions,
   * buffers, handles, promises) are not modelled and throw by name. Null
   * with the exception pending on a throw. */
  dynToStringCoerceFn(): number {
    if (this.dynCoerceIdx !== null) return this.dynCoerceIdx;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], [this.strRef]), "%w.dyn.toStringCoerce");
    this.dynCoerceIdx = idx;
    const c = new Code();
    const D = 0;
    const K = 1;
    const M = 2;
    const R = 3;
    const vec = this.dynVecInfo();
    if (this.bigModule) {
      // a BigInt's string conversion is its decimal text
      c.localGet(D);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BIGINT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.big.bigType);
      c.call(this.big.toStr10());
      c.return_();
      c.end();
    }
    const isPrim = (local: number): void => {
      // NULL BOOL NUM STR UNDEF
      c.localGet(local);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32LeU();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.i32Or();
    };
    /** Try the own member `name`: a primitive answer returns its string. */
    const tryMember = (name: string): void => {
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(dyn.objT());
      this.pushStrLitInto(c, name);
      c.call(dyn.objGet());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.localGet(D);
      c.call(dyn.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(vec.bufType);
      c.structNew(vec.struct);
      this.pushStrLitInto(c, name);
      c.call(dyn.callFn());
      c.localSet(R);
      c.call(dyn.thisPop());
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.strType);
      c.return_();
      c.end();
      isPrim(R);
      c.ifVoid();
      c.localGet(R);
      c.call(dyn.toStr());
      c.return_();
      c.end();
      c.end();
      c.end();
    };
    c.localGet(D);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    c.localGet(K);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    {
      // no own toString: the inherited one
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(dyn.objT());
      this.pushStrLitInto(c, "toString");
      c.call(dyn.objGet());
      c.refIsNull();
      c.ifVoid();
      c.localGet(D);
      c.call(dyn.toStr());
      c.return_();
      c.end();
      tryMember("toString");
      tryMember("valueOf");
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Cannot convert object to primitive value"), null);
      c.refNull(this.strType);
      c.return_();
    }
    c.end();
    isPrim(D);
    c.ifVoid();
    c.localGet(D);
    c.call(dyn.toStr());
    c.return_();
    c.end();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "converting this dynamic value to a URLSearchParams string is not supported yet"), null);
    c.refNull(this.strType);
    this.mb.setBody(idx, [I32, dyn.dynRef(), dyn.dynRef()], c.bytes());
    return idx;
  },

  /** `%w.dyn.toNumber(d) -> f64` — ECMA-262 ToNumber over a dyn value, a
   * Math member's `any` argument (board #263), as scr_dyn_to_number
   * computes it on the native lanes: an object runs OrdinaryToPrimitive with
   * the NUMBER hint over its OWN members -- a callable valueOf is called
   * with the object as `this`, then toString; a primitive answer converts
   * (jsToNumber), a throw propagates (NaN with the exception pending), and
   * an own toString that is not callable or answers an object is Node's
   * "Cannot convert object to primitive value". With no own toString the
   * inherited conversion decides (jsToNumber: "[object Object]" is NaN, a
   * null-prototype object meets toStr's named refusal); a Symbol or BigInt
   * is to-number-throws.ts's TypeError; every other kind is jsToNumber. */
  dynToNumberFn(): number {
    if (this.dynToNumberIdx !== null) return this.dynToNumberIdx;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], [F64]), "%w.dyn.toNumber");
    this.dynToNumberIdx = idx;
    const c = new Code();
    const D = 0;
    const K = 1;
    const M = 2;
    const R = 3;
    const vec = this.dynVecInfo();
    for (const [kind, message] of toNumberThrowingKinds(this.bigModule)) {
      c.localGet(D);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(kind);
      c.i32Eq();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, message), null);
      c.f64Const(NaN);
      c.return_();
      c.end();
    }
    const isPrim = (local: number): void => {
      // NULL BOOL NUM STR UNDEF
      c.localGet(local);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32LeU();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.i32Or();
    };
    /** Calls the own member in M (a FUNC) with D as `this`: a throw returns
     * NaN (pending), a primitive answer returns its number. */
    const callM = (name: string): void => {
      c.localGet(D);
      c.call(dyn.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(vec.bufType);
      c.structNew(vec.struct);
      this.pushStrLitInto(c, name);
      c.call(dyn.callFn());
      c.localSet(R);
      c.call(dyn.thisPop());
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(CANONICAL_NAN);
      c.return_();
      c.end();
      isPrim(R);
      c.ifVoid();
      c.localGet(R);
      c.call(this.jsToNumberHelper());
      c.return_();
      c.end();
    };
    const getOwn = (name: string): void => this.emitPrimMemberGet(c, D, M, name, (x) => x.f64Const(CANONICAL_NAN));
    const mIsFunc = (): void => {
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
    };
    c.localGet(D);
    c.structGet(dynT, DYN_KIND);
    c.localTee(K);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    {
      getOwn("valueOf");
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      mIsFunc();
      c.ifVoid();
      callM("valueOf");
      c.end();
      c.end();
      getOwn("toString");
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      mIsFunc();
      c.ifVoid();
      callM("toString");
      c.end();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Cannot convert object to primitive value"), null);
      c.f64Const(CANONICAL_NAN);
      c.return_();
      c.end();
      // GH #134: a null-prototype object with neither member inherits
      // none — Node's TypeError, catchable.
      this.emitNullProtoNoPrim(c, D, (x) => x.f64Const(CANONICAL_NAN));
    }
    c.end();
    c.localGet(D);
    c.call(this.jsToNumberHelper());
    this.mb.setBody(idx, [I32, dyn.dynRef(), dyn.dynRef()], c.bytes());
    return idx;
  },

  /** GH #134: with no `toString` member found on the dyn in local `d`, a
   * NULL-PROTOTYPE object inherits no conversion at all — Node's
   * catchable "Cannot convert object to primitive value": set it and
   * return `onPending`'s value from the enclosing function. Nothing in a
   * module that cannot build one. */
  emitNullProtoNoPrim(c: Code, d: number, onPending: (c: Code) => void): void {
    if (!this.nullProtoLive) return;
    const dyn = this.dyn;
    c.localGet(d);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    dyn.objPayload(c, (x) => x.localGet(d));
    c.structGet(dyn.objT(), OBJ_PROTO);
    dyn.protoIsNull(c);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Cannot convert object to primitive value"), null);
    onPending(c);
    c.return_();
    c.end();
  },

  /** Local `m` = the member `name` OrdinaryToPrimitive consults on the
   * object or function in local `d`, or null when there is none to find
   * (the inherited Object.prototype / Function.prototype member then
   * answers): an object's own member, else its A2 prototype chain's, with
   * an accessor read through its getter (`this` = the object; a getter
   * throw returns `onPending`'s value from the enclosing function); a
   * function's own property. */
  emitPrimMemberGet(c: Code, d: number, m: number, name: string, onPending: (c: Code) => void): void {
    // One lookup (dyn.ts), record views included (class-views.ts).
    this.dyn.primMemberInto(c, d, m, name, onPending);
  },

  /** Replaces the dyn in local `l` with its ToPrimitive (number/default
   * hint, %w.dyn.toPrimitive), unwinding when a valueOf / toString
   * threw. */
  emitDynToPrimInPlace(l: number): void {
    const code = this.fn.code;
    code.localGet(l);
    code.call(this.dynToPrimNumFn());
    code.localSet(l);
    this.emitPendingCheck();
  },

  /** `%w.dyn.toPrimitive(d) -> dyn` — ECMA-262 ToPrimitive with the
   * NUMBER / DEFAULT hint (the same order for every ordinary object) over
   * a dyn value, the conversion the binary island operators run on each
   * operand before they add, compare or do arithmetic (board #251, as the
   * native lanes' engine does): an object's OWN callable valueOf is called
   * with the object as `this`, then its own toString; the first primitive
   * answer is the result, a throw propagates (null with the exception
   * pending), and an own toString that is not callable or answers an
   * object after valueOf did not is Node's "Cannot convert object to
   * primitive value". With no own toString the inherited
   * Object.prototype.toString answers, so the object itself is returned
   * and the operator's existing conversion renders it ("[object
   * Object]"). Every other kind is already primitive or keeps its existing
   * conversion, and is returned as is. */
  dynToPrimNumFn(): number {
    if (this.dynToPrimNumIdx !== null) return this.dynToPrimNumIdx;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], [dyn.dynRef()]), "%w.dyn.toPrimitive");
    this.dynToPrimNumIdx = idx;
    const c = new Code();
    const D = 0;
    const K = 1;
    const M = 2;
    const R = 3;
    const S = 4;
    const vec = this.dynVecInfo();
    /** Calls the own member in M (a FUNC) with D as `this`: a throw
     * returns null (pending), a primitive answer is returned. */
    const callM = (name: string): void => {
      c.localGet(D);
      c.call(dyn.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(vec.bufType);
      c.structNew(vec.struct);
      this.pushStrLitInto(c, name);
      c.call(dyn.callFn());
      c.localSet(R);
      c.call(dyn.thisPop());
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      // NULL BOOL NUM STR UNDEF
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32LeU();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(R);
      c.return_();
      c.end();
    };
    const getOwn = (name: string): void => this.emitPrimMemberGet(c, D, M, name, (x) => x.refNull(dynT));
    const mIsFunc = (): void => {
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
    };
    c.localGet(D);
    c.structGet(dynT, DYN_KIND);
    c.localTee(K);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    {
      getOwn("valueOf");
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      mIsFunc();
      c.ifVoid();
      callM("valueOf");
      c.end();
      c.end();
      getOwn("toString");
      // no own toString: the inherited one answers a primitive — except
      // on a null-prototype object, which inherits none (GH #134)
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      this.emitNullProtoNoPrim(c, D, (x) => x.refNull(dynT));
      c.localGet(D);
      c.return_();
      c.end();
      mIsFunc();
      c.ifVoid();
      callM("toString");
      c.end();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Cannot convert object to primitive value"), null);
      c.refNull(dynT);
      c.return_();
    }
    c.end();
    // GH #134: an array's ToPrimitive is Array.prototype.toString (the
    // inherited valueOf answers the array itself), its elements' own
    // conversions running here — before the other operand's.
    c.localGet(K);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(D);
    c.call(dyn.toStrUser());
    c.localTee(S);
    c.refIsNull();
    c.ifVoid();
    c.refNull(dynT);
    c.return_();
    c.end();
    dyn.boxStr(c, (x) => x.localGet(S));
    c.return_();
    c.end();
    c.localGet(D);
    this.mb.setBody(idx, [I32, dyn.dynRef(), dyn.dynRef(), this.strRef], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynArgStrHelper: (typeof dynCoercePart)["dynArgStrHelper"];
    dynToStringCoerceFn: (typeof dynCoercePart)["dynToStringCoerceFn"];
    dynToNumberFn: (typeof dynCoercePart)["dynToNumberFn"];
    emitNullProtoNoPrim: (typeof dynCoercePart)["emitNullProtoNoPrim"];
    emitPrimMemberGet: (typeof dynCoercePart)["emitPrimMemberGet"];
    emitDynToPrimInPlace: (typeof dynCoercePart)["emitDynToPrimInPlace"];
    dynToPrimNumFn: (typeof dynCoercePart)["dynToPrimNumFn"];
  }
}
