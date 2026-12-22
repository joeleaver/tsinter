/* What a keyed read of a typed array, Buffer or DataView held in a dynamic
 * value answers for a key that is not `length`, `byteLength` or an index
 * (the last question of key-getb/indexed-arms.ts's BYTES arm and of
 * typed-url.ts's typedKey, GH #893): the members the value inherits from
 * its prototypes, which bytes-table.ts lists.
 *
 * A method reads as a function value, as in Node: its own name and length,
 * one box per method (`a.slice === b.slice`). Every one of them runs the
 * same thunk, which does what the runtime can already do for the receiver
 * and stops by name otherwise. `BYTES_PER_ELEMENT`, `byteOffset` and a
 * Buffer's `offset` answer a number; the other accessors stop by name; a name Node does not have
 * reads undefined.
 *
 * `constructor` is not listed: a module that reads it by name has the BYTES
 * arm's constructor boxes, and the other reads keep SEMANTICS.md S015's
 * answers. */
import { Code } from "../code.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { I32, type ValType } from "../module.js";
import { emitFlatCast } from "../stringsb/flat.js";
import {
  EITHER_I, KIND_ACCESSOR, KIND_JS, KIND_JS_FLOAT, KIND_JS_NAMELESS, KIND_NATIVE, KIND_TO_STRING, MEMBER_COUNT, PROTO_CLASSES,
  encodeMembers, memberOrdinal, type ProtoClass,
} from "./bytes-table.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_NUM, DYN_REF } from "./layout.js";
import type { DynBuilder } from "../dyn.js";

/** The FN_SIG of a method Node writes in JavaScript (Buffer's). No typeKey
 * id reaches it, and it is not one of the negative ids of native functions:
 * converting such a box to a string finds no source text and stops by name
 * (SEMANTICS.md S019). */
const JS_METHOD_SIG = 0x7fffffff;

/** A function whose real body only a module that builds a byte array needs:
 * until noteBytesBoxed runs no receiver of its kind exists, and it answers
 * undefined. */
function bytesOnly(d: DynBuilder, name: string, params: ValType[], build: (idx: number) => void): number {
  return d.cached(name, params, [d.dynRef()], (idx) => {
    if (d.bytesBoxed) {
      build(idx);
      return;
    }
    const c = new Code();
    c.globalGet(d.undefinedGlobal());
    d.mb.setBody(idx, [], c.bytes());
    d.bytesPending.push(() => build(idx));
  });
}

/** Notes that this module builds a byte array's box: gives the functions
 * declared before it their real bodies. */
export function noteBytesBoxed(d: DynBuilder): void {
  if (d.bytesBoxed) return;
  d.bytesBoxed = true;
  for (const build of d.bytesPending.splice(0)) build();
}

/** `%w.dyn.bytesMember(d, key) → $dyn`: the read above. */
export function bytesMember(d: DynBuilder): number {
  return bytesOnly(d, "bytesMember", [d.dynRef(), d.deps.strRef()], (idx) => buildBytesMember(d, idx));
}

/** Pushes i32: the `$dyn` in local `at` has kind `kind`. */
function pushKindIs(d: DynBuilder, c: Code, at: number, kind: number): void {
  c.localGet(at);
  c.structGet(d.dynT(), DYN_KIND);
  c.i32Const(kind);
  c.i32Eq();
}

/** Pushes i32: the byte array in local `at` is a DataView. */
function pushIsDataView(d: DynBuilder, c: Code, at: number): void {
  c.localGet(at);
  c.structGet(d.dynT(), DYN_REF);
  c.refTest(dataViewPayloadT(d));
}

/** Pushes i32: the value in local `at` is a Buffer. */
export function pushIsBuffer(d: DynBuilder, c: Code, at: number): void {
  pushKindIs(d, c, at, DK.BYTES);
  c.ifResult(I32);
  d.bytesPayload(c, (x) => x.localGet(at));
  c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  c.else_();
  c.i32Const(0);
  c.end();
}

function buildBytesMember(d: DynBuilder, idx: number): void {
  const c = new Code();
  const { deps } = d;
  const strT = deps.strType();
  const tableT = d.mb.arrayType("i8", false);
  const boxesT = deps.arrVec().bufType;
  const table = encodeMembers();
  const nullGlobal = (type: number): number =>
    d.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: type }, true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(type);
    });
  const tableG = nullGlobal(tableT);
  const boxesG = nullGlobal(boxesT);

  const locals: ValType[] = [];
  const local = (type: ValType): number => 1 + locals.push(type);
  const flat: ValType = { kind: "ref", nullable: true, typeIndex: strT };
  const KEY = local(flat);
  const COPY = local(flat);
  const T = local({ kind: "ref", nullable: true, typeIndex: tableT });
  const NAME = local(deps.strRef());
  const BOX = local(d.dynRef());
  const CLASSES = local(I32); // a bit for each class the receiver inherits from
  const POS = local(I32);
  const ORD = local(I32);
  const HEAD = local(I32); // the entry's class, kind and arity
  const LEN = local(I32); // characters of the entry seen
  const SAME = local(I32); // leading characters the key shares with the entry
  const CH = local(I32);
  const UINT = local(I32); // where the key met an EITHER_I

  const inc = (at: number, by = 1): void => {
    c.localGet(at);
    c.i32Const(by);
    c.i32Add();
    c.localSet(at);
  };
  const keyLen = (): void => {
    c.localGet(KEY);
    c.arrayLen();
  };
  const tableByte = (): void => {
    c.localGet(T);
    c.localGet(POS);
    c.arrayGetU(tableT);
  };
  const kind = (): void => {
    c.localGet(HEAD);
    c.i32Const(2);
    c.i32ShrU();
    c.i32Const(7);
    c.i32And();
  };
  const kindIs = (k: number): void => {
    kind();
    c.i32Const(k);
    c.i32Eq();
  };
  const cls = (): void => {
    c.localGet(HEAD);
    c.i32Const(3);
    c.i32And();
  };
  const bit = (of: ProtoClass): number => 1 << PROTO_CLASSES.indexOf(of);

  c.localGet(1);
  emitFlatCast(c, strT);
  c.localSet(KEY);
  pushIsDataView(d, c, 0);
  c.ifResult(I32);
  c.i32Const(bit("DataView") | bit("Object"));
  c.else_();
  // (the other typed arrays' BYTES_PER_ELEMENT is typedKey's answer)
  c.localGet(KEY);
  deps.lit(c, "BYTES_PER_ELEMENT");
  c.call(deps.strEq());
  c.ifVoid();
  d.boxNum(c, (x) => x.f64Const(1));
  c.return_();
  c.end();
  pushIsBuffer(d, c, 0); // the Buffer class's bit
  c.i32Const(bit("TypedArray") | bit("Object"));
  c.i32Or();
  c.end();
  c.localSet(CLASSES);

  c.globalGet(tableG);
  c.refIsNull();
  c.ifVoid();
  c.i32Const(d.mb.internData(table));
  c.i32Const(table.length);
  c.arrayNewData(tableT, 0);
  c.globalSet(tableG);
  c.i32Const(MEMBER_COUNT);
  c.arrayNewDefault(boxesT);
  c.globalSet(boxesG);
  c.end();
  c.globalGet(tableG);
  c.localSet(T);
  c.i32Const(-1);
  c.localSet(ORD);

  // The scan. SAME stays right from entry to entry because each says how
  // much of the one before it repeats: fewer characters than the key
  // matched cut SAME down, more leave the mismatch where it was.
  c.block();
  c.loop();
  c.localGet(POS);
  c.i32Const(table.length);
  c.i32GeU();
  c.ifVoid();
  c.globalGet(d.undefinedGlobal());
  c.return_();
  c.end();
  inc(ORD);
  tableByte();
  c.localSet(LEN);
  inc(POS);
  tableByte();
  c.localSet(HEAD);
  inc(POS);
  c.localGet(LEN);
  c.localGet(SAME);
  c.i32LtU();
  c.ifVoid();
  c.localGet(LEN);
  c.localSet(SAME);
  c.end();
  c.loop();
  tableByte();
  c.localSet(CH);
  inc(POS);
  c.localGet(SAME);
  c.localGet(LEN);
  c.i32Eq();
  c.ifVoid();
  c.localGet(LEN);
  keyLen();
  c.i32LtU();
  c.ifVoid();
  // the key's character is the table's, or either `I` of a `UInt`
  c.localGet(KEY);
  c.localGet(LEN);
  c.arrayGetU(strT);
  c.localGet(CH);
  c.i32Const(0x7f);
  c.i32And();
  c.i32Eq();
  c.ifVoid();
  inc(SAME);
  c.else_();
  c.localGet(CH);
  c.i32Const(EITHER_I);
  c.i32Eq();
  c.localGet(KEY);
  c.localGet(LEN);
  c.arrayGetU(strT);
  c.i32Const(0x20);
  c.i32Or();
  c.i32Const(0x69); // 'i'
  c.i32Eq();
  c.i32And();
  c.ifVoid();
  c.localGet(LEN);
  c.localSet(UINT);
  inc(SAME);
  c.end();
  c.end();
  c.end();
  c.end();
  inc(LEN);
  c.localGet(CH);
  c.i32Const(0x80);
  c.i32LtU();
  c.brIf(0);
  c.end();
  // the whole entry is the whole key, on a class the receiver inherits from
  c.localGet(SAME);
  c.localGet(LEN);
  c.i32Eq();
  c.localGet(LEN);
  keyLen();
  c.i32Eq();
  c.i32And();
  c.localGet(CLASSES);
  cls();
  c.i32ShrU();
  c.i32And();
  c.brIf(1);
  c.br(0);
  c.end();
  c.end();

  kindIs(KIND_ACCESSOR);
  c.ifVoid();
  // (a Buffer's `offset` is its byteOffset)
  ([["Buffer", "offset"], ["TypedArray", "byteOffset"], ["DataView", "byteOffset"]] as const).forEach(([of, name], i) => {
    c.localGet(ORD);
    c.i32Const(memberOrdinal(of, name));
    c.i32Eq();
    if (i > 0) c.i32Or();
  });
  c.ifVoid();
  d.boxNum(c, (x) => {
    const pushOffset = (pushBytes: () => void): void => {
      pushBytes();
      x.structGet(deps.bytesTypeU8(), 1);
    };
    if (d.typedLive) {
      pushKindIs(d, x, 0, DK.JSVAL);
      x.ifResult(I32);
      pushOffset(() => {
        x.localGet(0);
        x.structGet(d.dynT(), DYN_REF);
        x.refCast(d.typedT());
        x.structGet(d.typedT(), 0);
      });
      x.else_();
    }
    pushOffset(() => d.bytesPayloadBytes(x, (y) => y.localGet(0)));
    if (d.typedLive) x.end();
    x.f64ConvertI32S();
  });
  c.return_();
  c.end();
  deps.fence(c, (x) => {
    deps.lit(x, "'");
    PROTO_CLASSES.forEach((name, i) => {
      if (i < PROTO_CLASSES.length - 1) {
        cls();
        x.i32Const(i);
        x.i32Eq();
        x.ifResult(deps.strRef());
      }
      deps.lit(x, `${name}.prototype.`);
      if (i < PROTO_CLASSES.length - 1) x.else_();
    });
    for (let i = 1; i < PROTO_CLASSES.length; i++) x.end();
    x.call(deps.concat());
    x.localGet(KEY);
    x.call(deps.concat());
    deps.lit(x, "' on ");
    x.call(deps.concat());
    for (const [of, noun] of [["Buffer", "a Buffer"], ["DataView", "a DataView"]] as const) {
      x.localGet(CLASSES);
      x.i32Const(bit(of));
      x.i32And();
      x.ifResult(deps.strRef());
      deps.lit(x, noun);
      x.else_();
    }
    deps.lit(x, "a typed array");
    x.end();
    x.end();
    x.call(deps.concat());
    deps.lit(x, " held in a dynamic value is not supported yet");
    x.call(deps.concat());
  });
  c.refNull(d.dynT());
  c.return_();
  c.end();

  kindIs(KIND_TO_STRING);
  c.ifVoid();
  c.localGet(0);
  deps.lit(c, "toString");
  c.call(idx);
  c.return_();
  c.end();

  c.globalGet(boxesG);
  c.localGet(ORD);
  c.arrayGet(boxesT);
  c.localTee(BOX);
  c.refIsNull();
  c.ifVoid();
  emitName();
  c.globalGet(boxesG);
  c.localGet(ORD);
  const thunk = bytesThunk(d);
  d.mb.declareFuncRef(thunk);
  const isJs = (): void => {
    kind();
    c.i32Const(KIND_NATIVE);
    c.i32Ne();
  };
  d.boxFunc(c, (x) => {
    // the closure, which is the function's identity: the member's ordinal
    // and its key, for the thunk
    x.i32Const(DK.NUM);
    x.localGet(ORD);
    x.f64ConvertI32S();
    x.localGet(KEY);
    x.structNew(d.dynT());
    x.refFunc(thunk);
    x.i32Const(JS_METHOD_SIG);
    x.i32Const(-1);
    isJs();
    x.select();
    x.localGet(NAME);
    x.localGet(HEAD);
    x.i32Const(5);
    x.i32ShrU();
    isJs();
    x.ifResult(deps.strRef());
    x.refNull(strT);
    x.else_();
    deps.lit(x, "function ");
    x.localGet(NAME);
    x.call(deps.concat());
    deps.lit(x, "() { [native code] }");
    x.call(deps.concat());
    x.end();
    // a JavaScript method owns `prototype` (1), a native one does not (2)
    x.i32Const(1);
    x.i32Const(2);
    isJs();
    x.select();
    x.structNew(d.fnT());
  });
  c.localTee(BOX);
  c.arraySet(boxesT);
  c.end();
  c.localGet(BOX);
  d.mb.setBody(idx, locals, c.bytes());

  /** NAME = the method's `name`: its key, but for Buffer's exceptions. */
  function emitName(): void {
    const copyKey = (pushLen: () => void): void => {
      pushLen();
      c.arrayNewDefault(strT);
      c.localTee(COPY);
      c.i32Const(0);
      c.localGet(KEY);
      c.i32Const(0);
      pushLen();
      c.arrayCopy(strT, strT);
    };
    const stemLen = (): void => {
      keyLen();
      c.i32Const(2);
      c.i32Sub();
    };
    kindIs(KIND_JS_FLOAT);
    c.ifVoid();
    copyKey(stemLen);
    c.localGet(COPY);
    c.localGet(KEY);
    stemLen();
    c.arrayGetU(strT);
    c.i32Const(0x4c); // 'L'
    c.i32Eq();
    c.ifResult(deps.strRef());
    deps.lit(c, "Forwards");
    c.else_();
    deps.lit(c, "Backwards");
    c.end();
    c.call(deps.concat());
    c.localSet(NAME);
    c.else_();
    kindIs(KIND_JS_NAMELESS);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(KEY);
    c.localSet(NAME);
    // the `Uint` spelling's function is named by the `UInt` one
    kindIs(KIND_JS);
    c.localGet(UINT);
    c.i32Const(0);
    c.i32Ne();
    c.i32And();
    c.ifVoid();
    copyKey(keyLen);
    c.localGet(COPY);
    c.localGet(UINT);
    c.i32Const(0x49); // 'I'
    c.arraySet(strT);
    c.localGet(COPY);
    c.localSet(NAME);
    c.end();
    c.end();
    c.end();
  }
}

/** `%w.dyn.bytesThunk`: a call through one of the function values, on its
 * `this`. */
function bytesThunk(d: DynBuilder): number {
  const { deps } = d;
  const dynT = d.dynT();
  const idx = d.mb.declareFunc(d.thunkSig(), "%w.dyn.bytesThunk");
  const c = new Code();
  const THIS = 2;
  const ORD = 3;
  const KEY = 4;
  const K = 5;
  const ordIs = (cls: ProtoClass, name: string): void => {
    c.localGet(ORD);
    c.i32Const(memberOrdinal(cls, name));
    c.i32Eq();
  };
  c.call(d.thisGet());
  c.localSet(THIS);
  c.localGet(0);
  c.refCast(dynT);
  c.structGet(dynT, DYN_NUM);
  c.i32TruncF64S();
  c.localSet(ORD);
  c.localGet(0);
  c.refCast(dynT);
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, deps.strType());
  c.localSet(KEY);

  // Object.prototype.valueOf: any object is its own value
  ordIs("Object", "valueOf");
  c.ifVoid();
  pushKindIs(d, c, THIS, DK.UNDEF);
  pushKindIs(d, c, THIS, DK.NULL);
  c.i32Or();
  c.ifVoid();
  deps.throwTypeError(c, (x) => deps.lit(x, "Cannot convert undefined or null to object"));
  c.refNull(dynT);
  c.return_();
  c.end();
  [DK.NUM, DK.STR, DK.BOOL, DK.BIGINT, DK.SYMBOL].forEach((k, i) => {
    pushKindIs(d, c, THIS, k);
    if (i > 0) c.i32Or();
  });
  c.i32Eqz();
  c.ifVoid();
  c.localGet(THIS);
  c.return_();
  c.end();
  c.end();

  ordIs("Buffer", "toJSON");
  pushIsBuffer(d, c, THIS);
  c.i32And();
  c.ifVoid();
  c.localGet(THIS);
  c.call(bufferToJson(d));
  c.return_();
  c.end();

  pushKindIs(d, c, THIS, DK.BYTES);
  c.ifVoid();
  if (deps.bytesMethods !== undefined) {
    // `slice` differs by class (a Buffer's is a view, the other a copy), so
    // each of the two runs on its own class only; `at` is one function.
    const invoke = (method: string): void => {
      c.localGet(THIS);
      c.localGet(1);
      deps.lit(c, method);
      c.call(d.invoke(method));
      c.return_();
    };
    pushIsDataView(d, c, THIS);
    c.i32Eqz();
    c.ifVoid();
    pushIsBuffer(d, c, THIS);
    c.ifResult(I32);
    ordIs("Buffer", "slice");
    c.else_();
    ordIs("TypedArray", "slice");
    c.end();
    c.ifVoid();
    invoke("slice");
    c.end();
    ordIs("TypedArray", "at");
    c.ifVoid();
    invoke("at");
    c.end();
    c.end();
  }
  // what the dotted call says (invoke-rawb/bytes.ts)
  d.unmodeledKindFence(c, deps.handle !== undefined ? [DK.BYTES, DK.JSVAL] : [DK.BYTES, DK.HANDLE, DK.JSVAL]);
  c.end();

  const stop = (after: string): void => {
    deps.fence(c, (x) => {
      deps.lit(x, "calling '");
      x.localGet(KEY);
      x.call(deps.concat());
      deps.lit(x, after);
      x.call(deps.concat());
    });
    c.refNull(dynT);
  };
  if (d.typedLive) {
    c.localGet(THIS);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    d.isTyped(c, THIS, K);
    c.ifVoid();
    stop("' on a typed array held in a dynamic value is not supported yet");
    c.return_();
    c.end();
  }
  stop("', read from a byte array, on another receiver is not supported yet");
  d.mb.setBody(idx, [d.dynRef(), I32, deps.strRef(), I32], c.bytes());
  return idx;
}

/** `%w.dyn.bufferToJson(buf) → $dyn`: Buffer.prototype.toJSON on a Buffer,
 * `{ type: "Buffer", data: [...] }`. */
export function bufferToJson(d: DynBuilder): number {
  return bytesOnly(d, "bufferToJson", [d.dynRef()], (idx) => {
    const { deps } = d;
    const c = new Code();
    const DATA = 1;
    const OUT = 2;
    const I = 3;
    const bytes = (x: Code): void => d.bytesPayloadBytes(x, (y) => y.localGet(0));
    d.pushNewArr(c);
    c.localSet(DATA);
    c.block();
    c.loop();
    c.localGet(I);
    d.bytesLenI32(c, bytes);
    c.i32GeU();
    c.brIf(1);
    c.localGet(DATA);
    d.boxNum(c, (x) => {
      bytes(x);
      x.localGet(I);
      x.f64ConvertI32U();
      x.call(deps.bytesGet());
    });
    c.call(deps.arrPush());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    d.boxObj(c, (x) => d.pushNewObj(x, false));
    c.localSet(OUT);
    const put = (key: string, pushValue: () => void): void => {
      d.objPayload(c, (x) => x.localGet(OUT));
      deps.lit(c, key);
      pushValue();
      c.call(d.objPut());
    };
    put("type", () => d.boxStr(c, (x) => deps.lit(x, "Buffer")));
    put("data", () => d.boxArr(c, (x) => x.localGet(DATA)));
    c.localGet(OUT);
    d.mb.setBody(idx, [d.arrRef(), d.dynRef(), I32], c.bytes());
  });
}
