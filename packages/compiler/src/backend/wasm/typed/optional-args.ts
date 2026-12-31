/* Optional number arguments of the byte-array methods. In JavaScript an
 * argument that is `undefined` is one that was not given, so the helpers in
 * typed/ take no argument count: an f64 parameter holding the slot's
 * undefined (undef.ts, SEMANTICS.md S119) is missing, whether the call left
 * it out (the emitter pushes that undefined) or passed a value that holds
 * it, and the helper puts Node's default there. */
import { UNDEF_F64_BITS } from "../undef.js";
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { BUF, LEN } from "../vec/layout.js";
import type { BytesBuilder } from "../typedarrays.js";

/** Pushes the f64 of an argument that is not given. */
export function pushMissingArg(c: Code): void {
  c.i64Const(UNDEF_F64_BITS);
  c.f64ReinterpretI64();
}

/** Pushes an i32: is the f64 argument in local `x` missing? */
export function emitIsMissing(c: Code, x: number): void {
  c.localGet(x);
  c.i64ReinterpretF64();
  c.i64Const(UNDEF_F64_BITS);
  c.i64Eq();
}

/** Gives the f64 argument in local `x` its default where it is missing. */
export function emitArgDefault(c: Code, x: number, pushDefault: () => void): void {
  emitIsMissing(c, x);
  c.ifVoid();
  pushDefault();
  c.localSet(x);
  c.end();
}

/** `fill(string, offset, end, enc)` and `write(string, offset, length, enc)`
 * with an offset that may be undefined: (b, str s, f64 offset, f64 end or
 * length). lib/buffer.js reads neither the encoding nor the last number when
 * there is no offset: the text goes in as UTF-8, over the whole buffer. */
export function strAtOptionalOffsetHelper(bytes: BytesBuilder, method: "fillStr" | "writeStr", enc: string): number {
  return bytes.cached(`${method}AtOptional:${enc}`, () => {
    const result = method === "fillStr" ? bytes.bytesRef() : F64;
    const body = (e: string): number => (method === "fillStr" ? bytes.fillStrHelper(e) : bytes.writeStrHelper(e));
    const idx = bytes.mb.declareFunc(
      bytes.mb.funcType([bytes.bytesRef(), bytes.strRefN(), F64, F64], [result]),
      `%w.bytes.${method}AtOptional:${enc}`,
    );
    const c = new Code();
    const B = 0, S = 1, OFFSET = 2, LAST = 3;
    emitIsMissing(c, OFFSET);
    c.ifVoid();
    c.localGet(B);
    c.localGet(S);
    c.f64Const(0);
    pushMissingArg(c);
    c.call(body("utf8"));
    c.return_();
    c.end();
    c.localGet(B);
    c.localGet(S);
    c.localGet(OFFSET);
    c.localGet(LAST);
    c.call(body(enc));
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** `Buffer.concat(list, total)` with a total that may be undefined, which
 * is the lengths' sum: (list, f64 total). */
export function concatOptionalLenHelper(bytes: BytesBuilder): number {
  return bytes.cached("concatOptionalLen", () => {
    const idx = bytes.mb.declareFunc(
      bytes.mb.funcType([bytes.bytesVecRef(), F64], [bytes.bytesRef()]),
      "%w.bytes.concatOptionalLen",
    );
    const c = new Code();
    const LIST = 0, TOTAL = 1;
    emitIsMissing(c, TOTAL);
    c.ifVoid();
    c.localGet(LIST);
    c.call(bytes.concatHelper());
    c.return_();
    c.end();
    c.localGet(LIST);
    c.localGet(TOTAL);
    c.call(bytes.concatLenHelper());
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** `Buffer.concat(list, total)` where the list or an element of it may be
 * missing (SEMANTICS.md S119), and the total too: (list, f64 total). Node
 * asks for the list, then the total, unless the list is empty, then looks at
 * every element. */
export function concatCheckedHelper(bytes: BytesBuilder): number {
  return bytes.cached("concatChecked", () => {
    const v = bytes.deps.bytesVec();
    const idx = bytes.mb.declareFunc(
      bytes.mb.funcType([bytes.bytesVecRef(), F64], [bytes.bytesRef()]),
      "%w.bytes.concatChecked",
    );
    const c = new Code();
    const LIST = 0, TOTAL = 1, I = 2;
    const fail = (pushMessage: (x: Code) => void): void => {
      bytes.deps.throwError(c, "%TypeError", "TypeError", pushMessage, "ERR_INVALID_ARG_TYPE");
      c.refNull(bytes.bytesType());
      c.return_();
    };
    c.localGet(LIST);
    c.refIsNull();
    c.ifVoid();
    fail((x) => bytes.deps.lit(x, 'The "list" argument must be an instance of Array. Received undefined'));
    c.end();
    // A total out of range is an error before any element is.
    c.block();
    emitIsMissing(c, TOTAL);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(TOTAL);
    c.f64Floor();
    c.localGet(TOTAL);
    c.f64Ne();
    c.localGet(TOTAL);
    c.f64Const(0);
    c.f64Lt();
    c.i32Or();
    c.localGet(TOTAL);
    c.f64Const(9007199254740991);
    c.f64Gt();
    c.i32Or();
    c.brIf(1);
    c.end();
    c.loop();
    c.localGet(I);
    c.localGet(LIST);
    c.structGet(v.struct, LEN);
    c.i32GeS();
    c.brIf(1);
    c.localGet(LIST);
    c.structGet(v.struct, BUF);
    c.localGet(I);
    c.arrayGet(v.bufType);
    c.refIsNull();
    c.ifVoid();
    fail((x) => {
      bytes.deps.lit(x, 'The "list[');
      x.localGet(I);
      x.f64ConvertI32S();
      x.call(bytes.deps.f64ToStr());
      x.call(bytes.deps.concat());
      bytes.deps.lit(x, ']" argument must be an instance of Buffer or Uint8Array. Received undefined');
      x.call(bytes.deps.concat());
    });
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(LIST);
    c.localGet(TOTAL);
    c.call(concatOptionalLenHelper(bytes));
    bytes.mb.setBody(idx, [I32], c.bytes());
    return idx;
  });
}
