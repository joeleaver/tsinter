/* The methods only a Buffer has, on a marked Buffer held in a dynamic value
 * (dyn-bytes-invoke.ts dispatches): equals, compare, copy, toJSON, swap16 /
 * 32 / 64, and the number reads and writes. The typed bodies (typed/) take
 * arguments their static types have proved; here each argument is checked
 * and converted first, in lib/buffer.js's and lib/internal/buffer.js's
 * order. `write` is in dyn-bytes-buffer-str.ts. */
import { Code } from "./code.js";
import { argIsAny, checkedOffset, numberArg, throwArgType } from "./dyn-bytes-buffer.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import { DK, DYN_KIND, DYN_REF } from "./dynb/layout.js";
import { pushMissingArg } from "./typed/optional-args.js";

/** What a method does; `kind` is the typed bodies' token for the width,
 * sign and byte order. */
type IoOp =
  | { op: "equals" | "compare" | "copy" | "toJSON" }
  | { op: "swap"; width: number }
  | { op: "read" | "write" | "readFloat" | "writeFloat" | "readVar" | "writeVar"; kind: string };

/** Every method here by name; `Uint` is Node's alias of `UInt`. */
export const BUFFER_IO_METHODS: ReadonlyMap<string, IoOp> = new Map<string, IoOp>([
  ["equals", { op: "equals" }],
  ["compare", { op: "compare" }],
  ["copy", { op: "copy" }],
  ["toJSON", { op: "toJSON" }],
  ...[16, 32, 64].map((bits): [string, IoOp] => [`swap${bits}`, { op: "swap", width: bits / 8 }]),
  ...(["read", "write"] as const).flatMap((op) => numberMethods(op)),
]);

function numberMethods(op: "read" | "write"): [string, IoOp][] {
  const out: [string, IoOp][] = [];
  for (const [word, sign] of [["UInt", "u"], ["Uint", "u"], ["Int", "i"]] as const) {
    out.push([`${op}${word}8`, { op, kind: `${sign}8` }]);
    for (const end of ["LE", "BE"]) {
      const order = end.toLowerCase();
      for (const bits of [16, 32]) out.push([`${op}${word}${bits}${end}`, { op, kind: `${sign}${bits}${order}` }]);
      out.push([`${op}${word}${end}`, { op: `${op}Var`, kind: `${sign}${order}` }]);
    }
  }
  for (const end of ["LE", "BE"]) {
    out.push([`${op}Float${end}`, { op: `${op}Float`, kind: `f32${end.toLowerCase()}` }]);
    out.push([`${op}Double${end}`, { op: `${op}Float`, kind: `f64${end.toLowerCase()}` }]);
  }
  return out;
}

/** Throws Node's TypeError unless argument `i` is a Uint8Array or a Buffer;
 * W = its bytes. */
function bytesArg(f: BytesFrame, i: number, name: string): void {
  const { b, c, W } = f;
  f.argIs(i, DK.BYTES);
  f.argIsDataView(i);
  c.i32Eqz();
  c.i32And();
  c.i32Eqz();
  c.ifVoid();
  throwArgType(f, i, `"${name}" argument must be an instance of Buffer or Uint8Array`);
  c.end();
  b.bytesPayloadBytes(c, () => f.argAt(i));
  c.localSet(W);
}

/** Boxes the f64 a typed body left, or returns with its exception. */
function boxNumResult(f: BytesFrame): void {
  f.c.localSet(f.F0);
  f.bailIfPending();
  f.b.boxSureNum(f.c, (x) => x.localGet(f.F0));
}

/** compare(target, targetStart, targetEnd, sourceStart, sourceEnd). */
function emitCompare(f: BytesFrame): void {
  const { b, c, d, V, W, F0, F1, X, Y } = f;
  bytesArg(f, 0, "target");
  const slot = (i: number, name: string, into: number, pushMax: () => void, pushDefault: () => void): void => {
    f.argIs(i, DK.UNDEF);
    c.ifVoid();
    pushDefault();
    c.localSet(into);
    c.else_();
    checkedOffset(f, i, name, into, pushMax);
    c.end();
  };
  const zero = (): void => c.f64Const(0);
  const anyLen = (): void => c.f64Const(Number.MAX_SAFE_INTEGER);
  const lenOf = (at: number) => (): void => {
    b.bytesLenI32(c, (x) => x.localGet(at));
    c.f64ConvertI32U();
  };
  slot(1, "targetStart", F0, anyLen, zero);
  slot(2, "targetEnd", F1, lenOf(W), lenOf(W));
  slot(3, "sourceStart", X, anyLen, zero);
  slot(4, "sourceEnd", Y, lenOf(V), lenOf(V));
  for (const at of [V, W, F0, F1, X, Y]) c.localGet(at);
  c.call(d.bytes.compareBufHelper());
  boxNumResult(f);
}

/** W = the bytes of argument 0, copy's target: any typed array's or
 * DataView's. A 32-bit array's are a byte view over its storage. */
function copyTarget(f: BytesFrame): void {
  const { b, c, d, dynT, W, X, B } = f;
  f.argIs(0, DK.BYTES);
  c.ifVoid();
  b.bytesPayloadBytes(c, () => f.argAt(0));
  c.localSet(W);
  c.else_();
  if (b.typedLive) {
    f.argAt(0);
    c.localSet(f.M);
    c.localGet(f.M);
    c.structGet(dynT, DYN_KIND);
    c.localSet(B);
    b.isTyped(c, f.M, B);
    c.ifVoid();
    const payload = (field: number): void => {
      c.localGet(f.M);
      c.structGet(dynT, DYN_REF);
      c.refCast(b.typedT());
      c.structGet(b.typedT(), field);
    };
    payload(1);
    c.localSet(B);
    b.typedElemSize(c, B);
    b.typedLength(c, f.M);
    c.f64Mul();
    c.localSet(X);
    payload(0);
    c.localSet(W);
    c.localGet(W);
    c.call(d.bytes.abOfViewHelper());
    c.localGet(W);
    c.call(d.bytes.byteOffset());
    c.i32Const(1);
    c.localGet(X);
    c.call(d.bytes.abViewHelper("u8", "internal"));
    c.localSet(W);
    c.else_();
  }
  throwArgType(f, 0, '"target" argument must be an instance of Buffer or Uint8Array');
  if (b.typedLive) c.end();
  c.end();
}

/** copy(target, targetStart, sourceStart, sourceEnd): each index converts
 * (lib/buffer.js toInteger) and is checked before the next one converts. */
function emitCopy(f: BytesFrame): void {
  const { b, c, d, dynT, N, V, W, F0, F1, X, Y } = f;
  copyTarget(f);
  const slot = (i: number, name: string, into: number, pushMax: () => void): void => {
    f.argIs(i, DK.UNDEF);
    c.ifVoid();
    pushMissingArg(c);
    c.localSet(into);
    c.else_();
    f.numArg(i, into);
    // An integer passes whatever its size; what converts must be a safe one.
    f.argIs(i, DK.NUM);
    c.i32Eqz();
    c.localGet(into);
    c.f64Const(Number.MAX_SAFE_INTEGER);
    c.f64Gt();
    c.localGet(into);
    c.f64Const(Number.MIN_SAFE_INTEGER);
    c.f64Lt();
    c.i32Or();
    c.i32And();
    c.ifVoid();
    c.f64Const(0);
    c.localSet(into);
    c.end();
    d.bytes.emitFloorOrZero(c, into, Y);
    c.localSet(into);
    b.deps.lit(c, name);
    c.localGet(into);
    pushMax();
    c.call(d.bytes.validateOffHelper());
    c.i32Eqz();
    c.ifVoid();
    c.refNull(dynT);
    c.return_();
    c.end();
    c.end();
  };
  const noMax = (): void => c.f64Const(-1);
  slot(1, "targetStart", F0, noMax);
  slot(2, "sourceStart", F1, () => {
    c.localGet(N);
    c.f64ConvertI32U();
  });
  slot(3, "sourceEnd", X, noMax);
  for (const at of [V, W, F0, F1, X]) c.localGet(at);
  c.call(d.bytes.copyHelper());
  boxNumResult(f);
}

/** `{ type: "Buffer", data: [...] }`. */
function emitToJson(f: BytesFrame): void {
  const { b, c, d, V, N, I, OUT } = f;
  b.pushNewArr(c);
  c.localSet(OUT);
  f.forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(OUT);
      b.boxSureNum(c, (x) => {
        x.localGet(V);
        x.localGet(I);
        x.f64ConvertI32U();
        x.call(d.bytes.get("u8"));
      });
      c.call(b.arrPush());
    },
  );
  c.localGet(OUT);
  c.call(b.cached("bufferJson", [b.arrRef()], [b.dynRef()], (idx) => {
    const x = new Code();
    const O = 1;
    b.pushNewObj(x, false);
    x.localSet(O);
    x.localGet(O);
    b.deps.lit(x, "type");
    b.boxStr(x, (y) => b.deps.lit(y, "Buffer"));
    x.call(b.objPut());
    x.localGet(O);
    b.deps.lit(x, "data");
    b.boxArr(x, (y) => y.localGet(0));
    x.call(b.objPut());
    b.boxObj(x, (y) => y.localGet(O));
    b.mb.setBody(idx, [b.objRef()], x.bytes());
  }));
}

/** Pushes i32: the byte length in `at` is one Node reads or writes. */
function byteLengthOk(f: BytesFrame, at: number): void {
  const { c } = f;
  c.localGet(at);
  c.f64Trunc();
  c.localGet(at);
  c.f64Eq();
  c.localGet(at);
  c.f64Const(1);
  c.f64Ge();
  c.i32And();
  c.localGet(at);
  c.f64Const(6);
  c.f64Le();
  c.i32And();
}

/** `into` = argument `i`, the byte length of a variable-width read or
 * write, 1 to 6. Node's boundsError floors any other value before it names
 * the type, so a conversion that throws comes first. */
function byteLengthArg(f: BytesFrame, i: number, into: number): void {
  const { c, d, dynT } = f;
  f.argIs(i, DK.NUM);
  c.i32Eqz();
  c.ifVoid();
  f.numArg(i, into);
  throwArgType(f, i, '"byteLength" argument must be of type number');
  c.end();
  f.numArg(i, into);
  byteLengthOk(f, into);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(into);
  c.call(d.bytes.byteLengthErrorHelper());
  c.refNull(dynT);
  c.return_();
  c.end();
}

/** F0 = argument `i`, an offset that may be left out. */
function optionalOffset(f: BytesFrame, i: number, into: number): void {
  const { c } = f;
  f.argIs(i, DK.UNDEF);
  c.ifVoid();
  pushMissingArg(c);
  c.localSet(into);
  c.else_();
  numberArg(f, i, "offset", into);
  c.end();
}

/** Where argument `i`, the offset, is none of `kinds`, runs the value check
 * alone: a write wider than a byte checks its value before the offset. */
function valueRangeFirst(f: BytesFrame, i: number, kinds: readonly number[], check: () => void): void {
  const { c } = f;
  argIsAny(f, i, kinds);
  c.i32Eqz();
  c.ifVoid();
  check();
  c.drop();
  f.bailIfPending();
  c.end();
}

function emitNumber(f: BytesFrame, io: Extract<IoOp, { kind: string }>): void {
  const { c, d, V, F0, F1, X } = f;
  const { op, kind } = io;
  switch (op) {
    case "read": case "readFloat":
      optionalOffset(f, 0, F0);
      c.localGet(V);
      c.localGet(F0);
      c.call(op === "read" ? d.bytes.readNumHelper(kind) : d.bytes.readNumFloatHelper(kind));
      break;
    case "readVar":
      f.argIs(0, DK.UNDEF);
      c.ifVoid();
      throwArgType(f, 0, '"offset" argument must be of type number');
      c.end();
      byteLengthArg(f, 1, F1);
      numberArg(f, 0, "offset", F0);
      c.localGet(V);
      c.localGet(F0);
      c.localGet(F1);
      c.call(d.bytes.readNumVarHelper(kind));
      break;
    case "write": case "writeFloat":
      f.numArg(0, X);
      if (op === "write" && !kind.endsWith("8")) {
        valueRangeFirst(f, 1, [DK.NUM, DK.UNDEF], () => {
          c.localGet(X);
          c.call(d.bytes.writeNumRangeHelper(kind));
        });
      }
      optionalOffset(f, 1, F0);
      c.localGet(V);
      c.localGet(X);
      c.localGet(F0);
      c.call(op === "write" ? d.bytes.writeNumHelper(kind) : d.bytes.writeNumFloatHelper(kind));
      break;
    case "writeVar":
      byteLengthArg(f, 2, F1);
      f.numArg(0, X);
      c.localGet(F1);
      c.f64Const(1);
      c.f64Ne();
      c.ifVoid();
      valueRangeFirst(f, 1, [DK.NUM], () => {
        c.localGet(X);
        c.localGet(F1);
        c.call(d.bytes.writeNumVarRangeHelper(kind));
      });
      c.end();
      numberArg(f, 1, "offset", F0);
      c.localGet(V);
      c.localGet(X);
      c.localGet(F0);
      c.localGet(F1);
      c.call(d.bytes.writeNumVarHelper(kind));
      break;
  }
  boxNumResult(f);
}

/** The body of a name in BUFFER_IO_METHODS. */
export function emitBufferIo(f: BytesFrame): void {
  const { b, c, d, V, W } = f;
  const io = BUFFER_IO_METHODS.get(f.method)!;
  f.stopIfUnmarked();
  switch (io.op) {
    case "equals":
      bytesArg(f, 0, "otherBuffer");
      b.boxBool(c, (x) => {
        x.localGet(V);
        x.localGet(W);
        x.call(d.bytes.equalsHelper("u8"));
      });
      return;
    case "compare":
      return emitCompare(f);
    case "copy":
      return emitCopy(f);
    case "toJSON":
      return emitToJson(f);
    case "swap":
      c.localGet(V);
      c.call(d.bytes.swapHelper(io.width));
      c.drop();
      f.bailIfPending();
      c.localGet(0);
      return;
    default:
      return emitNumber(f, io);
  }
}
