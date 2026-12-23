/* Deep equality's question about two Uint8Arrays or Buffers in dynamic
 * values: may they be equal as far as their prototypes go? (Then their
 * bytes decide, deep-equal.ts.)
 *
 * Node's rule (lib/internal/util/comparisons.js objectComparisonStart): the
 * `constructor` each side reads must be one value, or, where the first
 * reads undefined, both must have one prototype; and an array that lost its
 * `Symbol.toStringTag` equals no array that has one, nor one that lost its
 * `byteLength` an array that has it. Two arrays that still
 * have their own prototypes meet it when both are Buffers or neither is.
 *
 * Where Object.setPrototypeOf replaced a prototype (GH #914), the program's
 * own entries on the chain are read, a getter run with the array as `this`.
 * What the chain inherits from a built-in or a class instance is compared
 * by which class that is and never read, since such a read can stop the
 * program (bytes-proto.ts memberStop). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { SYM_KEY_PREFIX } from "../om/layout.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { bytesLink, bytesLinkInstance, bytesProtoLive, pushHasBytesLink } from "./bytes-proto.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_REF, FN_NAME, OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET, VIEW_F3, VIEW_SIG } from "./layout.js";
import type { DynBuilder } from "../dyn.js";

const TAG_KEY = `${SYM_KEY_PREFIX}toStringTag`;

/** What classOf answers for an error and for a class instance: no name of a
 * built-in class. */
const ERROR = "%error";
const INSTANCE = "%class";

function pushIsBuffer(d: DynBuilder, c: Code, at: number): void {
  d.bytesPayload(c, (x) => x.localGet(at));
  c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
}

/** Pushes i32: the `$dyn` in local `at` has `kind`. */
function pushIsKind(d: DynBuilder, c: Code, at: number, kind: number): void {
  c.localGet(at);
  c.structGet(d.dynT(), DYN_KIND);
  c.i32Const(kind);
  c.i32Eq();
}

/** `%w.dyn.bytesEntry(u, key) → dyn`: `u[key]` where an object on the
 * replaced chain of the byte array `u` has an entry for `key`, else null.
 * Null with an error pending where a getter threw. */
export function bytesEntry(d: DynBuilder): number {
  return d.cached("bytesEntry", [d.dynRef(), d.deps.strRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const M = 2;
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    d.objPayload(c, (x) => x.localGet(M));
    c.localGet(1);
    c.call(d.memberLookup());
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    d.resolveCellInto(c, 0, M, (x) => x.refNull(d.dynT()));
    c.end();
    c.localGet(M);
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bytesClassOf(u) → str`: whose `constructor` the byte array `u`
 * inherits where no entry answers: a built-in class's name, ERROR, INSTANCE,
 * or null where its chain ends at null. */
function classOf(d: DynBuilder): number {
  return d.cached("bytesClassOf", [d.dynRef()], [d.deps.strRef()], (idx) => {
    const c = new Code();
    const [L, P] = [1, 2];
    const answer = (name: string): void => {
      c.ifVoid();
      d.deps.lit(c, name);
      c.return_();
      c.end();
    };
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(L);
    c.refIsNull();
    c.ifVoid();
    pushIsBuffer(d, c, 0);
    answer("Buffer");
    d.deps.lit(c, "Uint8Array");
    c.return_();
    c.end();
    c.localGet(L);
    c.localSet(P);
    c.block();
    c.loop();
    c.localGet(P);
    c.call(d.om.protoBox());
    c.localTee(P);
    c.refIsNull();
    c.brIf(1);
    if (d.viewsLive) {
      d.isView(c, (x) => x.localGet(P));
      c.ifVoid();
      d.viewField(c, (x) => x.localGet(P), VIEW_F3);
      c.refIsNull();
      c.i32Eqz();
      answer(INSTANCE);
      // (a record: Object's)
      d.deps.lit(c, "Object");
      c.return_();
      c.end();
    }
    c.localGet(P);
    c.call(d.isError());
    answer(ERROR);
    if (d.builtinObjsLive) {
      for (const [code, name] of [[OBJ_PROTO_MAP, "Map"], [OBJ_PROTO_WEAKMAP, "WeakMap"], [OBJ_PROTO_WEAKSET, "WeakSet"]] as const) {
        c.localGet(P);
        c.call(d.builtinOf());
        c.i32Const(code);
        c.i32Eq();
        answer(name);
      }
    }
    for (const [live, type, name] of [[d.regexLive, () => d.objRegexT(), "RegExp"], [d.urlLive, () => d.objUrlT(), "URL"]] as const) {
      if (!live) continue;
      d.objPayload(c, (x) => x.localGet(P));
      c.refTest(type());
      answer(name);
    }
    c.br(0);
    c.end();
    c.end();
    d.objPayload(c, (x) => x.localGet(L));
    c.call(d.om.protoEnd());
    c.i32Eqz();
    answer("Object");
    c.refNull(d.deps.strType());
    d.mb.setBody(idx, [d.dynRef(), d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bytesSameInstance(a, b, error) → i32`: are the two class
 * instances (or, `error`, the two errors) that the byte arrays inherit from
 * of one class? */
function sameInstance(d: DynBuilder): number {
  return d.cached("bytesSameInstance", [d.dynRef(), d.dynRef(), I32], [I32], (idx) => {
    const c = new Code();
    const errRef = { kind: "ref", nullable: true, typeIndex: d.deps.errT() } as const;
    const ERR = [3, 4] as const;
    for (const at of [0, 1]) {
      c.localGet(at);
      c.call(bytesLink(d));
      c.call(bytesLinkInstance(d));
      c.localSet(at);
    }
    c.localGet(2);
    c.ifResult(I32);
    for (const at of [0, 1] as const) {
      c.localGet(at);
      c.call(d.toError());
      c.localTee(ERR[at]);
      c.refIsNull();
      c.ifVoid();
      // (a parsed object with the marker, of no class: SEMANTICS.md S025)
      c.i32Const(1);
      c.return_();
      c.end();
    }
    for (const at of ERR) {
      c.localGet(at);
      c.structGet(d.deps.errT(), 0);
    }
    c.refEq();
    c.else_();
    if (d.viewsLive) {
      // (a class instance's view is made for its exact class)
      for (const at of [0, 1]) d.viewField(c, (x) => x.localGet(at), VIEW_SIG);
      c.i32Eq();
    } else {
      c.i32Const(0);
    }
    c.end();
    d.mb.setBody(idx, [errRef, errRef], c.bytes());
  });
}

/** `%w.dyn.bytesIsClass(ctor, u, class) → i32`: is the entry `ctor` the
 * constructor of `class`, the class `u` inherits from (classOf's answer)? */
function isClass(d: DynBuilder): number {
  return d.cached("bytesIsClass", [d.dynRef(), d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const NAME = 3;
    const classIs = (name: string): void => {
      c.localGet(2);
      d.deps.lit(c, name);
      c.call(d.deps.strEq());
    };
    pushIsKind(d, c, 0, DK.FUNC);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    classIs("Object");
    c.ifVoid();
    c.localGet(0);
    c.call(d.deps.objectCtor!());
    c.call(d.strictEq());
    c.return_();
    c.end();
    classIs(ERROR);
    classIs(INSTANCE);
    c.i32Or();
    c.ifVoid();
    c.localGet(0);
    c.localGet(1);
    c.call(bytesLink(d));
    c.call(bytesLinkInstance(d));
    c.call(d.deps.instanceCtor!());
    c.call(d.strictEq());
    c.return_();
    c.end();
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_NAME);
    c.localTee(NAME);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(NAME);
    c.localGet(2);
    c.call(d.deps.strEq());
    c.end();
    d.mb.setBody(idx, [d.deps.strRef()], c.bytes());
  });
}

/** `%w.dyn.bytesTag(u) → dyn`: `u[Symbol.toStringTag]`, null with an error
 * pending. */
function bytesTag(d: DynBuilder): number {
  return d.cached("bytesTag", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [M, CLASS] = [1, 2];
    c.localGet(0);
    d.deps.lit(c, TAG_KEY);
    c.call(bytesEntry(d));
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(d.deps.excKind());
    c.i32Or();
    c.ifVoid();
    c.localGet(M);
    c.return_();
    c.end();
    c.localGet(0);
    c.call(classOf(d));
    c.localTee(CLASS);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    ["Uint8Array", "Buffer", "Map", "WeakMap", "WeakSet", "URL"].forEach((name, i) => {
      c.localGet(CLASS);
      d.deps.lit(c, name);
      c.call(d.deps.strEq());
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    // (a Buffer's is "Uint8Array"; only "Object" and undefined matter)
    d.boxStr(c, (x) => x.localGet(CLASS));
    c.return_();
    c.end();
    c.end();
    c.globalGet(d.undefinedGlobal());
    d.mb.setBody(idx, [d.dynRef(), d.deps.strRef()], c.bytes());
  });
}

/** `%w.dyn.sameByteLength(a, b) → i32`, for two arrays with the same bytes:
 * areSimilarTypedArrays reads `byteLength` off each side, and a replaced
 * prototype has it only as an entry. */
function sameByteLength(d: DynBuilder): number {
  return d.cached("sameByteLength", [d.dynRef(), d.dynRef()], [I32], (idx) => {
    const c = new Code();
    const R = [2, 3] as const;
    for (const i of [0, 1] as const) {
      pushHasBytesLink(d, c, i);
      c.ifResult(d.dynRef());
      c.localGet(i);
      d.deps.lit(c, "byteLength");
      c.call(bytesEntry(d));
      c.localTee(R[i]);
      c.refIsNull();
      c.ifResult(d.dynRef());
      c.globalGet(d.deps.excKind());
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.globalGet(d.undefinedGlobal());
      c.else_();
      c.localGet(R[i]);
      c.end();
      c.else_();
      d.boxNum(c, (x) => {
        d.bytesPayloadBytes(x, (y) => y.localGet(i));
        x.call(d.deps.bytesLen());
      });
      c.end();
      c.localSet(R[i]);
    }
    c.localGet(R[0]);
    c.localGet(R[1]);
    c.call(d.strictEq());
    d.mb.setBody(idx, [d.dynRef(), d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.sameBytesProto(a, b) → i32`: the header's question. 0 with an
 * error pending where a getter threw. */
export function sameBytesProto(d: DynBuilder): number {
  return d.cached("sameBytesProto", [d.dynRef(), d.dynRef()], [I32], (idx) => {
    const c = new Code();
    if (!bytesProtoLive(d)) {
      pushIsBuffer(d, c, 0);
      pushIsBuffer(d, c, 1);
      c.i32Eq();
      d.mb.setBody(idx, [], c.bytes());
      return;
    }
    const ENTRY = [2, 3] as const;
    const CLASS = [4, 5] as const;
    const TAG = 6;
    const answer = (value: 0 | 1): void => {
      c.ifVoid();
      c.i32Const(value);
      c.return_();
      c.end();
    };
    const readUndefined = (i: 0 | 1): void => {
      c.localGet(ENTRY[i]);
      c.refIsNull();
      c.ifResult(I32);
      c.localGet(CLASS[i]);
      c.refIsNull();
      c.else_();
      pushIsKind(d, c, ENTRY[i], DK.UNDEF);
      c.end();
    };
    pushHasBytesLink(d, c, 0);
    pushHasBytesLink(d, c, 1);
    c.i32Or();
    c.i32Eqz();
    c.ifVoid();
    pushIsBuffer(d, c, 0);
    pushIsBuffer(d, c, 1);
    c.i32Eq();
    c.return_();
    c.end();
    for (const i of [0, 1] as const) {
      c.localGet(i);
      d.deps.lit(c, "constructor");
      c.call(bytesEntry(d));
      c.localTee(ENTRY[i]);
      c.refIsNull();
      c.ifVoid();
      c.globalGet(d.deps.excKind());
      answer(0);
      c.localGet(i);
      c.call(classOf(d));
      c.localSet(CLASS[i]);
      c.end();
    }
    readUndefined(0);
    c.ifVoid();
    pushHasBytesLink(d, c, 0);
    pushHasBytesLink(d, c, 1);
    c.i32And();
    c.ifResult(I32);
    for (const at of [0, 1]) {
      c.localGet(at);
      c.call(bytesLink(d));
      c.call(d.om.getProto());
    }
    c.call(d.strictEq());
    c.else_();
    c.i32Const(0);
    c.end();
    c.return_();
    c.end();
    readUndefined(1);
    answer(0);
    // (other bytes: not equal whatever the classes are, and isClass can stop)
    for (const at of [0, 1]) d.bytesPayloadBytes(c, (x) => x.localGet(at));
    c.call(d.deps.bytesEquals());
    c.i32Eqz();
    answer(0);
    // One constructor?
    c.localGet(ENTRY[0]);
    c.refIsNull();
    c.ifResult(I32);
    c.localGet(ENTRY[1]);
    c.refIsNull();
    c.ifResult(I32);
    c.localGet(CLASS[0]);
    c.localGet(CLASS[1]);
    c.call(d.deps.strEq());
    c.ifResult(I32);
    c.localGet(CLASS[0]);
    d.deps.lit(c, ERROR);
    c.call(d.deps.strEq());
    c.localTee(TAG);
    c.localGet(CLASS[0]);
    d.deps.lit(c, INSTANCE);
    c.call(d.deps.strEq());
    c.i32Or();
    c.ifResult(I32);
    c.localGet(0);
    c.localGet(1);
    c.localGet(TAG);
    c.call(sameInstance(d));
    c.else_();
    c.i32Const(1);
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
    c.else_();
    c.localGet(ENTRY[1]);
    c.localGet(0);
    c.localGet(CLASS[0]);
    c.call(isClass(d));
    c.end();
    c.else_();
    c.localGet(ENTRY[1]);
    c.refIsNull();
    c.ifResult(I32);
    c.localGet(ENTRY[0]);
    c.localGet(1);
    c.localGet(CLASS[1]);
    c.call(isClass(d));
    c.else_();
    c.localGet(ENTRY[0]);
    c.localGet(ENTRY[1]);
    c.call(d.strictEq());
    c.end();
    c.end();
    c.i32Eqz();
    answer(0);
    // The tags: a first array that has one is compared as bytes; one that
    // has none is "[object Object]", and the second must be too.
    for (const at of [0, 1]) {
      c.localGet(at);
      c.call(bytesTag(d));
      c.localTee(ENTRY[at]!);
      c.refIsNull();
      answer(0);
      pushIsKind(d, c, ENTRY[at]!, at === 0 ? DK.UNDEF : DK.STR);
      c.i32Eqz();
      if (at === 1) {
        answer(1);
        continue;
      }
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.call(sameByteLength(d));
      c.return_();
      c.end();
    }
    c.localGet(ENTRY[1]);
    c.structGet(d.dynT(), DYN_REF);
    emitFlatCast(c, d.deps.strType());
    d.deps.lit(c, "Object");
    c.call(d.deps.strEq());
    d.mb.setBody(idx, [d.dynRef(), d.dynRef(), d.deps.strRef(), d.deps.strRef(), I32], c.bytes());
  });
}
