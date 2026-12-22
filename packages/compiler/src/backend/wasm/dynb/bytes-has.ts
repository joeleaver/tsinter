/* `k in u` for a typed array or Buffer held in a dynamic value (GH #904):
 * the elements, then the names the value inherits from its prototypes. No
 * program-set property exists beside them (keySet stops on one).
 *
 * `Object.setPrototypeOf` can replace the prototype. The new one is kept on
 * the program's `$bytes`, which every dynamic reference to the array shares
 * (typedarrays.ts withProto), and `in` then asks it for the inherited names.
 *
 * A DataView is left to the arms that answered it before (GH #395). */
import { Code } from "../code.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { F64, I32 } from "../module.js";
import { SYM_KEY_PREFIX } from "../om/layout.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { BUFFER_ONLY_NAMES } from "./buffer-names.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_REF } from "./layout.js";
import { TYPED_IN_NAMES } from "./names.js";
import type { DynBuilder } from "../dyn.js";

/** Object.prototype's own names. */
const OBJECT_PROTO_KEYS = [
  "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
  "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

/** The names `in` finds on every typed array, a Uint8Array and a Buffer
 * besides the indices: the prototypes' own names, Object.prototype's, and
 * the two well-known symbols they define (as their reserved keys). */
export const BYTE_ARRAY_IN_NAMES: ReadonlySet<string> = new Set([
  ...TYPED_IN_NAMES,
  ...OBJECT_PROTO_KEYS,
  `${SYM_KEY_PREFIX}iterator`, `${SYM_KEY_PREFIX}toStringTag`,
]);

/** Pushes i32: the `$dyn` in local `at` has kind BYTES. */
function pushIsBytesKind(d: DynBuilder, c: Code, at: number): void {
  c.localGet(at);
  c.structGet(d.dynT(), DYN_KIND);
  c.i32Const(DK.BYTES);
  c.i32Eq();
}

/** Pushes i32: the value in local `at` is a typed array, Uint8Array or
 * Buffer (not a DataView). */
export function pushIsByteArray(d: DynBuilder, c: Code, at: number): void {
  pushIsBytesKind(d, c, at);
  c.ifResult(I32);
  c.localGet(at);
  c.structGet(d.dynT(), DYN_REF);
  c.refTest(dataViewPayloadT(d));
  c.i32Eqz();
  c.else_();
  if (d.typedLive) {
    c.localGet(at);
    c.structGet(d.dynT(), DYN_KIND);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(at);
    c.structGet(d.dynT(), DYN_REF);
    c.refTest(d.typedT());
    c.else_();
    c.i32Const(0);
    c.end();
  } else {
    c.i32Const(0);
  }
  c.end();
}

/** Pushes f64: the element count of the byte array in local `at`. */
function pushLength(d: DynBuilder, c: Code, at: number): void {
  if (d.typedLive) {
    pushIsBytesKind(d, c, at);
    c.ifResult(F64);
  }
  d.bytesLenI32(c, (x) => d.bytesPayloadBytes(x, (y) => y.localGet(at)));
  c.f64ConvertI32U();
  if (d.typedLive) {
    c.else_();
    d.typedLength(c, at);
    c.end();
  }
}

/** Pushes i32: the byte array in local `at` is marked a Buffer. */
function pushIsBuffer(d: DynBuilder, c: Code, at: number): void {
  pushIsBytesKind(d, c, at);
  c.ifResult(I32);
  d.bytesPayload(c, (x) => x.localGet(at));
  c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  c.else_();
  c.i32Const(0);
  c.end();
}

/** Pushes the `$bytes` of the byte array in local `at`. */
function pushBytesRef(d: DynBuilder, c: Code, at: number): void {
  if (d.typedLive) {
    pushIsBytesKind(d, c, at);
    c.i32Eqz();
    c.ifResult(d.deps.bytesRefU8());
    c.localGet(at);
    c.structGet(d.dynT(), DYN_REF);
    c.refCast(d.typedT());
    c.structGet(d.typedT(), 0);
    c.else_();
  }
  d.bytesPayloadBytes(c, (x) => x.localGet(at));
  if (d.typedLive) c.end();
}

/** Object.setPrototypeOf's record: where the value in local `at` is a byte
 * array, its prototype becomes the `$dyn` in local `proto` (null or an
 * object). A non-extensible one keeps its own, as in Node. */
export function emitSetByteArrayProto(d: DynBuilder, c: Code, at: number, proto: number): void {
  const field = d.deps.bytesProto;
  if (field === undefined) return;
  const level = d.deps.bytesLevel;
  pushIsByteArray(d, c, at);
  if (level !== undefined) {
    c.ifResult(I32);
    pushBytesRef(d, c, at);
    c.structGet(d.deps.bytesTypeU8(), level);
    c.i32Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
  }
  c.ifVoid();
  pushBytesRef(d, c, at);
  c.localGet(proto);
  c.structSet(d.deps.bytesTypeU8(), field);
  c.end();
}

/** Pushes i32: the byte array in local `at` has a replaced prototype. */
function pushProtoReplaced(d: DynBuilder, c: Code, at: number, field: number): void {
  pushBytesRef(d, c, at);
  c.structGet(d.deps.bytesTypeU8(), field);
  c.refIsNull();
  c.i32Eqz();
}

/** Pushes i32: `names` has the string in local `key`. */
function pushInNames(d: DynBuilder, c: Code, names: Iterable<string>, key: number): void {
  d.deps.lit(c, [...names].join(" "));
  c.localGet(key);
  c.call(nameIn(d));
}

/** `%w.dyn.bytesProtoHas(d, key) → i32`: does the replaced prototype of the
 * byte array `d` answer `in` for `key`, which is no canonical numeric string
 * (those a byte array answers without its prototype)? What hasKey finds, and
 * Object.prototype's names (which hasKey leaves out, SEMANTICS.md S015)
 * where the chain ends there. Object.prototype's names on a chain that ends
 * at null answer 0, and the frontend's S015 check then stops by name. */
function bytesProtoHas(d: DynBuilder, field: number): number {
  return d.cached("bytesProtoHas", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const P = 2;
    pushBytesRef(d, c, 0);
    c.structGet(d.deps.bytesTypeU8(), field);
    c.refCast(d.dynT());
    c.localTee(P);
    c.structGet(d.dynT(), DYN_KIND);
    c.i32Const(DK.NULL);
    c.i32Eq();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(P);
    c.localGet(1);
    c.call(d.hasKey());
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    pushInNames(d, c, OBJECT_PROTO_KEYS, 1);
    c.ifResult(I32);
    d.objPayload(c, (x) => x.localGet(P));
    c.call(d.om.protoEnd());
    c.i32Eqz();
    // (Object.prototype itself, whose own chain ends at null)
    c.localGet(P);
    c.structGet(d.dynT(), DYN_REF);
    c.call(d.om.objectProto());
    c.structGet(d.dynT(), DYN_REF);
    c.refEq();
    c.i32Or();
    c.else_();
    c.i32Const(0);
    c.end();
    c.end();
    c.end();
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** Pushes i32: the string in local `key` is a canonical numeric string
 * (`"-0"`, or its own ToString(ToNumber)): an element or nothing. */
function pushIsCanonicalNumeric(d: DynBuilder, c: Code, key: number): void {
  c.localGet(key);
  d.boxNum(c, (x) => {
    d.boxStr(x, (y) => y.localGet(key));
    x.call(d.deps.jsToNumber());
  });
  c.call(d.toStr());
  c.call(d.deps.strEq());
  c.localGet(key);
  d.deps.lit(c, "-0");
  c.call(d.deps.strEq());
  c.i32Or();
}

/** A LITERAL key over the byte array in local `at`: pushes i32, decided at
 * compile time but for the length, the Buffer mark or a replaced prototype
 * (then the answer of `in` on that prototype). A Buffer's own name
 * answers false on an unmarked value: a Uint8Array needs false, and a
 * Buffer read from a file is not told apart from one (GH #901). */
export function emitLiteralByteArrayIn(d: DynBuilder, c: Code, at: number, key: string): void {
  if (/^(0|[1-9][0-9]*)$/.test(key) && Number(key) <= Number.MAX_SAFE_INTEGER) {
    pushLength(d, c, at);
    c.f64Const(Number(key));
    c.f64Gt();
    return;
  }
  // (a canonical numeric string never reaches the prototype)
  const field = key === "-0" || String(Number(key)) === key ? undefined : d.deps.bytesProto;
  if (field !== undefined) {
    pushProtoReplaced(d, c, at, field);
    c.ifResult(I32);
    c.localGet(at);
    d.deps.lit(c, key);
    c.call(bytesProtoHas(d, field));
    c.else_();
  }
  if (BUFFER_ONLY_NAMES.has(key)) pushIsBuffer(d, c, at);
  else c.i32Const(BYTE_ARRAY_IN_NAMES.has(key) ? 1 : 0);
  if (field !== undefined) c.end();
}

/** `%w.dyn.nameIn(list, key) → i32`: is `key` one of the space-separated
 * names of `list`? */
function nameIn(d: DynBuilder): number {
  const strT = d.deps.strType();
  return d.cached("nameIn", [d.deps.strRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const [LIST, KEY, I, J, BAD, CH] = [2, 3, 4, 5, 6, 7];
    const flat = { kind: "ref", nullable: true, typeIndex: strT } as const;
    c.localGet(0);
    emitFlatCast(c, strT);
    c.localSet(LIST);
    c.localGet(1);
    emitFlatCast(c, strT);
    c.localSet(KEY);
    const whole = (): void => {
      c.localGet(BAD);
      c.i32Eqz();
      c.localGet(J);
      c.localGet(KEY);
      c.arrayLen();
      c.i32Eq();
      c.i32And();
    };
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(LIST);
    c.arrayLen();
    c.i32GeU();
    c.brIf(1);
    c.localGet(LIST);
    c.localGet(I);
    c.arrayGetU(strT);
    c.localTee(CH);
    c.i32Const(0x20);
    c.i32Eq();
    c.ifVoid();
    whole();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    c.i32Const(0);
    c.localSet(J);
    c.i32Const(0);
    c.localSet(BAD);
    c.else_();
    c.localGet(J);
    c.localGet(KEY);
    c.arrayLen();
    c.i32LtU();
    c.ifResult(I32);
    c.localGet(KEY);
    c.localGet(J);
    c.arrayGetU(strT);
    c.localGet(CH);
    c.i32Eq();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.else_();
    c.i32Const(1);
    c.localSet(BAD);
    c.end();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    whole();
    d.mb.setBody(idx, [flat, flat, I32, I32, I32, I32], c.bytes());
  });
}

/** `%w.dyn.bytesHas(d, key) → i32`: a RUN-TIME key over a typed array,
 * Uint8Array or Buffer. A Buffer's own name on an unmarked Uint8Array box
 * stops by name: it may be a Buffer read from a file (GH #901). */
export function bytesHas(d: DynBuilder): number {
  return d.cached("bytesHas", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const IX = 2;
    c.localGet(1);
    c.call(d.canonIdx());
    c.localTee(IX);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    pushLength(d, c, 0);
    c.localGet(IX);
    c.f64ConvertI32U();
    c.f64Gt();
    c.return_();
    c.end();
    const field = d.deps.bytesProto;
    if (field !== undefined) {
      pushProtoReplaced(d, c, 0, field);
      c.ifVoid();
      pushIsCanonicalNumeric(d, c, 1);
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(0);
      c.localGet(1);
      c.call(bytesProtoHas(d, field));
      c.end();
      c.return_();
      c.end();
    }
    pushInNames(d, c, BYTE_ARRAY_IN_NAMES, 1);
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    pushIsBytesKind(d, c, 0);
    c.ifVoid();
    pushInNames(d, c, BUFFER_ONLY_NAMES, 1);
    c.ifVoid();
    pushIsBuffer(d, c, 0);
    c.i32Eqz();
    c.ifVoid();
    d.deps.fence(c, (x) => {
      d.deps.lit(x, "'in' with the key '");
      x.localGet(1);
      x.call(d.deps.concat());
      d.deps.lit(x, "', a Buffer method's name, on a Uint8Array held in a dynamic value is not supported yet");
      x.call(d.deps.concat());
    });
    c.i32Const(0);
    c.return_();
    c.end();
    c.i32Const(1);
    c.return_();
    c.end();
    c.end();
    c.i32Const(0);
    d.mb.setBody(idx, [I32], c.bytes());
  });
}
