/* The methods Buffer redefines, on a dynamic byte array
 * (dyn-bytes-invoke.ts dispatches): indexOf, lastIndexOf, includes and fill
 * of a marked Buffer, and toString / toLocaleString. A form with no body
 * here (an encoding, an offset that is no number) stops by name. */
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import { DK, DYN_REF } from "./dynb/layout.js";
import { emitFlatCast } from "./stringsb/flat.js";

function stop(f: BytesFrame, what: string): void {
  const { b, c, dynT, method } = f;
  b.deps.fence(c, (x) => b.deps.lit(x, `'Buffer.prototype.${method}' with ${what}, on a Buffer held in a dynamic value, is not supported yet`));
  c.refNull(dynT);
  c.return_();
}

/** Pushes argument `i`, a string, as its text. */
function argStr(f: BytesFrame, i: number): void {
  f.argAt(i);
  f.c.structGet(f.dynT, DYN_REF);
  emitFlatCast(f.c, f.b.deps.strType());
}

/** Stops unless argument `i` is absent, undefined or a number. */
function numberOrAbsent(f: BytesFrame, i: number, what: string): void {
  const { c } = f;
  f.argIs(i, DK.NUM);
  f.argIs(i, DK.UNDEF);
  c.i32Or();
  c.i32Eqz();
  c.ifVoid();
  stop(f, what);
  c.end();
}

export function emitBufferSearch(f: BytesFrame): void {
  const { b, c, d, method, V, W, F0, F1, S } = f;
  const fwd = method !== "lastIndexOf";
  numberOrAbsent(f, 1, "a byteOffset that is no number, or an encoding");
  f.argIs(2, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  stop(f, "an encoding");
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
  f.argIs(0, DK.STR);
  c.ifVoid();
  argStr(f, 0);
  c.localSet(S);
  c.localGet(S);
  c.call(d.bytes.fromStrHelper("utf8"));
  c.localSet(W);
  c.else_();
  f.argIs(0, DK.BYTES);
  c.i32Eqz();
  c.ifVoid();
  stop(f, "a value that is no number, string or byte array");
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
    b.boxNum(c, (x) => x.localGet(F0));
  }
}

export function emitBufferFill(f: BytesFrame): void {
  const { b, c, d, V, J, F0, F1, S, W, X: NUM, bailIfPending } = f;
  numberOrAbsent(f, 1, "an offset that is no number, or an encoding");
  numberOrAbsent(f, 2, "an end that is no number, or an encoding");
  f.argIs(3, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  stop(f, "an encoding");
  c.end();
  f.numArg(1, F0);
  f.numArg(2, F1);
  // The typed bodies count the offsets given: an undefined offset leaves
  // the end unread.
  c.i32Const(0);
  c.localSet(J);
  f.argIs(1, DK.NUM);
  c.ifVoid();
  c.i32Const(1);
  c.localSet(J);
  f.argIs(2, DK.NUM);
  c.ifVoid();
  c.i32Const(2);
  c.localSet(J);
  c.end();
  c.end();
  const rest = (): void => {
    c.localGet(J);
    c.localGet(F0);
    c.localGet(F1);
  };
  f.argIs(0, DK.STR);
  c.ifVoid();
  argStr(f, 0);
  c.localSet(S);
  c.localGet(V);
  c.localGet(S);
  rest();
  c.call(d.bytes.fillStrHelper("utf8"));
  c.drop();
  c.else_();
  f.argIs(0, DK.BYTES);
  c.ifVoid();
  b.bytesPayloadBytes(c, () => f.argAt(0));
  c.localSet(W);
  c.localGet(V);
  c.localGet(W);
  rest();
  c.call(d.bytes.fillHelper());
  c.drop();
  c.else_();
  f.argAt(0);
  c.call(d.toNumber());
  c.localSet(NUM);
  bailIfPending();
  c.localGet(V);
  c.localGet(NUM);
  rest();
  c.call(d.bytes.fillNumHelper());
  c.drop();
  c.end();
  c.end();
  bailIfPending();
  c.localGet(0);
}

/** toString() and toLocaleString(): a Buffer's is its UTF-8 text, a
 * Uint8Array's its elements joined with commas, so an unmarked receiver
 * stops. An encoding or a range stops by name. */
export function emitBufferToString(f: BytesFrame): void {
  const { b, c, d, V } = f;
  for (const i of [0, 1, 2]) {
    f.argIs(i, DK.UNDEF);
    c.i32Eqz();
    c.ifVoid();
    stop(f, "arguments");
    c.end();
  }
  f.stopIfUnmarked();
  b.boxStr(c, (x) => {
    x.localGet(V);
    x.call(d.bytes.toStrHelper("utf8"));
  });
}
