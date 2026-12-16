/* Assembler part: the conversions of a dyn value. dyn.argStr's argument
 * check, and ECMA-262 ToNumber and the operators' ToPrimitive / ToNumeric
 * steps over a dyn value — each through the one ToPrimitive, the
 * DynBuilder's (dynb/to-primitive.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { toNumberThrowingKinds } from "../../to-number-throws.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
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
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], [F64]), "%w.dyn.toNumber");
    this.dynToNumberIdx = idx;
    const c = new Code();
    const P = 1;
    c.localGet(0);
    c.call(dyn.toPrimitive("number"));
    c.localTee(P);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.return_();
    c.end();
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
    return idx;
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
    emitDynToPrimInPlace: (typeof dynCoercePart)["emitDynToPrimInPlace"];
    emitDynNumericSymCheck: (typeof dynCoercePart)["emitDynNumericSymCheck"];
    emitDynToNumericInPlace: (typeof dynCoercePart)["emitDynToNumericInPlace"];
  }
}
