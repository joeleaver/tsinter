/* Buffer's methods that take an encoding, on a marked Buffer held in a
 * dynamic value (dyn-bytes-invoke.ts dispatches): toString, toLocaleString
 * and write. The typed bodies (typed/) are one function per encoding; here
 * its name is known only at run time, so the body chooses among them. An
 * argument of toString whose conversion could run user code stops by name. */
import { Code } from "./code.js";
import { argIsAny, argStr, checkedOffset, stop } from "./dyn-bytes-buffer.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import type { DynBuilder } from "./dyn.js";
import type { BytesMethodDeps } from "./dynb/deps.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import { I32 } from "./module.js";
import { pushMissingArg } from "./typed/optional-args.js";
import type { BytesBuilder } from "./typedarrays.js";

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
export function encodingCode(b: DynBuilder, bytes: BytesBuilder): number {
  return b.cached("encodingCode", [b.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    ENCODINGS.forEach(([, names], at) => {
      names.forEach((name, i) => {
        bytes.emitCiEqLit(c, 0, name, 1);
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
 * ERR_UNKNOWN_ENCODING, which shows what `pushShown` leaves (the name),
 * and returns for any other name. */
function encodingOfName(f: BytesFrame, S: number, pushShown = (x: Code): void => x.localGet(S)): void {
  const { b, c, d, dynT, J } = f;
  c.localGet(S);
  c.call(encodingCode(b, d.bytes));
  c.localTee(J);
  c.i32Eqz();
  c.ifVoid();
  d.bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => {
    b.deps.lit(x, "Unknown encoding: ");
    pushShown(x);
    x.call(b.deps.concat());
  }, "ERR_UNKNOWN_ENCODING");
  c.refNull(dynT);
  c.return_();
  c.end();
}

/** Runs `body` for the encoding whose code is in local `J`; each leaves
 * nothing. */
export function byEncoding(c: Code, J: number, body: (enc: string) => void): void {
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

/** A Buffer's toString(encoding, start, end) and toLocaleString, the same
 * function. An empty range answers before the encoding is looked at. */
export function emitBufferToString(f: BytesFrame): void {
  const { b, c, d, N, V, W, F0, F1, S } = f;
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
  byEncoding(c, f.J, (enc) => {
    b.boxStr(c, (x) => {
      x.localGet(W);
      x.call(d.bytes.toStrHelper(enc));
    });
    c.return_();
  });
  c.unreachable();
}

/** `%w.dyn.encodingShown(encoding) → str`: how Node's error shows an
 * encoding it does not know, util.format's %s: an object without a toString
 * of its own is inspected, anything else is its text. */
function encodingShown(b: DynBuilder, d: BytesMethodDeps): number {
  return b.cached("encodingShown", [b.dynRef()], [b.deps.strRef()], (idx) => {
    const c = new Code();
    const K = 1;
    c.localGet(0);
    c.structGet(b.dynT(), DYN_KIND);
    c.localSet(K);
    c.localGet(K);
    c.call(b.kindIsPrim());
    c.localGet(0);
    c.call(b.fmtSUser());
    c.i32Or();
    c.ifResult(b.deps.strRef());
    c.localGet(0);
    c.call(b.toStrUser());
    c.else_();
    c.localGet(0);
    c.f64Const(0);
    c.call(d.inspectS());
    c.end();
    b.mb.setBody(idx, [I32], c.bytes());
  });
}

/** write(string[, offset[, length]][, encoding]): the offsets, then the
 * encoding, then the text is checked. With no offset the rest is ignored. */
export function emitBufferWrite(f: BytesFrame): void {
  const { b, c, d, dynT, N, V, E, F0, F1, S, R2S } = f;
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
  // An object converts as `encoding + ""` does, its own methods run.
  c.localGet(E);
  c.call(b.toPrimitive("number"));
  c.localTee(f.R);
  c.refIsNull();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(f.R);
  c.call(b.toStrUser());
  c.localSet(S);
  f.bailIfPending();
  c.end();
  encodingOfName(f, S, (x) => {
    x.localGet(E);
    x.call(encodingShown(b, d));
  });
  f.argIs(0, DK.STR);
  c.i32Eqz();
  c.ifVoid();
  d.bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => b.deps.lit(x, "argument must be a string"), "ERR_INVALID_ARG_TYPE");
  c.refNull(dynT);
  c.return_();
  c.end();
  argStr(f, 0);
  c.localSet(R2S);
  byEncoding(c, f.J, (enc) => {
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
