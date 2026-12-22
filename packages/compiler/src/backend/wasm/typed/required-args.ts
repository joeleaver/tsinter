/* A required number argument of the byte-array methods that may hold its
 * slot's undefined (undef.ts, SEMANTICS.md S119). Node names the type where
 * it is undefined and writes the canonical NaN where it converts it. The
 * emitter calls these only for an argument it cannot prove is a number
 * (mayBeSlotUndef); the typed bodies in typed/ are unchanged. */
import { Code } from "../code.js";
import { F64 } from "../module.js";
import type { BytesBuilder } from "../typedarrays.js";
import { emitIsMissing } from "./optional-args.js";
import { CANONICAL_NAN } from "../assembler/consts/layout.js";
import { UNDEF_F64_BITS, UNDEF_F64_SIGN_AND_QUIET } from "../undef.js";

/** Pushes the f64 in local `x` as numberOfSlotHelper has it, calling it
 * only for a NaN: any other number costs one compare. */
export function emitNumberOfSlot(bytes: BytesBuilder, c: Code, x: number): void {
  c.localGet(x);
  c.localGet(x);
  c.f64Eq();
  c.ifResult(F64);
  c.localGet(x);
  c.else_();
  c.localGet(x);
  c.call(numberOfSlotHelper(bytes));
  c.end();
}

/** (f64) → f64: ToNumber of a number slot: undefined, or a NaN arithmetic
 * made of it, is the canonical NaN, so it isn't stored with the slot's own
 * payload. */
export function numberOfSlotHelper(bytes: BytesBuilder): number {
  return bytes.cached("numberOfSlot", () => {
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([F64], [F64]), "%w.bytes.numberOfSlot");
    const c = new Code();
    c.localGet(0);
    c.i64ReinterpretF64();
    c.i64Const(UNDEF_F64_SIGN_AND_QUIET);
    c.i64Or();
    c.i64Const(UNDEF_F64_BITS | UNDEF_F64_SIGN_AND_QUIET);
    c.i64Eq();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    c.localGet(0);
    c.end();
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** (f64) → f64: the NaN a negation left (Assembler.emitNegatedNaN). The
 * undefined pattern, whose operand was a NaN, is quieted; its mirror image,
 * whose operand was a slot's undefined, is NaN negated. */
export function negatedNaNHelper(bytes: BytesBuilder): number {
  return bytes.cached("negatedNaN", () => {
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([F64], [F64]), "%w.negatedNaN");
    const c = new Code();
    const is = (bits: bigint): void => {
      c.localGet(0);
      c.i64ReinterpretF64();
      c.i64Const(bits);
      c.i64Eq();
    };
    is(UNDEF_F64_BITS);
    c.ifVoid();
    c.i64Const(UNDEF_F64_BITS | UNDEF_F64_SIGN_AND_QUIET);
    c.f64ReinterpretI64();
    c.return_();
    c.end();
    is(UNDEF_F64_BITS & 0x7fff_ffff_ffff_ffffn);
    c.ifVoid();
    c.f64Const(CANONICAL_NAN);
    c.f64Neg();
    c.return_();
    c.end();
    c.localGet(0);
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** Fills the exception cell with Node's ERR_INVALID_ARG_TYPE and returns a
 * dummy from the helper where the argument in local `x` is missing. */
function emitRequire(bytes: BytesBuilder, c: Code, x: number, message: string): void {
  emitIsMissing(c, x);
  c.ifVoid();
  emitThrowArgType(bytes, c, message);
  c.end();
}

function emitThrowArgType(bytes: BytesBuilder, c: Code, message: string): void {
  bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => bytes.deps.lit(x, `${message}. Received undefined`), "ERR_INVALID_ARG_TYPE");
  c.f64Const(0);
  c.return_();
}

const numberExpected = (name: string): string => `The "${name}" argument must be of type number`;

/** `readUIntLE(offset, byteLength)` and its relatives: the offset's type is
 * checked first, then the byte length. */
export function readVarRequiredHelper(bytes: BytesBuilder, kind: string): number {
  return bytes.cached(`readNumVarRequired:${kind}`, () => {
    const body = bytes.readNumVarHelper(kind);
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([bytes.bytesRef(), F64, F64], [F64]), `%w.bytes.readNumVarRequired:${kind}`);
    const c = new Code();
    const B = 0, OFFSET = 1, BL = 2;
    emitRequire(bytes, c, OFFSET, numberExpected("offset"));
    emitRequire(bytes, c, BL, numberExpected("byteLength"));
    c.localGet(B);
    c.localGet(OFFSET);
    c.localGet(BL);
    c.call(body);
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** `writeUIntLE(value, offset, byteLength)` and its relatives. Node's order:
 * the byte length; then, for a width over one byte, the value's range; then
 * the offset's type. A bad byte length that is a number is the body's. */
export function writeVarRequiredHelper(bytes: BytesBuilder, kind: string): number {
  return bytes.cached(`writeNumVarRequired:${kind}`, () => {
    const body = bytes.writeNumVarHelper(kind);
    const range = bytes.writeNumVarRangeHelper(kind);
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([bytes.bytesRef(), F64, F64, F64], [F64]), `%w.bytes.writeNumVarRequired:${kind}`);
    const c = new Code();
    const B = 0, VALUE = 1, OFFSET = 2, BL = 3;
    emitRequire(bytes, c, BL, numberExpected("byteLength"));
    emitIsMissing(c, OFFSET);
    c.localGet(BL);
    c.f64Trunc();
    c.localGet(BL);
    c.f64Eq();
    c.i32And();
    c.localGet(BL);
    c.f64Const(1);
    c.f64Ge();
    c.i32And();
    c.localGet(BL);
    c.f64Const(6);
    c.f64Le();
    c.i32And();
    c.ifVoid();
    c.localGet(BL);
    c.f64Const(1);
    c.f64Ne();
    c.ifVoid();
    c.localGet(VALUE);
    c.localGet(BL);
    c.call(range);
    c.drop();
    bytes.deps.pending(c);
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.end();
    emitThrowArgType(bytes, c, numberExpected("offset"));
    c.end();
    c.localGet(B);
    c.localGet(VALUE);
    c.localGet(OFFSET);
    c.localGet(BL);
    c.call(body);
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** `buf.indexOf(value, byteOffset)`, `lastIndexOf` and `includes` with a
 * number-typed value: undefined is neither a number nor a string. */
export function indexOfValueRequiredHelper(bytes: BytesBuilder, fwd: boolean): number {
  return bytes.cached(`indexOfNumRequired:${fwd}`, () => {
    const body = bytes.indexOfNumHelper(fwd);
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([bytes.bytesRef(), F64, F64], [F64]), `%w.bytes.indexOfNumRequired:${fwd}`);
    const c = new Code();
    const B = 0, VALUE = 1, OFFSET = 2;
    emitRequire(bytes, c, VALUE, 'The "value" argument must be one of type number or string or an instance of Buffer or Uint8Array');
    c.localGet(B);
    c.localGet(VALUE);
    c.localGet(OFFSET);
    c.call(body);
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}
