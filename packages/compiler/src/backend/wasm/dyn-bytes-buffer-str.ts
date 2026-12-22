/* Buffer's methods that take an encoding, on a marked Buffer held in a
 * dynamic value (dyn-bytes-invoke.ts dispatches): toString, toLocaleString
 * and write. The typed bodies (typed/) are one function per encoding; here
 * its name is known only at run time, so the body chooses among them. An
 * argument whose conversion could run user code, and a text that is no
 * string, stop by name. */
import { Code } from "./code.js";
import { argIsAny, argStr, checkedOffset, stop } from "./dyn-bytes-buffer.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import { I32 } from "./module.js";
import { pushMissingArg } from "./typed/optional-args.js";

/** lib/buffer.js getEncodingOps: each encoding's typed token and the names
 * it goes by, in any case. An encoding's code is its index plus one. */
const ENCODINGS: readonly (readonly [string, readonly string[]])[] = [
  ["utf8", ["utf8", "utf-8"]],
  ["hex", ["hex"]],
  ["base64", ["base64"]],
  ["base64url", ["base64url"]],
  ["latin1", ["latin1", "binary"]],
  ["ascii", ["ascii"]],
  ["utf16le", ["utf16le", "utf-16le", "ucs2", "ucs-2"]],
];

/** `%w.dyn.encodingCode(name) → i32`: 0 for a name Node does not know. */
function encodingCode(f: BytesFrame): number {
  const { b, d } = f;
  return b.cached("encodingCode", [b.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    ENCODINGS.forEach(([, names], at) => {
      names.forEach((name, i) => {
        d.bytes.emitCiEqLit(c, 0, name, 1);
        if (i > 0) c.i32Or();
      });
      c.ifVoid();
      c.i32Const(at + 1);
      c.return_();
      c.end();
    });
    c.i32Const(0);
    b.mb.setBody(idx, [I32], c.bytes());
  });
}

/** J = the code of the encoding named in `S`; throws Node's
 * ERR_UNKNOWN_ENCODING and returns for any other name. */
function encodingOfName(f: BytesFrame, S: number): void {
  const { b, c, d, dynT, J } = f;
  c.localGet(S);
  c.call(encodingCode(f));
  c.localTee(J);
  c.i32Eqz();
  c.ifVoid();
  d.bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => {
    b.deps.lit(x, "Unknown encoding: ");
    x.localGet(S);
    x.call(b.deps.concat());
  }, "ERR_UNKNOWN_ENCODING");
  c.refNull(dynT);
  c.return_();
  c.end();
}

/** Runs `body` for the encoding whose code is in J; each leaves nothing. */
function byEncoding(f: BytesFrame, body: (enc: string) => void): void {
  const { c, J } = f;
  ENCODINGS.forEach(([enc], at) => {
    c.localGet(J);
    c.i32Const(at + 1);
    c.i32Eq();
    c.ifVoid();
    body(enc);
    c.end();
  });
}

/** Stops unless argument `i` is of one of `kinds`. */
function stopUnless(f: BytesFrame, i: number, kinds: readonly number[], what: string): void {
  argIsAny(f, i, kinds);
  f.c.i32Eqz();
  f.c.ifVoid();
  stop(f, what);
  f.c.end();
}

const PLAIN = [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR] as const;

/** toString(encoding, start, end) and toLocaleString, the same function: a
 * Buffer's is its text, a Uint8Array's its elements joined with commas, so
 * an unmarked receiver stops. An empty range answers before the encoding is
 * looked at. */
export function emitBufferToString(f: BytesFrame): void {
  const { b, c, d, N, V, W, F0, F1, S } = f;
  f.stopIfUnmarked();
  stopUnless(f, 0, PLAIN, "an encoding that is no string");
  stopUnless(f, 1, PLAIN, "a start that is no number");
  stopUnless(f, 2, PLAIN, "an end that is no number");
  const empty = (): void => {
    c.ifVoid();
    b.boxStr(c, (x) => b.deps.lit(x, ""));
    c.return_();
    c.end();
  };
  const pushLen = (): void => {
    c.localGet(N);
    c.f64ConvertI32U();
  };
  // Below 0 is 0; an undefined end is the length.
  f.intArg(1, 0, F0);
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  c.f64Const(0);
  c.localSet(F0);
  c.end();
  c.localGet(F0);
  pushLen();
  c.f64Ge();
  // A start at 0 is never past the end: an empty Buffer is '' just below.
  empty();
  f.intArg(2, Infinity, F1);
  c.localGet(F1);
  pushLen();
  c.f64Gt();
  c.ifVoid();
  pushLen();
  c.localSet(F1);
  c.end();
  c.localGet(F1);
  c.localGet(F0);
  c.f64Le();
  empty();
  c.localGet(V);
  c.localGet(F0);
  c.localGet(F1);
  c.call(d.bytes.subarrayHelper("u8"));
  c.localSet(W);
  f.argIs(0, DK.UNDEF);
  c.ifResult(b.deps.strRef());
  b.deps.lit(c, "utf8");
  c.else_();
  f.argAt(0);
  c.call(b.toStr());
  c.end();
  c.localSet(S);
  encodingOfName(f, S);
  byEncoding(f, (enc) => {
    b.boxStr(c, (x) => {
      x.localGet(W);
      x.call(d.bytes.toStrHelper(enc));
    });
    c.return_();
  });
  c.unreachable();
}

/** write(string[, offset[, length]][, encoding]): the offsets, then the
 * encoding, then the text is checked. With no offset the rest is ignored. */
export function emitBufferWrite(f: BytesFrame): void {
  const { b, c, d, dynT, N, V, E, F0, F1, S, R2S } = f;
  f.stopIfUnmarked();
  const pushLen = (): void => {
    c.localGet(N);
    c.f64ConvertI32U();
  };
  const encodingArg = (i: number): void => {
    f.argAt(i);
    c.localSet(E);
  };
  c.globalGet(b.undefinedGlobal());
  c.localSet(E);
  c.f64Const(0);
  c.localSet(F0);
  pushMissingArg(c);
  c.localSet(F1);
  f.argIs(1, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  f.argIs(1, DK.STR);
  f.argIs(2, DK.UNDEF);
  c.i32And();
  c.ifVoid();
  encodingArg(1);
  c.else_();
  checkedOffset(f, 1, "offset", F0, pushLen);
  f.argIs(2, DK.STR);
  c.ifVoid();
  encodingArg(2);
  c.else_();
  f.argIs(2, DK.UNDEF);
  c.i32Eqz();
  c.ifVoid();
  checkedOffset(f, 2, "length", F1, pushLen);
  c.end();
  encodingArg(3);
  c.end();
  c.end();
  c.end();
  // A falsy encoding is utf8.
  b.deps.lit(c, "utf8");
  c.localSet(S);
  c.localGet(E);
  c.call(b.truthy());
  c.ifVoid();
  PLAIN.forEach((kind, i) => {
    c.localGet(E);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(kind);
    c.i32Eq();
    if (i > 0) c.i32Or();
  });
  c.i32Eqz();
  c.ifVoid();
  stop(f, "an encoding that is no string");
  c.end();
  c.localGet(E);
  c.call(b.toStr());
  c.localSet(S);
  c.end();
  encodingOfName(f, S);
  stopUnless(f, 0, [DK.STR], "a text that is no string");
  argStr(f, 0);
  c.localSet(R2S);
  byEncoding(f, (enc) => {
    c.localGet(V);
    c.localGet(R2S);
    c.localGet(F0);
    c.localGet(F1);
    c.call(d.bytes.writeStrHelper(enc));
    c.localSet(F0);
  });
  f.bailIfPending();
  b.boxSureNum(c, (x) => x.localGet(F0));
}
