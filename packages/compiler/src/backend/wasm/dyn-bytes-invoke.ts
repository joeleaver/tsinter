/* The methods of a Uint8Array or Buffer held in a dynamic value: what
 * `%w.dyn.invoke:<method>`'s BYTES arm (dynb/invoke-rawb/bytes.ts) calls.
 *
 * Each name is a function of its own, `%w.dyn.bytesInvoke:<method>(recv,
 * args, what)`, built when a call of that name is compiled, so a module
 * carries only the methods it calls. The methods that only read elements
 * share the plain array's bodies (dyn-arr-callbacks.ts, dyn-arr-search.ts)
 * through ArrInvokeFrame's element readers; the ones that copy or write are
 * in dyn-bytes-copies.ts, sort in dyn-bytes-sort.ts, and the names Buffer
 * redefines in dyn-bytes-buffer.ts; the ones only a Buffer has are in
 * dyn-bytes-buffer-io.ts and dyn-bytes-buffer-str.ts. A DataView never gets here. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { emitCallbackWalk, emitFindLast, emitReduce } from "./dyn-arr-callbacks.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";
import { emitIndexSearch, emitJoin } from "./dyn-arr-search.js";
import { emitBufferFill, emitBufferSearch } from "./dyn-bytes-buffer.js";
import { BUFFER_IO_METHODS, emitBufferIo } from "./dyn-bytes-buffer-io.js";
import { emitBufferToString, emitBufferWrite } from "./dyn-bytes-buffer-str.js";
import {
  emitBytesAt, emitBytesCopyWithin, emitBytesFill, emitBytesRange, emitBytesReverse, emitBytesSet, emitBytesToReversed, emitBytesWith,
} from "./dyn-bytes-copies.js";
import { emitBytesSort } from "./dyn-bytes-sort.js";
import { dataViewPayloadT } from "./dyn-typed-ctor.js";
import type { BytesMethodDeps } from "./dynb/deps.js";
import { invokeFrame, invokeLocals, type InvokeFrame } from "./dynb/invoke-rawb/frame.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_NUM, DYN_REF } from "./dynb/layout.js";
import { F64, I32 } from "./module.js";

/** Methods whose first argument is called per element with the second as
 * its `this`. */
const CALLBACK_METHODS: ReadonlySet<string> = new Set([
  "forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
]);

/** The methods a Buffer has and a Uint8Array has not. */
export const BUFFER_ONLY_METHODS: ReadonlySet<string> = new Set([...BUFFER_IO_METHODS.keys(), "write"]);

/** The methods `invoke` answers on a byte array. */
export const BYTES_METHODS: ReadonlySet<string> = new Set([
  ...CALLBACK_METHODS, "reduce", "reduceRight",
  "at", "indexOf", "lastIndexOf", "includes", "join", "toString", "toLocaleString",
  "slice", "subarray", "set", "fill", "copyWithin", "reverse", "sort", "with", "toReversed", "toSorted",
  "hasOwnProperty", "propertyIsEnumerable", "isPrototypeOf",
  ...BUFFER_ONLY_METHODS,
]);

/** The frame of a byte array method: invokeRaw's (dynb/invoke-rawb/frame.ts)
 * plus the bytes. */
export interface BytesFrame extends InvokeFrame {
  readonly b: DynBuilder;
  readonly d: BytesMethodDeps;
  /** bytes local: the receiver's `$bytes`; N is its length. */
  readonly V: number;
  /** bytes local: a second `$bytes`. */
  readonly W: number;
  /** f64 local: a third number. */
  readonly X: number;
  /** Pushes i32: is the receiver marked as a Buffer. */
  readonly pushMarked: (c: Code) => void;
  /** f64 local: a fourth number. */
  readonly Y: number;
  /** Boxes the `$bytes` `push` leaves, as a Buffer where `pushIsBuffer`
   * leaves 1. */
  readonly box: (push: (c: Code) => void, pushIsBuffer: (c: Code) => void) => void;
  /** `into` = ToNumber of argument `i`; returns null when it threw. */
  readonly numArg: (i: number, into: number) => void;
  /** `into` = ToIntegerOrInfinity of argument `i`, or `dflt` when it is
   * absent or undefined. */
  readonly intArg: (i: number, dflt: number, into: number) => void;
  /** Pushes i32: argument `i`'s kind is `kind`. */
  readonly argIs: (i: number, kind: number) => void;
  /** Pushes i32: argument `i` is a DataView, whose kind is BYTES too. A
   * DataView is no array of bytes to any method that takes one but `fill`. */
  readonly argIsDataView: (i: number) => void;
  /** Stops where a Uint8Array and a Buffer would answer differently and the
   * receiver carries no Buffer mark. */
  readonly stopIfUnmarked: () => void;
}

/** SEMANTICS.md S037: a Buffer made by a Node API can reach dynamic code
 * without its mark, and then nothing tells it from a Uint8Array. A method
 * the two classes answer differently stops here instead of guessing. The
 * one place that knows: delete the calls when every Buffer is marked. */
function emitUnmarkedStop(f: InvokeFrame, b: DynBuilder, pushMarked: (c: Code) => void): void {
  const { c, dynT, method } = f;
  pushMarked(c);
  c.i32Eqz();
  c.ifVoid();
  b.deps.fence(c, (x) =>
    b.deps.lit(x, `'${method}' with these arguments on a byte array held in a dynamic value: it may be a Buffer or a Uint8Array, which answer differently, and tsinter can't tell which; this is not supported yet`));
  c.refNull(dynT);
  c.return_();
  c.end();
}

function bytesFrame(b: DynBuilder, d: BytesMethodDeps, method: string, c: Code): BytesFrame {
  const f = invokeFrame(b, method, c);
  const V = 21;
  const W = 22;
  const X = 23;
  const Y = 24;
  const pushMarked = (x: Code): void => {
    b.bytesPayload(x, (y) => y.localGet(0));
    x.structGet(b.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  };
  const numArg = (i: number, into: number): void => {
    f.argAt(i);
    c.call(argNumber(b, d));
    c.localSet(into);
    f.bailIfPending();
  };
  const argIs = (i: number, kind: number): void => {
    f.argAt(i);
    c.structGet(f.dynT, DYN_KIND);
    c.i32Const(kind);
    c.i32Eq();
  };
  const argIsDataView = (i: number): void => {
    f.argAt(i);
    c.structGet(f.dynT, DYN_REF);
    c.refTest(dataViewPayloadT(b));
  };
  const intArg = (i: number, dflt: number, into: number): void => {
    argIs(i, DK.UNDEF);
    c.ifVoid();
    c.f64Const(dflt);
    c.localSet(into);
    c.else_();
    numArg(i, into);
    c.localGet(into);
    c.localGet(into);
    c.f64Ne();
    c.ifVoid();
    c.f64Const(0);
    c.localSet(into);
    c.end();
    c.localGet(into);
    c.f64Trunc();
    c.localSet(into);
    c.end();
  };
  return {
    ...f, b, d, V, W, X, Y, pushMarked, numArg, argIs, argIsDataView, intArg,
    // `derived`: the receiver is a dynamic byte array already, whose own box
    // counted (dynb/bytes-dyn.ts).
    box: (push, pushIsBuffer) => b.boxBytes(c, (x) => b.pushNewBytesPayload(x, push, pushIsBuffer, "derived")),
    stopIfUnmarked: () => emitUnmarkedStop(f, b, pushMarked),
  };
}

/** The plain array's frame over the bytes: every element is present, reads
 * as a number, and the length never changes. */
function asArrFrame(f: BytesFrame): ArrInvokeFrame {
  const { b, c, d, V, W, N, I, R, OUT, J, F0, bailIfPending } = f;
  const elem = (cursor: number): void =>
    b.boxSureNum(c, (x) => {
      x.localGet(V);
      x.localGet(cursor);
      x.f64ConvertI32U();
      x.call(d.bytes.get("u8"));
    });
  /** W[cursor] = the number `push` leaves. */
  const store = (cursor: number, push: () => void): void => {
    c.localGet(W);
    c.localGet(cursor);
    c.f64ConvertI32U();
    push();
    c.call(d.bytes.setElem("u8"));
  };
  const newBytes = (pushLen: () => void): void => {
    pushLen();
    c.f64ConvertI32U();
    // GH #901: map and filter keep the receiver's class, so marking this needs V passed along with the length.
    c.call(d.bytes.newLen("u8", "receiver"));
    c.localSet(W);
  };
  const boxResult = (): void => f.box((x) => x.localGet(W), f.pushMarked);
  return {
    ...f,
    elemGet: elem,
    elemHas: elem,
    elemMove: elem,
    elemLive: elem,
    elemPresent: () => c.i32Const(1),
    liveLen: () => c.localGet(N),
    loadArr: () => undefined,
    collect: {
      mapBegin: () => newBytes(() => c.localGet(N)),
      mapStore: () => {
        c.localGet(R);
        c.call(d.toNumber());
        c.localSet(F0);
        bailIfPending();
        store(I, () => c.localGet(F0));
      },
      mapEnd: boxResult,
      filterEnd: () => {
        newBytes(() => b.arrLen(c, (x) => x.localGet(OUT)));
        c.i32Const(0);
        c.localSet(I);
        b.arrLen(c, (x) => x.localGet(OUT));
        c.localSet(J);
        f.forLoop(
          () => c.localGet(J),
          () => store(I, () => {
            b.arrGet(c, (x) => x.localGet(OUT), (x) => x.localGet(I));
            c.structGet(f.dynT, DYN_NUM);
          }),
        );
        boxResult();
      },
    },
  };
}

/** Whether the bytes of argument 0, a number, mean the same to a
 * Uint8Array's search and a Buffer's: a Buffer takes the value mod 256, and
 * reads a string second argument as an encoding and an undefined or NaN one
 * of lastIndexOf as absent. Pushes i32. */
function pushSearchAgrees(f: BytesFrame): void {
  const { c, method, ARGC, F0, dynT, argAt, argIs } = f;
  argIs(0, DK.NUM);
  c.ifVoid();
  argAt(0);
  c.structGet(dynT, DYN_NUM);
  c.localSet(F0);
  c.else_();
  c.f64Const(-1);
  c.localSet(F0);
  c.end();
  c.localGet(F0);
  c.localGet(F0);
  c.f64Trunc();
  c.f64Eq();
  c.localGet(F0);
  c.f64Const(0);
  c.f64Ge();
  c.i32And();
  c.localGet(F0);
  c.f64Const(255);
  c.f64Le();
  c.i32And();
  c.localGet(ARGC);
  c.i32Const(2);
  c.i32LtU();
  argIs(1, DK.NUM);
  if (method === "lastIndexOf") {
    argAt(1);
    c.structGet(dynT, DYN_NUM);
    argAt(1);
    c.structGet(dynT, DYN_NUM);
    c.f64Eq();
    c.i32And();
  } else {
    argIs(1, DK.UNDEF);
    c.i32Or();
  }
  c.i32Or();
  c.i32And();
}

function emitSearch(f: BytesFrame): void {
  const { b, c } = f;
  f.pushMarked(c);
  c.ifResult(b.dynRef());
  emitBufferSearch(f);
  c.else_();
  pushSearchAgrees(f);
  c.i32Eqz();
  c.ifVoid();
  f.stopIfUnmarked();
  c.end();
  emitIndexSearch(asArrFrame(f));
  c.end();
}

function emitOwnName(f: BytesFrame): void {
  const { b, c, method } = f;
  if (method === "isPrototypeOf") {
    b.boxBool(c, (x) => x.i32Const(0));
    return;
  }
  // The own keys are the indexes, all enumerable; `length` is inherited.
  f.argAt(0);
  c.call(b.toStr());
  c.localSet(f.S);
  f.bailIfPending();
  b.boxBool(c, (x) => {
    x.localGet(0);
    x.localGet(f.S);
    x.call(b.hasOwn());
  });
}

function emitMethod(f: BytesFrame): void {
  switch (f.method) {
    case "forEach": case "map": case "filter": case "some": case "every": case "find": case "findIndex":
      return emitCallbackWalk(asArrFrame(f));
    case "findLast": case "findLastIndex":
      return emitFindLast(asArrFrame(f));
    case "reduce": case "reduceRight":
      return emitReduce(asArrFrame(f));
    case "indexOf": case "lastIndexOf": case "includes":
      return emitSearch(f);
    case "join":
      return emitJoin(asArrFrame(f));
    case "toString": case "toLocaleString":
      return emitBufferToString(f);
    case "at":
      return emitBytesAt(f);
    case "slice": case "subarray":
      return emitBytesRange(f);
    case "set":
      return emitBytesSet(f);
    case "fill":
      f.pushMarked(f.c);
      f.c.ifResult(f.b.dynRef());
      emitBufferFill(f);
      f.c.else_();
      emitBytesFill(f);
      f.c.end();
      return;
    case "copyWithin":
      return emitBytesCopyWithin(f);
    case "reverse":
      return emitBytesReverse(f);
    case "sort": case "toSorted":
      return emitBytesSort(f);
    case "with":
      return emitBytesWith(f);
    case "toReversed":
      return emitBytesToReversed(f);
    case "hasOwnProperty": case "propertyIsEnumerable": case "isPrototypeOf":
      return emitOwnName(f);
    case "write":
      return emitBufferWrite(f);
    default:
      if (BUFFER_IO_METHODS.has(f.method)) return emitBufferIo(f);
      throw new Error(`wasm emitter bug: no byte array arm for dyn invoke '${f.method}'`);
  }
}

/** `%w.dyn.bytesInvoke:<method>(recv, args, what) → dyn`, for a BYTES
 * receiver that is no DataView and a name in BYTES_METHODS; null with an
 * exception pending. */
export function bytesInvoke(b: DynBuilder, d: BytesMethodDeps, method: string): number {
  const params = [b.dynRef(), b.arrRef(), b.deps.strRef()];
  const body = (name: string): number =>
    b.cached(name, params, [b.dynRef()], (idx) => {
      const c = new Code();
      const f = bytesFrame(b, d, method, c);
      b.arrLen(c, (x) => x.localGet(1));
      c.localSet(f.ARGC);
      b.bytesPayloadBytes(c, (x) => x.localGet(0));
      c.localSet(f.V);
      b.bytesLenI32(c, (x) => x.localGet(f.V));
      c.localSet(f.N);
      emitMethod(f);
      b.mb.setBody(idx, [...invokeLocals(b), b.deps.bytesRefU8(), b.deps.bytesRefU8(), F64, F64], c.bytes());
    });
  const callsUser = CALLBACK_METHODS.has(method) || /^(reduce|reduceRight|sort|toSorted)$/.test(method);
  if (!callsUser) return body(`bytesInvoke:${method}`);
  // The callback's `this`: the second argument, or undefined.
  return b.cached(`bytesInvoke:${method}`, params, [b.dynRef()], (idx) => {
    const c = new Code();
    const R = 3;
    if (CALLBACK_METHODS.has(method)) {
      c.i32Const(1);
      b.arrLen(c, (x) => x.localGet(1));
      c.i32LtU();
      c.ifResult(b.dynRef());
      b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(1), "arg");
      c.else_();
      c.globalGet(b.undefinedGlobal());
      c.end();
    } else {
      c.globalGet(b.undefinedGlobal());
    }
    c.call(b.thisPush());
    c.localGet(0);
    c.localGet(1);
    c.localGet(2);
    c.call(body(`bytesWalk:${method}`));
    c.localSet(R);
    c.call(b.thisPop());
    c.localGet(R);
    b.mb.setBody(idx, [b.dynRef()], c.bytes());
  });
}

/** `(d) → f64`, ToNumber of an argument. A 32-bit typed array, which the
 * module's own ToNumber stops on, is the number its joined text reads as:
 * 0 for none, its element for one, NaN for more. */
function argNumber(b: DynBuilder, d: BytesMethodDeps): number {
  if (!b.typedLive) return d.toNumber();
  return b.cached("bytesArgNumber", [b.dynRef()], [F64], (idx) => {
    const c = new Code();
    const K = 1, LEN = 2;
    c.localGet(0);
    c.structGet(b.dynT(), DYN_KIND);
    c.localSet(K);
    b.typedArm(c, 0, K, () => {
      b.typedLength(c, 0);
      c.localTee(LEN);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.localGet(0);
      b.deps.lit(c, "0");
      c.call(b.typedKey());
      c.structGet(b.dynT(), DYN_NUM);
      c.f64Const(0);
      c.f64Add(); // the text of -0 is "0"
      c.return_();
      c.end();
      c.f64Const(0);
      c.f64Const(NaN);
      c.localGet(LEN);
      c.f64Const(0);
      c.f64Eq();
      c.select();
    });
    c.localGet(0);
    c.call(d.toNumber());
    b.mb.setBody(idx, [I32, F64], c.bytes());
  });
}

/** `%w.dyn.bufferCall:<method>(callee, args, what, recv) → dyn`, in place of
 * callFn after the read `recv.<method>` of a name in BUFFER_ONLY_METHODS.
 * That read is undefined on every byte array (GH #898 gives it the
 * function), so a marked Buffer is called here and everything else as
 * before: an unmarked one is Node's is-not-a-function, as a Uint8Array is
 * (SEMANTICS.md S037). */
export function bufferCall(b: DynBuilder, d: BytesMethodDeps, method: string): number {
  const strRef = b.deps.strRef();
  return b.cached(`bufferCall:${method}`, [b.dynRef(), b.arrRef(), strRef, b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const CALLEE = 0, ARGS = 1, WHAT = 2, RECV = 3;
    const kindIs = (at: number, kind: number): void => {
      c.localGet(at);
      c.structGet(b.dynT(), DYN_KIND);
      c.i32Const(kind);
      c.i32Eq();
    };
    kindIs(CALLEE, DK.UNDEF);
    kindIs(RECV, DK.BYTES);
    c.i32And();
    c.ifVoid();
    c.localGet(RECV);
    c.structGet(b.dynT(), DYN_REF);
    c.refTest(dataViewPayloadT(b));
    c.i32Eqz();
    c.ifVoid();
    b.bytesPayload(c, (x) => x.localGet(RECV));
    c.structGet(b.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
    c.ifVoid();
    c.localGet(RECV);
    c.localGet(ARGS);
    c.localGet(WHAT);
    c.call(bytesInvoke(b, d, method));
    c.return_();
    c.end();
    c.end();
    c.end();
    c.localGet(CALLEE);
    c.localGet(ARGS);
    c.localGet(WHAT);
    c.call(b.callFn());
    b.mb.setBody(idx, [], c.bytes());
  });
}
