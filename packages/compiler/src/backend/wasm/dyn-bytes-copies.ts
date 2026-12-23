/* The methods of a dynamic byte array that copy or write its elements
 * (dyn-bytes-invoke.ts dispatches): at, slice, subarray, with, toReversed,
 * reverse, copyWithin, set, and Uint8Array's fill. Indexes convert as
 * ToIntegerOrInfinity, elements as ToNumber then mod 256 (`setElem`). */
import { arrGetLive } from "./dyn-array.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import { DK, DYN_KIND } from "./dynb/layout.js";

/** `$bytes`'s fields. */
const BUF = 0;
const OFF = 1;

/** `into` = the relative index in f64 local `from`, clamped to [0, N]. */
function relIndex(f: BytesFrame, from: number, into: number): void {
  const { b, c, N } = f;
  c.localGet(from);
  c.localGet(N);
  c.call(b.relIdx());
  c.localSet(into);
}

function pushOffset(f: BytesFrame, bytes: number, at: number): void {
  const { c, d } = f;
  c.localGet(bytes);
  c.structGet(d.bytes.bytesType(), OFF);
  c.localGet(at);
  c.i32Add();
}

function pushStorage(f: BytesFrame, bytes: number): void {
  f.c.localGet(bytes);
  f.c.structGet(f.d.bytes.bytesType(), BUF);
}

export function emitBytesAt(f: BytesFrame): void {
  const { b, c, d, N, V, F0 } = f;
  f.intArg(0, 0, F0);
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  c.localGet(N);
  c.f64ConvertI32U();
  c.localGet(F0);
  c.f64Add();
  c.localSet(F0);
  c.end();
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.localGet(F0);
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Ge();
  c.i32Or();
  c.ifVoid();
  c.globalGet(b.undefinedGlobal());
  c.return_();
  c.end();
  b.boxSureNum(c, (x) => {
    x.localGet(V);
    x.localGet(F0);
    x.call(d.bytes.get("u8"));
  });
}

/** slice (a Uint8Array's copies, a Buffer's is a view) and subarray (a
 * view on both). */
export function emitBytesRange(f: BytesFrame): void {
  const { c, d, V, W, F0, F1, method } = f;
  if (method === "slice" && !d.sliceUnmarked) f.stopIfUnmarked();
  f.intArg(0, 0, F0);
  f.intArg(1, Infinity, F1);
  const view = (): void => {
    c.localGet(V);
    c.localGet(F0);
    c.localGet(F1);
    c.call(d.bytes.subarrayHelper("u8"));
    c.localSet(W);
  };
  if (method === "subarray") {
    view();
  } else {
    f.pushMarked(c);
    c.ifVoid();
    view();
    c.else_();
    c.localGet(V);
    c.localGet(F0);
    c.localGet(F1);
    c.call(d.bytes.sliceHelper("u8", "receiver"));
    c.localSet(W);
    c.end();
  }
  f.box((x) => x.localGet(W), f.pushMarked);
}

/** with: a Uint8Array on a Buffer too, as Node's. */
export function emitBytesWith(f: BytesFrame): void {
  const { c, d, V, W, F0, F1, bailIfPending } = f;
  f.intArg(0, 0, F0);
  f.numArg(1, F1);
  c.localGet(V);
  c.localGet(F0);
  c.localGet(F1);
  c.call(d.bytes.withHelper("u8"));
  c.localSet(W);
  bailIfPending();
  f.box((x) => x.localGet(W), (x) => x.i32Const(0));
}

/** toReversed: a Uint8Array on a Buffer too, as Node's. */
export function emitBytesToReversed(f: BytesFrame): void {
  f.box(
    (x) => {
      x.localGet(f.V);
      x.call(f.d.bytes.toReversedHelper("u8"));
    },
    (x) => x.i32Const(0),
  );
}

export function emitBytesReverse(f: BytesFrame): void {
  const { c, d, N, V, W, J } = f;
  // The reversed copy, back over the receiver.
  c.localGet(V);
  c.call(d.bytes.toReversedHelper("u8"));
  c.localSet(W);
  c.i32Const(0);
  c.localSet(J);
  pushStorage(f, V);
  pushOffset(f, V, J);
  pushStorage(f, W);
  pushOffset(f, W, J);
  c.localGet(N);
  c.arrayCopy(d.bytes.bufType(), d.bytes.bufType());
  c.localGet(0);
}

export function emitBytesCopyWithin(f: BytesFrame): void {
  const { c, d, N, V, I, J, B, F0, F1 } = f;
  const buf = d.bytes.bufType();
  f.intArg(0, 0, F0);
  relIndex(f, F0, I);
  f.intArg(1, 0, F0);
  f.intArg(2, Infinity, F1);
  relIndex(f, F0, J);
  relIndex(f, F1, B);
  // B = min(end - start, N - target): how many bytes move.
  c.localGet(B);
  c.localGet(J);
  c.i32Sub();
  c.localSet(B);
  c.localGet(B);
  c.localGet(N);
  c.localGet(I);
  c.i32Sub();
  c.i32GtS();
  c.ifVoid();
  c.localGet(N);
  c.localGet(I);
  c.i32Sub();
  c.localSet(B);
  c.end();
  c.localGet(B);
  c.i32Const(0);
  c.i32GtS();
  c.ifVoid();
  pushStorage(f, V);
  pushOffset(f, V, I);
  pushStorage(f, V);
  pushOffset(f, V, J);
  c.localGet(B);
  c.arrayCopy(buf, buf);
  c.end();
  c.localGet(0);
}

/** Uint8Array's fill: relative, clamped indexes. A Buffer's offsets are
 * absolute and checked, so an unmarked receiver runs only a call both
 * classes answer alike: a value that is no string or object, and either no
 * offsets or in-range integer ones. */
export function emitBytesFill(f: BytesFrame): void {
  const { c, d, N, V, B, X, F0, F1, ARGC, argIs } = f;
  // The value: a number, boolean, null or undefined.
  argIs(0, DK.NUM);
  argIs(0, DK.BOOL);
  c.i32Or();
  argIs(0, DK.NULL);
  c.i32Or();
  argIs(0, DK.UNDEF);
  c.i32Or();
  c.localSet(B);
  const inRange = (i: number): void => {
    argIs(i, DK.NUM);
    c.ifVoid();
    f.numArg(i, F0);
    c.localGet(F0);
    c.localGet(F0);
    c.f64Trunc();
    c.f64Eq();
    c.localGet(F0);
    c.f64Const(0);
    c.f64Ge();
    c.i32And();
    c.localGet(F0);
    c.localGet(N);
    c.f64ConvertI32U();
    c.f64Le();
    c.i32And();
    c.localGet(B);
    c.i32And();
    c.localSet(B);
    c.else_();
    argIs(i, DK.UNDEF);
    c.localGet(B);
    c.i32And();
    c.localSet(B);
    c.end();
  };
  inRange(1);
  inRange(2);
  // An undefined start makes a Buffer ignore the end.
  argIs(1, DK.UNDEF);
  argIs(2, DK.UNDEF);
  c.i32Eqz();
  c.i32And();
  c.localGet(ARGC);
  c.i32Const(3);
  c.i32GeU();
  c.i32And();
  c.localGet(B);
  c.i32Eqz();
  c.i32Or();
  c.ifVoid();
  f.stopIfUnmarked();
  c.end();
  f.numArg(0, X);
  f.intArg(1, 0, F0);
  f.intArg(2, Infinity, F1);
  c.localGet(V);
  c.localGet(X);
  c.localGet(F0);
  c.localGet(F1);
  c.call(d.bytes.fillElemHelper("u8"));
  c.drop();
  c.localGet(0);
}

/** set(source, offset): from a plain array or another byte array. A string
 * or another array-like stops by name; a number or boolean has no elements. */
export function emitBytesSet(f: BytesFrame): void {
  const { b, c, d, N, V, W, I, J, K, A, F0, E, dynT, argAt, bailIfPending } = f;
  const buf = d.bytes.bufType();
  const throwRange = (): void => {
    b.deps.throwError(c, "%RangeError", "RangeError", (x) => b.deps.lit(x, "offset is out of bounds"));
    c.refNull(dynT);
    c.return_();
  };
  f.intArg(1, 0, F0);
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  throwRange();
  c.end();
  argAt(0);
  c.localTee(E);
  c.structGet(dynT, DYN_KIND);
  c.localSet(K);
  // A DataView has no `length`: no elements, as a number has none.
  f.argIsDataView(0);
  c.ifVoid();
  c.i32Const(DK.NUM);
  c.localSet(K);
  c.end();
  const kindIs = (k: number): void => {
    c.localGet(K);
    c.i32Const(k);
    c.i32Eq();
  };
  kindIs(DK.NULL);
  kindIs(DK.UNDEF);
  c.i32Or();
  c.ifVoid();
  b.pushToObjectFail(c);
  c.refNull(dynT);
  c.return_();
  c.end();
  kindIs(DK.ARR);
  kindIs(DK.BYTES);
  c.i32Or();
  kindIs(DK.NUM);
  c.i32Or();
  kindIs(DK.BOOL);
  c.i32Or();
  c.i32Eqz();
  c.ifVoid();
  b.deps.fence(c, (x) => b.deps.lit(x, "'TypedArray.prototype.set' from a source that is no array or byte array, on a typed array held in a dynamic value, is not supported yet"));
  c.refNull(dynT);
  c.return_();
  c.end();
  // J = the source's length.
  c.i32Const(0);
  c.localSet(J);
  kindIs(DK.BYTES);
  c.ifVoid();
  b.bytesPayloadBytes(c, (x) => x.localGet(E));
  c.localSet(W);
  b.bytesLenI32(c, (x) => x.localGet(W));
  c.localSet(J);
  c.end();
  kindIs(DK.ARR);
  c.ifVoid();
  b.arrPayload(c, (x) => x.localGet(E));
  c.localSet(A);
  b.arrLen(c, (x) => x.localGet(A));
  c.localSet(J);
  c.end();
  c.localGet(F0);
  c.localGet(J);
  c.f64ConvertI32U();
  c.f64Add();
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Gt();
  c.ifVoid();
  throwRange();
  c.end();
  c.localGet(F0);
  c.i32TruncF64S();
  c.localSet(I);
  kindIs(DK.BYTES);
  c.ifVoid();
  c.i32Const(0);
  c.localSet(K);
  pushStorage(f, V);
  pushOffset(f, V, I);
  pushStorage(f, W);
  pushOffset(f, W, K);
  c.localGet(J);
  c.arrayCopy(buf, buf);
  c.globalGet(b.undefinedGlobal());
  c.return_();
  c.end();
  c.localGet(I);
  c.localSet(K);
  c.i32Const(0);
  c.localSet(I);
  f.forLoop(
    () => c.localGet(J),
    () => {
      c.localGet(A);
      c.localGet(I);
      c.call(arrGetLive(b));
      c.call(d.toNumber());
      c.localSet(F0);
      bailIfPending();
      c.localGet(V);
      c.localGet(K);
      c.localGet(I);
      c.i32Add();
      c.f64ConvertI32U();
      c.localGet(F0);
      c.call(d.bytes.setElem("u8"));
    },
  );
  c.globalGet(b.undefinedGlobal());
}
