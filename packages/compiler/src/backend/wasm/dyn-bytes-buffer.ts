/* The methods Buffer redefines, on a dynamic byte array
 * (dyn-bytes-invoke.ts dispatches): indexOf, lastIndexOf, includes and fill
 * of a marked Buffer. A form with no body here (an encoding, an offset that
 * is no number) stops by name. The argument checks here serve Buffer's own
 * methods too (dyn-bytes-buffer-io.ts, dyn-bytes-buffer-str.ts). */
import { argTypeText } from "./dyn-arg-type.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_NUM, DYN_REF } from "./dynb/layout.js";
import { emitFlatCast } from "./stringsb/flat.js";

/** Stops by name: `what` this call was given has no body yet. */
export function stop(f: BytesFrame, what: string): void {
  const { b, c, dynT, method } = f;
  b.deps.fence(c, (x) => b.deps.lit(x, `'Buffer.prototype.${method}' with ${what}, on a Buffer held in a dynamic value, is not supported yet`));
  c.refNull(dynT);
  c.return_();
}

/** Pushes argument `i`, a string, as its text. */
export function argStr(f: BytesFrame, i: number): void {
  f.argAt(i);
  f.c.structGet(f.dynT, DYN_REF);
  emitFlatCast(f.c, f.b.deps.strType());
}

/** Pushes i32: argument `i` is of one of `kinds`. */
export function argIsAny(f: BytesFrame, i: number, kinds: readonly number[]): void {
  kinds.forEach((k, at) => {
    f.argIs(i, k);
    if (at > 0) f.c.i32Or();
  });
}

/** Stops when argument `i`, an encoding, is given. */
function stopIfEncoding(f: BytesFrame, i: number): void {
  f.argIs(i, DK.UNDEF);
  f.c.i32Eqz();
  f.c.ifVoid();
  stop(f, "an encoding");
  f.c.end();
}

/** Throws Node's ERR_INVALID_ARG_TYPE for argument `i` and returns. */
export function throwArgType(f: BytesFrame, i: number, must: string): void {
  const { b, c, dynT, MSG, concat } = f;
  b.deps.lit(c, `The ${must}. Received `);
  f.argAt(i);
  c.call(argTypeText(b));
  c.call(concat);
  c.localSet(MSG);
  f.d.bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => x.localGet(MSG), "ERR_INVALID_ARG_TYPE");
  c.refNull(dynT);
  c.return_();
}

/** lib/buffer.js validateOffset: `into` = argument `i`, which must be a
 * number, an integer, and in 0..`pushMax`; throws and returns otherwise. */
export function checkedOffset(f: BytesFrame, i: number, name: string, into: number, pushMax: () => void): void {
  const { b, c, d, dynT } = f;
  numberArg(f, i, name, into);
  b.deps.lit(c, name);
  c.localGet(into);
  pushMax();
  c.call(d.bytes.validateOffHelper());
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
}

/** internal/validators.js validateNumber: `into` = argument `i`, which must
 * be a number; throws and returns otherwise. */
export function numberArg(f: BytesFrame, i: number, name: string, into: number): void {
  const { c, dynT } = f;
  f.argIs(i, DK.NUM);
  c.i32Eqz();
  c.ifVoid();
  throwArgType(f, i, `"${name}" argument must be of type number`);
  c.end();
  f.argAt(i);
  c.structGet(dynT, DYN_NUM);
  c.localSet(into);
}

/** lib/buffer.js bidirectionalIndexOf: the byteOffset converts first, a
 * number ignores the encoding, and what is no number, string or
 * Uint8Array — a DataView too — throws. */
export function emitBufferSearch(f: BytesFrame): void {
  const { b, c, d, method, V, W, F0, F1, S } = f;
  const fwd = method !== "lastIndexOf";
  f.argIs(1, DK.STR);
  c.ifVoid();
  stop(f, "an encoding");
  c.end();
  argIsAny(f, 1, [DK.NUM, DK.UNDEF, DK.NULL, DK.BOOL]);
  c.i32Eqz();
  c.ifVoid();
  stop(f, "a byteOffset that is no number");
  c.end();
  f.numArg(1, F1);
  f.argIs(0, DK.NUM);
  c.ifVoid();
  f.numArg(0, F0);
  c.localGet(V);
  c.localGet(F0);
  c.localGet(F1);
  c.call(d.bytes.indexOfNumHelper(fwd));
  c.localSet(F0);
  c.else_();
  stopIfEncoding(f, 2);
  f.argIs(0, DK.STR);
  c.ifVoid();
  argStr(f, 0);
  c.localSet(S);
  c.localGet(S);
  c.call(d.bytes.fromStrHelper("utf8", "internal"));
  c.localSet(W);
  c.else_();
  f.argIs(0, DK.BYTES);
  f.argIsDataView(0);
  c.i32Eqz();
  c.i32And();
  c.i32Eqz();
  c.ifVoid();
  throwArgType(f, 0, '"value" argument must be one of type number or string or an instance of Buffer or Uint8Array');
  c.end();
  b.bytesPayloadBytes(c, () => f.argAt(0));
  c.localSet(W);
  c.end();
  c.localGet(V);
  c.localGet(W);
  c.f64Const(1);
  c.localGet(F1);
  c.call(d.bytes.indexOfHelper(fwd));
  c.localSet(F0);
  c.end();
  if (method === "includes") {
    b.boxBool(c, (x) => {
      x.localGet(F0);
      x.f64Const(-1);
      x.f64Ne();
    });
  } else {
    b.boxSureNum(c, (x) => x.localGet(F0));
  }
}

/** lib/buffer.js _fill: the offsets are checked first and an empty range
 * returns the receiver, so what the value is, and any code its conversion
 * runs, matters only after both. */
export function emitBufferFill(f: BytesFrame): void {
  const { b, c, d, N, V, F0, F1, S, W, X: NUM, bailIfPending } = f;
  // A string value takes an encoding: in place of the offset or the end, or
  // after them (never read when there is no offset). Any other ignores it.
  f.argIs(0, DK.STR);
  c.ifVoid();
  f.argIs(1, DK.STR);
  c.ifVoid();
  stop(f, "an encoding");
  c.end();
  f.argIs(1, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  f.argIs(2, DK.STR);
  c.ifVoid();
  stop(f, "an encoding");
  c.end();
  stopIfEncoding(f, 3);
  c.end();
  c.end();

  const pushLen = (): void => {
    c.localGet(N);
    c.f64ConvertI32U();
  };
  c.f64Const(0);
  c.localSet(F0);
  pushLen();
  c.localSet(F1);
  f.argIs(1, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  checkedOffset(f, 1, "offset", F0, () => c.f64Const(Number.MAX_SAFE_INTEGER));
  f.argIs(2, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  checkedOffset(f, 2, "end", F1, pushLen);
  c.end();
  c.localGet(F0);
  c.localGet(F1);
  c.f64Ge();
  c.ifVoid();
  c.localGet(0);
  c.return_();
  c.end();
  c.end();

  /** The checked offsets, both given. */
  const range = (): void => {
    c.localGet(F0);
    c.localGet(F1);
  };
  f.argIs(0, DK.STR);
  c.ifVoid();
  argStr(f, 0);
  c.localSet(S);
  c.localGet(V);
  c.localGet(S);
  range();
  c.call(d.bytes.fillStrHelper("utf8"));
  c.drop();
  c.else_();
  f.argIs(0, DK.BYTES);
  c.ifVoid();
  b.bytesPayloadBytes(c, () => f.argAt(0));
  c.localSet(W);
  // node_buffer.cc's Fill takes the bytes of any view, a DataView's too.
  f.argIsDataView(0);
  c.ifVoid();
  b.bytesLenI32(c, (x) => x.localGet(W));
  c.i32Eqz();
  c.ifVoid();
  stop(f, "an empty DataView");
  c.end();
  c.end();
  c.localGet(V);
  c.localGet(W);
  range();
  b.bytesPayload(c, () => f.argAt(0));
  c.structGet(b.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  c.ifResult(b.deps.strRef());
  b.deps.lit(c, "<Buffer >");
  c.else_();
  b.deps.lit(c, "Uint8Array(0) []");
  c.end();
  c.call(d.bytes.fillCoreHelper());
  c.drop();
  c.else_();
  f.argAt(0);
  c.call(d.toNumber());
  c.localSet(NUM);
  bailIfPending();
  c.localGet(V);
  c.localGet(NUM);
  range();
  c.call(d.bytes.fillNumHelper());
  c.drop();
  c.end();
  c.end();
  bailIfPending();
  c.localGet(0);
}
