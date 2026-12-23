/* What Node's Buffer constructor makes of an object (dyn-buffer-ctor.ts
 * calls it): lib/buffer.js Buffer.from and its fromObject. The argument is a
 * byte array whose prototype was replaced, which has only the members its
 * new prototype gives it, or a plain object such an array's `valueOf` gave.
 * In order: what `valueOf` answers, where that is another object or a
 * string; `length` elements; the `data` of a Buffer's JSON; else Node's
 * TypeError. */
import { Code } from "./code.js";
import { argTypeText } from "./dyn-arg-type.js";
import type { DynBuilder } from "./dyn.js";
import { bytesLink, bytesLinkInstance } from "./dynb/bytes-proto.js";
import { bytesEntry } from "./dynb/bytes-proto-equal.js";
import type { BytesMethodDeps } from "./dynb/deps.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "./dynb/layout.js";
import { F64, I32 } from "./module.js";
import { emitFlatCast } from "./stringsb/flat.js";

export const FIRST_ARGUMENT =
  "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received ";

/** Buffer.poolSize. Above it fromArrayLike makes `new Uint8Array(v)`, which
 * asks a typed array for its own length, not for `length`. */
const POOL_SIZE = 65536;

function pushKindIs(b: DynBuilder, c: Code, at: number, kind: number): void {
  c.localGet(at);
  c.structGet(b.dynT(), DYN_KIND);
  c.i32Const(kind);
  c.i32Eq();
}

/** `%w.dyn.bufferArgMember(v, key) → dyn`: `v[key]`, null with an error
 * pending. What every object inherits from Object.prototype reads as
 * undefined: of the names asked that is only `valueOf`, whose answer, the
 * object itself, Node passes over. */
function bufferArgMember(b: DynBuilder): number {
  return b.cached("bufferArgMember", [b.dynRef(), b.deps.strRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const [V, KEY, L, M] = [0, 1, 2, 3];
    const ofInstance = (at: number): void => {
      c.localGet(at);
      c.localGet(KEY);
      c.call(b.hasKey());
      c.ifVoid();
      c.localGet(at);
      c.localGet(KEY);
      c.i32Const(0);
      c.call(b.keyGetUnreplaced());
      c.return_();
      c.end();
    };
    c.localGet(V);
    c.call(bytesLink(b));
    c.localTee(L);
    c.refIsNull();
    c.ifVoid();
    // a plain object
    c.localGet(V);
    c.call(b.isError());
    if (b.viewsLive) {
      b.isView(c, (x) => x.localGet(V));
      c.i32Or();
    }
    c.ifVoid();
    ofInstance(V);
    c.globalGet(b.undefinedGlobal());
    c.return_();
    c.end();
    b.objPayload(c, (x) => x.localGet(V));
    c.localGet(KEY);
    c.call(b.memberLookup());
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.globalGet(b.undefinedGlobal());
    c.return_();
    c.end();
    b.resolveCellInto(c, V, M, (x) => x.refNull(b.dynT()));
    c.localGet(M);
    c.return_();
    c.end();

    c.localGet(V);
    c.localGet(KEY);
    c.call(bytesEntry(b));
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(b.deps.excKind());
    c.i32Or();
    c.ifVoid();
    c.localGet(M);
    c.return_();
    c.end();
    // An error's or a class instance's members are no entries.
    c.localGet(L);
    c.call(bytesLinkInstance(b));
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    ofInstance(M);
    c.end();
    c.globalGet(b.undefinedGlobal());
    b.mb.setBody(idx, [b.dynRef(), b.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bufferFromObject(v, encoding) → dyn`: the Buffer, or null with an
 * error pending. `ctor`: bufferCtor's function; `u8From`: newFromDyn("u8"). */
export function bufferFromObject(b: DynBuilder, d: BytesMethodDeps, ctor: number, u8From: () => number): number {
  const { bytes } = d;
  return b.cached("bufferFromObject", [b.dynRef(), b.dynRef()], [b.dynRef()], (idx) => {
    const c = new Code();
    const dynT = b.dynT();
    const [V, ENC, M, ARGS, W, N, I, END, F] = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
    const threwIfNull = (): void => {
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
    };
    const read = (key: string): void => {
      c.localGet(V);
      b.deps.lit(c, key);
      c.call(bufferArgMember(b));
      c.localTee(M);
      threwIfNull();
    };
    const box = (): void => {
      b.deps.boxU8(c, (x) => x.localGet(W), { derived: true });
      c.return_();
    };
    /** Returns the constructor's answer for the value in M. */
    const again = (): void => {
      b.pushNewArr(c);
      c.localTee(ARGS);
      c.localGet(M);
      c.call(b.arrPush());
      c.localGet(ARGS);
      c.localGet(ENC);
      c.call(b.arrPush());
      c.localGet(ARGS);
      c.call(ctor);
      c.return_();
    };

    read("valueOf");
    c.localGet(M);
    c.call(b.truthy());
    c.ifVoid();
    pushKindIs(b, c, M, DK.FUNC);
    c.i32Eqz();
    c.ifVoid();
    b.deps.throwTypeError(c, (x) => b.deps.lit(x, "value.valueOf is not a function"));
    c.refNull(dynT);
    c.return_();
    c.end();
    c.localGet(V);
    c.call(b.thisPush());
    c.localGet(M);
    b.pushNewArr(c);
    b.deps.lit(c, "value.valueOf");
    c.call(b.callFn());
    c.localSet(M);
    c.call(b.thisPop());
    c.localGet(M);
    threwIfNull();
    pushKindIs(b, c, M, DK.STR);
    c.ifVoid();
    again();
    c.end();
    c.localGet(M);
    c.structGet(dynT, DYN_KIND);
    c.call(b.kindIsPrim());
    pushKindIs(b, c, M, DK.FUNC);
    c.i32Or();
    c.localGet(M);
    c.localGet(V);
    c.call(b.strictEq());
    c.i32Or();
    c.i32Eqz();
    c.ifVoid();
    pushKindIs(b, c, M, DK.OBJ);
    c.ifVoid();
    c.localGet(M);
    c.localGet(ENC);
    c.call(idx);
    c.return_();
    c.end();
    again();
    c.end();
    c.end();

    read("length");
    pushKindIs(b, c, M, DK.UNDEF);
    c.ifVoid();
    read("type");
    pushKindIs(b, c, M, DK.STR);
    c.ifVoid();
    c.localGet(M);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, b.deps.strType());
    b.deps.lit(c, "Buffer");
    c.call(b.deps.strEq());
    c.ifVoid();
    read("data");
    pushKindIs(b, c, M, DK.ARR);
    c.ifVoid();
    again();
    c.end();
    c.end();
    c.end();
    bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => {
      b.deps.lit(x, FIRST_ARGUMENT);
      // The link reads its `constructor` where the array itself does.
      x.localGet(V);
      x.call(bytesLink(b));
      x.localTee(M);
      x.refIsNull();
      x.ifResult(b.dynRef());
      x.localGet(V);
      x.else_();
      x.localGet(M);
      x.end();
      x.localSet(M);
      pushKindIs(b, x, V, DK.BYTES);
      x.ifResult(I32);
      x.localGet(M);
      x.call(b.om.getProto());
      x.structGet(dynT, DYN_KIND);
      x.i32Const(DK.NULL);
      x.i32Eq();
      x.else_();
      x.i32Const(0);
      x.end();
      x.ifResult(b.deps.strRef());
      b.deps.lit(x, "[Uint8Array: null prototype]");
      x.else_();
      x.localGet(M);
      x.call(argTypeText(b));
      x.end();
      x.call(b.deps.concat());
    }, "ERR_INVALID_ARG_TYPE");
    c.refNull(dynT);
    c.return_();
    c.end();

    // `length` elements; a length that is no number, or not above 0, is none.
    pushKindIs(b, c, M, DK.NUM);
    c.ifResult(F64);
    c.localGet(M);
    c.structGet(dynT, DYN_NUM);
    c.else_();
    c.f64Const(0);
    c.end();
    c.localTee(F);
    c.f64Const(0);
    c.f64Le();
    c.ifVoid();
    c.f64Const(0);
    c.call(bytes.newLen("u8", "Buffer"));
    c.localSet(W);
    box();
    c.end();
    c.localGet(F);
    c.i32TruncSatF64S();
    c.localTee(N);
    c.localSet(END);
    pushKindIs(b, c, V, DK.BYTES);
    c.ifVoid();
    b.bytesPayloadBytes(c, (x) => x.localGet(V));
    c.call(bytes.length());
    c.i32TruncF64S();
    c.localSet(END);
    c.localGet(F);
    c.f64Const(POOL_SIZE);
    c.f64Gt();
    c.ifVoid();
    c.localGet(END);
    c.localSet(N);
    c.end();
    c.localGet(END);
    c.localGet(N);
    c.i32GtS();
    c.ifVoid();
    bytes.deps.throwError(c, "%RangeError", "RangeError", (x) => b.deps.lit(x, "offset is out of bounds"), null);
    c.refNull(dynT);
    c.return_();
    c.end();
    c.localGet(END);
    c.localGet(N);
    c.i32Eq();
    c.ifVoid();
    // A fresh copy, over whose storage the Buffer is made.
    c.localGet(V);
    c.call(u8From());
    c.call(bytes.asBuffer());
    c.localSet(W);
    box();
    c.end();
    c.end();
    c.localGet(N);
    c.f64ConvertI32S();
    c.call(bytes.newLen("u8", "Buffer"));
    c.localSet(W);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(END);
    c.i32GeS();
    c.brIf(1);
    c.localGet(V);
    b.boxNum(c, (x) => {
      x.localGet(I);
      x.f64ConvertI32S();
    });
    c.call(b.toStr());
    c.i32Const(0);
    c.call(b.keyGet());
    c.localTee(M);
    threwIfNull();
    c.localGet(M);
    c.call(b.toPrimitive("number"));
    c.localTee(M);
    threwIfNull();
    c.localGet(W);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(M);
    c.call(b.deps.jsToNumber());
    c.call(bytes.setElem("u8"));
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    box();
    c.unreachable();
    b.mb.setBody(idx, [b.dynRef(), b.arrRef(), b.deps.bytesRefU8(), I32, I32, I32, F64], c.bytes());
  });
}
