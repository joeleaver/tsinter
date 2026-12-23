/* Node's Buffer constructor read from a Buffer held in a dynamic value
 * (dyn-typed-ctor.ts dispatches): `new v.constructor(x)`, and the same call
 * without `new`, which lib/buffer.js answers alike. A number is a size, as
 * for Buffer.alloc; a string is its bytes in the encoding given; an Array,
 * a typed array and a DataView are what `new Uint8Array(x)` makes of them,
 * as a Buffer. A byte array whose prototype was replaced is read as the
 * object it is (dyn-buffer-from-object.ts). Any other object stops by name,
 * as it does there. */
import { Code } from "./code.js";
import { argTypeText } from "./dyn-arg-type.js";
import { bufferFromObject, FIRST_ARGUMENT } from "./dyn-buffer-from-object.js";
import { byEncoding, encodingCode } from "./dyn-bytes-buffer-str.js";
import type { DynBuilder } from "./dyn.js";
import { bytesProtoLive, pushHasBytesLink } from "./dynb/bytes-proto.js";
import type { BytesMethodDeps } from "./dynb/deps.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "./dynb/layout.js";
import { F64, I32 } from "./module.js";
import { emitFlatCast } from "./stringsb/flat.js";

/** Does the module make Buffers that carry their class? Only there can a
 * dynamic value hold one, and so its constructor. */
export function bufferCtorLive(b: DynBuilder): boolean {
  return b.deps.bytesMethods?.bytes.marks.live === true;
}

/** `%w.dyn.bufferCtor(args) → dyn`: `Buffer(...args)`, or null with an error
 * pending. `u8From`: newFromDyn("u8") of dyn-typed-ctor.ts. */
export function bufferCtor(b: DynBuilder, u8From: () => number): number {
  const d = b.deps.bytesMethods as BytesMethodDeps;
  const { bytes } = d;
  return b.cached("bufferCtor", [b.arrRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const dynT = b.dynT();
    const [ARGS, A, ENC, K, J, N, S, W] = [0, 1, 2, 3, 4, 5, 6, 7] as const;
    const kindIs = (kind: number): void => {
      c.localGet(K);
      c.i32Const(kind);
      c.i32Eq();
    };
    const encodingIsStr = (): void => {
      c.localGet(ENC);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
    };
    const pushStr = (at: number): void => {
      c.localGet(at);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, b.deps.strType());
    };
    const fail = (className: "%TypeError" | "%RangeError", code: string, text: string, pushRest: (c: Code) => void): void => {
      bytes.deps.throwError(c, className, className.slice(1), (x) => {
        b.deps.lit(x, text);
        pushRest(x);
        x.call(b.deps.concat());
      }, code);
      c.refNull(dynT);
      c.return_();
    };
    const received = (x: Code): void => {
      x.localGet(A);
      x.call(argTypeText(b));
    };
    /** Returns W as a dynamic value, or null when it could not be made. */
    const done = (): void => {
      c.localGet(W);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      b.deps.boxU8(c, (x) => x.localGet(W), { derived: true });
      c.return_();
    };
    ([[A, 0], [ENC, 1]] as const).forEach(([into, i]) => {
      c.i32Const(i);
      b.arrLen(c, (x) => x.localGet(ARGS));
      c.i32LtU();
      c.ifResult(b.dynRef());
      b.arrGet(c, (x) => x.localGet(ARGS), (x) => x.i32Const(i));
      c.else_();
      c.globalGet(b.undefinedGlobal());
      c.end();
      c.localSet(into);
    });
    c.localGet(A);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);

    kindIs(DK.NUM);
    c.ifVoid();
    encodingIsStr();
    c.ifVoid();
    fail("%TypeError", "ERR_INVALID_ARG_TYPE", 'The "string" argument must be of type string. Received ', received);
    c.end();
    // Buffer.alloc's validateNumber; NaN fails both comparisons.
    c.localGet(A);
    c.structGet(dynT, DYN_NUM);
    c.localTee(N);
    c.f64Const(0);
    c.f64Ge();
    c.localGet(N);
    c.f64Const(Number.MAX_SAFE_INTEGER);
    c.f64Le();
    c.i32And();
    c.i32Eqz();
    c.ifVoid();
    fail("%RangeError", "ERR_OUT_OF_RANGE", `The value of "size" is out of range. It must be >= 0 && <= ${Number.MAX_SAFE_INTEGER}. Received `, (x) => {
      x.localGet(N);
      x.call(bytes.numReceivedHelper());
    });
    c.end();
    c.localGet(N);
    c.call(bytes.newLen("u8", "Buffer"));
    c.localSet(W);
    done();
    c.end();

    kindIs(DK.STR);
    c.ifVoid();
    // An encoding that is no string, or an empty one, is utf8.
    c.i32Const(0);
    c.localSet(J);
    encodingIsStr();
    c.ifVoid();
    pushStr(ENC);
    c.localTee(S);
    c.arrayLen();
    c.ifVoid();
    c.localGet(S);
    c.call(encodingCode(b, bytes));
    c.localTee(J);
    c.i32Eqz();
    c.ifVoid();
    fail("%TypeError", "ERR_UNKNOWN_ENCODING", "Unknown encoding: ", (x) => x.localGet(S));
    c.end();
    c.end();
    c.end();
    pushStr(A);
    c.localSet(S);
    c.localGet(J);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(S);
    c.call(bytes.fromStrHelper("utf8", "Buffer"));
    c.localSet(W);
    c.end();
    byEncoding(c, J, (enc) => {
      c.localGet(S);
      c.call(bytes.fromStrHelper(enc, "Buffer"));
      c.localSet(W);
    });
    done();
    c.end();

    [DK.UNDEF, DK.NULL, DK.BOOL, DK.FUNC].forEach((kind, i) => {
      kindIs(kind);
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    fail("%TypeError", "ERR_INVALID_ARG_TYPE", FIRST_ARGUMENT, received);
    c.end();

    // Node reads `valueOf` and `length` off the argument here, and a byte
    // array with a replaced prototype has its new prototype's.
    if (bytesProtoLive(b)) {
      pushHasBytesLink(b, c, A);
      c.ifVoid();
      c.localGet(A);
      c.localGet(ENC);
      c.call(bufferFromObject(b, d, idx, u8From));
      c.return_();
      c.end();
    }
    // A fresh copy, over whose storage the Buffer is made.
    c.localGet(A);
    c.call(u8From());
    c.call(bytes.asBuffer());
    c.localSet(W);
    done();
    c.unreachable();
    b.mb.setBody(idx, [b.dynRef(), b.dynRef(), I32, I32, F64, b.deps.strRef(), b.deps.bytesRefU8()], c.bytes());
  });
}
