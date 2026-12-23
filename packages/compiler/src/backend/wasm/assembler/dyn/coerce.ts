/* Assembler part: the conversions of a dyn value. dyn.argStr's argument
 * check, and ECMA-262 ToNumber and the operators' ToPrimitive / ToNumeric
 * steps over a dyn value — each through the one ToPrimitive, the
 * DynBuilder's (dynb/to-primitive.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { toNumberThrowingKinds } from "../../to-number-throws.js";
import { FN_PROTO_SRC_TS } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF, FN_PROTO, FN_SIG, FN_SRC, VIEW_SIG, VIEW_TOKEN } from "../../dynb/layout.js";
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

  /** `%w.dyn.toNumber(d) -> f64` — ECMA-262 ToNumber over a dyn value
   * (unary `+`, a Math member's `any` argument, board #263): ToPrimitive
   * with the NUMBER hint (dyn to-primitive.ts: an object's valueOf, then
   * its toString, own or inherited; a throw propagates, NaN with the
   * exception pending), then a Symbol or BigInt answer is
   * to-number-throws.ts's TypeError and every other answer is jsToNumber
   * (an object whose inherited toString answers renders through it). */
  dynToNumberFn(): number {
    if (this.dynToNumberIdx !== null) return this.dynToNumberIdx;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [F64]), "%w.dyn.toNumber");
    this.dynToNumberIdx = idx;
    this.emitDynNumberBody(idx, false);
    return idx;
  },

  /** `%w.dyn.numberCall(d) -> f64` — `Number(d)` (ECMA-262 21.1.1.1):
   * ToNumeric, then a BigInt answer is its nearest double. The same
   * number-hint ToPrimitive as %w.dyn.toNumber, so Number(5n) and
   * Number({ valueOf() { return 5n } }) are both 5; a symbol answer is
   * still ToNumber's TypeError. In a module that holds no bigint it is
   * %w.dyn.toNumber itself. */
  dynNumberCallFn(): number {
    if (!this.bigModule) return this.dynToNumberFn();
    if (this.dynNumberCallIdx !== null) return this.dynNumberCallIdx;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [F64]), "%w.dyn.numberCall");
    this.dynNumberCallIdx = idx;
    this.emitDynNumberBody(idx, true);
    return idx;
  },

  /** `%w.dyn.argNumber(d, own) -> f64` — the libCall dyn.argNumber:
   * declared on first use, its body built once every function is walked
   * (finalizeDynArgNumber). What it does with a value no view answers for,
   * %w.dyn.argNumberOf, is built here. */
  dynArgNumberFn(): number {
    if (this.dynArgNumberFns !== null) return this.dynArgNumberFns.entry;
    const sig = this.mb.funcType([this.dyn.dynRef(), I32], [F64]);
    const entry = this.mb.declareFunc(sig, "%w.dyn.argNumber");
    const rest = this.mb.declareFunc(sig, "%w.dyn.argNumberOf");
    this.dynArgNumberFns = { entry, rest };
    this.emitDynNumberBody(rest, false, true);
    return entry;
  },

  /** `%w.dyn.textless(d) -> i32`, the libCall dyn.textless: declared on first
   * use, its body built once every view sig is known. */
  dynTextlessFn(): number {
    return (this.dynTextlessIdx ??= this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [I32]), "%w.dyn.textless"));
  },

  /** What dynb/to-string.ts stops on: a function box with no source text, or
   * a TypeScript one, and a view of a value that has no dynamic form. */
  finalizeDynTextless(): void {
    if (this.dynTextlessIdx === null) return;
    const c = new Code();
    const { dyn } = this;
    const d = (x: Code): void => x.localGet(0);
    d(c);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    dyn.fnPayload(c, d);
    c.structGet(dyn.fnT(), FN_SIG);
    c.i32Const(0);
    c.i32LtS();
    c.i32Eqz();
    dyn.fnPayload(c, d);
    c.structGet(dyn.fnT(), FN_SRC);
    c.refIsNull();
    dyn.fnPayload(c, d);
    c.structGet(dyn.fnT(), FN_PROTO);
    c.i32Const(FN_PROTO_SRC_TS);
    c.i32And();
    c.i32Or();
    c.i32Const(0);
    c.i32Eq();
    c.i32Eqz();
    c.i32And();
    c.return_();
    c.end();
    if (this.viewSigOpaque.size > 0) {
      dyn.isView(c, d);
      c.ifVoid();
      for (const sig of this.viewSigOpaque) {
        dyn.viewField(c, d, VIEW_SIG);
        c.i32Const(sig);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      }
      c.end();
    }
    c.i32Const(0);
    this.mb.setBody(this.dynTextlessIdx, [], c.bytes());
  },

  /** %w.dyn.argNumber's body: a view that names a function for its number
   * (jsView `number`) is that function's answer, by its sig; any other value
   * is ToNumber, with a function's NaN (emitDynNumberBody). */
  finalizeDynArgNumber(): void {
    if (this.dynArgNumberFns === null) return;
    const { entry, rest } = this.dynArgNumberFns;
    const c = new Code();
    const d = (x: Code): void => x.localGet(0);
    if (this.viewSigNumbers.size > 0) {
      this.dyn.isView(c, d);
      c.ifVoid();
      for (const [sig, name] of this.viewSigNumbers) {
        const fn = this.funcByName.get(name);
        const target = this.funcIndexByName.get(name);
        const param = fn === undefined ? undefined : this.mapTypeSoft(fn.params[0]!.type);
        if (fn === undefined || target === undefined || param?.kind !== "ref") throw new Error(`emitter bug: no function "${name}" for an opaque view's number`);
        this.dyn.viewField(c, d, VIEW_SIG);
        c.i32Const(sig);
        c.i32Eq();
        c.ifVoid();
        c.refNull(this.fnClosPair(fn).clos);
        this.dyn.viewField(c, d, VIEW_TOKEN);
        c.refCastNull(param.typeIndex);
        c.call(target);
        c.return_();
        c.end();
      }
      c.end();
    }
    c.localGet(0);
    c.localGet(1);
    c.call(rest);
    this.mb.setBody(entry, [], c.bytes());
  },

  /** The body of %w.dyn.toNumber (`bigToNum` false) or %w.dyn.numberCall
   * (true, in a module that holds bigints): ToPrimitive with the number
   * hint, NaN with the exception pending when it threw; then a BigInt
   * answer is its double (numberCall) and each kind ToNumber refuses
   * throws; anything else is jsToNumber. With `fnArg` (%w.dyn.argNumber),
   * a function whose inherited toString answers is NaN, its text being no
   * number, unless the second parameter says it may have a conversion of
   * its own that its dynamic form does not know: then it stops by name. */
  emitDynNumberBody(idx: number, bigToNum: boolean, fnArg = false): void {
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const c = new Code();
    const P = fnArg ? 2 : 1;
    c.localGet(0);
    c.call(dyn.toPrimitive("number"));
    c.localTee(P);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.return_();
    c.end();
    if (fnArg) {
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "converting a '() => void' function's result to a number, a function or class that may have a conversion of its own, is not supported yet"));
      c.end();
      c.f64Const(CANONICAL_NAN);
      c.return_();
      c.end();
    }
    if (bigToNum) {
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BIGINT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.big.bigType);
      c.call(this.big.toF64());
      c.return_();
      c.end();
    }
    for (const [kind, message] of toNumberThrowingKinds(this.bigModule)) {
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(kind);
      c.i32Eq();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, message), null);
      c.f64Const(CANONICAL_NAN);
      c.return_();
      c.end();
    }
    c.localGet(P);
    c.call(this.jsToNumberHelper());
    this.mb.setBody(idx, [dyn.dynRef()], c.bytes());
  },

  /** Replaces the dyn in local `l` with its ToPrimitive (number/default
   * hint, dyn to-primitive.ts), unwinding when a valueOf / toString
   * threw. */
  emitDynToPrimInPlace(l: number): void {
    const code = this.fn.code;
    code.localGet(l);
    code.call(this.dyn.toPrimitive("number"));
    code.localSet(l);
    this.emitPendingCheck();
  },

  /** ToNumeric's symbol step over the ToPrimitive answer in local `l`: a
   * symbol is Node's "Cannot convert a Symbol value to a number"
   * TypeError, unwinding (dyn numericSym). Nothing in a module that holds
   * no symbol. */
  emitDynNumericSymCheck(l: number): void {
    if (!this.dyn.symbolsLive()) return;
    const code = this.fn.code;
    code.localGet(l);
    code.call(this.dyn.numericSym());
    code.drop();
    this.emitPendingCheck();
  },

  /** ToNumeric up to its number conversion, in place, for the operators
   * that convert each operand fully before the next (`-`, `*`, `/`, `%`,
   * `**`, unary `-`): ToPrimitive with the number hint, then the symbol
   * check. A BigInt answer stays for the BigInt arm. */
  emitDynToNumericInPlace(l: number): void {
    this.emitDynToPrimInPlace(l);
    this.emitDynNumericSymCheck(l);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dynArgStrHelper: (typeof dynCoercePart)["dynArgStrHelper"];
    dynToNumberFn: (typeof dynCoercePart)["dynToNumberFn"];
    dynNumberCallFn: (typeof dynCoercePart)["dynNumberCallFn"];
    dynArgNumberFn: (typeof dynCoercePart)["dynArgNumberFn"];
    dynTextlessFn: (typeof dynCoercePart)["dynTextlessFn"];
    finalizeDynTextless: (typeof dynCoercePart)["finalizeDynTextless"];
    finalizeDynArgNumber: (typeof dynCoercePart)["finalizeDynArgNumber"];
    emitDynNumberBody: (typeof dynCoercePart)["emitDynNumberBody"];
    emitDynToPrimInPlace: (typeof dynCoercePart)["emitDynToPrimInPlace"];
    emitDynNumericSymCheck: (typeof dynCoercePart)["emitDynNumericSymCheck"];
    emitDynToNumericInPlace: (typeof dynCoercePart)["emitDynToNumericInPlace"];
  }
}
