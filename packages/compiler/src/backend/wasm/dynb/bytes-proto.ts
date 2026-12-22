/* A typed array, Uint8Array or Buffer held in a dynamic value whose
 * prototype `Object.setPrototypeOf` replaced (GH #914): what its members,
 * its prototype and `instanceof` answer. `in` is bytes-has.ts's, conversion to
 * a string or number bytes-proto-text.ts's, printing bytes-proto-object.ts's.
 *
 * The array's `$bytes`, which every dynamic reference to it shares, holds
 * its LINK (typedarrays.ts withProto): an empty dynamic object whose own
 * prototype is the replacement. So the code that follows an object's
 * prototype chain answers for the array when it is given the link, and
 * only `this` must stay the array.
 *
 * Everything here is emitted only where `bytesProto` is set: a module that
 * calls Object.setPrototypeOf and boxes a byte array. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OBJECT_PROTO_KEYS, pushBytesRef, pushInNames, pushIsByteArray, pushIsCanonicalNumeric } from "./bytes-has.js";
import { DK, DYN_KIND, DYN_REF, FN_NAME } from "./layout.js";
import { REGEX_ACCESSORS, REGEX_PROTO_FNS, TYPED_ELEMS, URL_FENCED } from "./names.js";
import type { DynBuilder } from "../dyn.js";

/** Object.prototype's methods invoke answers for a byte array (or stops
 * on), once the lookup has found that the array inherits them. */
const INVOKE_INHERITED = ["hasOwnProperty", "propertyIsEnumerable", "isPrototypeOf", "valueOf", "toString"];

const REGEX_MEMBERS = [...REGEX_ACCESSORS.keys(), ...REGEX_PROTO_FNS, "lastIndex", "constructor"];
const URL_MEMBERS = [...URL_FENCED, "href", "protocol", "host", "hostname", "pathname", "search"];

/** Can a byte array of this module have a replaced prototype? */
export function bytesProtoLive(d: DynBuilder): boolean {
  return d.deps.bytesProto !== undefined;
}

function protoField(d: DynBuilder): number {
  const field = d.deps.bytesProto;
  if (field === undefined) throw new Error("emitter bug: a replaced prototype asked for in a module without one");
  return field;
}

/** Pushes i32: the `$dyn` in local `at` has one of `kinds`. */
export function pushKindIn(d: DynBuilder, c: Code, at: number, kinds: readonly number[]): void {
  kinds.forEach((k, i) => {
    c.localGet(at);
    c.structGet(d.dynT(), DYN_KIND);
    c.i32Const(k);
    c.i32Eq();
    if (i > 0) c.i32Or();
  });
}

/** Pushes i32: the string in local `key` is one of `names`. */
function pushKeyIn(d: DynBuilder, c: Code, key: number, names: readonly string[]): void {
  names.forEach((name, i) => {
    c.localGet(key);
    d.deps.lit(c, name);
    c.call(d.deps.strEq());
    if (i > 0) c.i32Or();
  });
}

/** `%w.dyn.bytesLink(v) → dyn`: the link of a byte array whose prototype
 * was replaced, or null for every other value. */
export function bytesLink(d: DynBuilder): number {
  return d.cached("bytesLink", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    pushIsByteArray(d, c, 0);
    c.ifResult(d.dynRef());
    pushBytesRef(d, c, 0);
    c.structGet(d.deps.bytesTypeU8(), protoField(d));
    c.refCastNull(d.dynT());
    c.else_();
    c.refNull(d.dynT());
    c.end();
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** Pushes i32: the value in local `at` is a byte array whose prototype was
 * replaced. */
export function pushHasBytesLink(d: DynBuilder, c: Code, at: number): void {
  c.localGet(at);
  c.call(bytesLink(d));
  c.refIsNull();
  c.i32Eqz();
}

/** `%w.dyn.bytesChain(v) → dyn`: `v`, or its link: the value to follow a
 * prototype chain from. */
export function bytesChain(d: DynBuilder): number {
  return d.cached("bytesChain", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(1);
    c.refIsNull();
    c.ifResult(d.dynRef());
    c.localGet(0);
    c.else_();
    c.localGet(1);
    c.end();
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bytesLinkInstance(link) → dyn`: the first error or view of a
 * static value (a class instance, a typed record) on the chain of `link`,
 * or null. */
export function bytesLinkInstance(d: DynBuilder): number {
  return d.cached("bytesLinkInstance", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    c.block();
    c.loop();
    c.localGet(0);
    c.call(d.om.protoBox());
    c.localTee(0);
    c.refIsNull();
    c.brIf(1);
    c.localGet(0);
    c.call(d.isError());
    if (d.viewsLive) {
      d.isView(c, (x) => x.localGet(0));
      c.i32Or();
    }
    c.i32Eqz();
    c.brIf(0);
    c.end();
    c.end();
    c.localGet(0);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesLinkError(link) → dyn`: the error on the chain of `link`,
 * where no class instance comes before it, or null. */
export function bytesLinkError(d: DynBuilder): number {
  return d.cached("bytesLinkError", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    c.localGet(0);
    c.call(bytesLinkInstance(d));
    c.localTee(0);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(0);
    c.call(d.isError());
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    c.end();
    c.refNull(d.dynT());
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesInstance(v) → dyn`: the value whose own class answers
 * `v instanceof C` for an Error class or a program class: of a byte array
 * with a replaced prototype, the error or class instance it inherits from
 * (or its link, an instance of neither); any other value itself. */
export function bytesInstance(d: DynBuilder): number {
  return d.cached("bytesInstance", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const L = 1;
    const W = 2;
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(L);
    c.refIsNull();
    c.ifResult(d.dynRef());
    c.localGet(0);
    c.else_();
    c.localGet(L);
    c.call(bytesLinkInstance(d));
    c.localTee(W);
    c.refIsNull();
    c.ifResult(d.dynRef());
    c.localGet(L);
    c.else_();
    c.localGet(W);
    c.end();
    c.end();
    d.mb.setBody(idx, [d.dynRef(), d.dynRef()], c.bytes());
  });
}

/** Stops the program: member `key` (a string local) of a byte array comes
 * from `source`, whose members a dynamic value does not hold. */
function memberStop(d: DynBuilder, c: Code, key: number, source: string): void {
  d.deps.fence(c, (x) => {
    d.deps.lit(x, "reading '");
    x.localGet(key);
    x.call(d.deps.concat());
    d.deps.lit(x, `' of a typed array or Buffer held in a dynamic value, which inherits it from ${source} after Object.setPrototypeOf, is not supported yet`);
    x.call(d.deps.concat());
  });
}

/** `%w.dyn.bytesLinkBuiltin(link, key) → i32`: does a Map, WeakMap,
 * WeakSet, RegExp or URL on the chain of `link` have the member `key`? The
 * lookup, which sees entries, finds none of them. */
function bytesLinkBuiltin(d: DynBuilder): number {
  return d.cached("bytesLinkBuiltin", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const answerFor = (type: number, names: readonly string[]): void => {
      d.objPayload(c, (x) => x.localGet(0));
      c.refTest(type);
      c.ifVoid();
      pushInNames(d, c, names, 1);
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.end();
    };
    c.block();
    c.loop();
    c.localGet(0);
    c.call(d.om.protoBox());
    c.localTee(0);
    c.refIsNull();
    c.brIf(1);
    c.localGet(0);
    c.localGet(1);
    c.call(d.builtinProtoHas());
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    if (d.regexLive) answerFor(d.objRegexT(), REGEX_MEMBERS);
    if (d.urlLive) answerFor(d.objUrlT(), URL_MEMBERS);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(0);
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesInheritsBuiltin(link) → i32`: is a Map, WeakMap, WeakSet,
 * RegExp or URL on the chain of `link`? */
export function bytesInheritsBuiltin(d: DynBuilder): number {
  return d.cached("bytesInheritsBuiltin", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    c.localGet(0);
    d.deps.lit(c, "constructor");
    c.call(bytesLinkBuiltin(d));
    c.localGet(0);
    d.deps.lit(c, "toString");
    c.call(bytesLinkBuiltin(d));
    c.i32Or();
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.bytesMember(u, link, key, call) → dyn`: `u[key]` for a byte
 * array with a replaced prototype, null with an error pending. An element
 * is the array's own; no other canonical numeric string is a member at all;
 * everything else is the chain's, a getter run with `u` as `this`.
 * With `call`, the read is the callee of `u.key(...)`: a null with nothing
 * pending leaves the call to invoke. */
export function bytesMember(d: DynBuilder): number {
  return d.cached("bytesMember", [d.dynRef(), d.dynRef(), d.deps.strRef(), I32], [d.dynRef()], (idx) => {
    const c = new Code();
    const [U, L, KEY, CALL, M, P, I] = [0, 1, 2, 3, 4, 5, 6];
    const undef = (): void => {
      c.globalGet(d.undefinedGlobal());
      c.return_();
    };
    const toInvoke = (names: readonly string[]): void => {
      c.localGet(CALL);
      c.ifVoid();
      pushKeyIn(d, c, KEY, names);
      c.ifVoid();
      c.refNull(d.dynT());
      c.return_();
      c.end();
      c.end();
    };
    c.localGet(KEY);
    c.call(d.canonIdx());
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(U);
    c.localGet(KEY);
    c.i32Const(0);
    c.call(d.keyGetUnreplaced());
    c.return_();
    c.end();
    c.localGet(L);
    c.call(d.om.getProto());
    c.localTee(P);
    c.refIsNull();
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    d.objPayload(c, (x) => x.localGet(L));
    c.localGet(KEY);
    c.call(d.memberLookup());
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    pushIsCanonicalNumeric(d, c, KEY);
    c.ifVoid();
    undef();
    c.end();
    d.resolveCellInto(c, U, M, (x) => x.refNull(d.dynT()));
    c.localGet(M);
    c.return_();
    c.end();
    // The lookup sees entries. An error and a class instance answer some
    // names from what they are.
    c.localGet(L);
    c.call(bytesLinkInstance(d));
    c.localTee(I);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    pushKeyIn(d, c, KEY, ["constructor"]);
    c.ifVoid();
    c.localGet(I);
    c.call(d.deps.instanceCtor!());
    c.return_();
    c.end();
    c.localGet(I);
    c.call(d.isError());
    c.ifVoid();
    c.localGet(I);
    c.localGet(KEY);
    c.i32Const(0);
    c.call(d.keyGetUnreplaced());
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    pushKindIn(d, c, M, [DK.UNDEF]);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.return_();
    c.end();
    toInvoke(["toString"]);
    c.end();
    c.end();
    // A member that is no entry: a built-in object's, or a class instance's
    // method, which `in` finds.
    c.localGet(L);
    c.localGet(KEY);
    c.call(bytesLinkBuiltin(d));
    c.ifVoid();
    memberStop(d, c, KEY, "a Map, WeakMap, WeakSet, RegExp or URL");
    c.end();
    pushKindIn(d, c, P, [DK.OBJ]);
    c.ifVoid();
    c.localGet(P);
    c.localGet(KEY);
    c.call(d.hasKey());
    c.ifVoid();
    memberStop(d, c, KEY, "a class instance");
    c.end();
    c.end();
    pushInNames(d, c, OBJECT_PROTO_KEYS, KEY);
    c.ifVoid();
    d.objPayload(c, (x) => x.localGet(L));
    c.call(d.om.protoEnd());
    c.i32Eqz();
    c.ifVoid();
    pushKeyIn(d, c, KEY, ["__proto__"]);
    c.ifVoid();
    c.localGet(P);
    c.return_();
    c.end();
    pushKeyIn(d, c, KEY, ["constructor"]);
    c.ifVoid();
    c.call(d.deps.objectCtor!());
    c.return_();
    c.end();
    toInvoke(INVOKE_INHERITED);
    memberStop(d, c, KEY, "Object.prototype");
    c.end();
    c.end();
    c.globalGet(d.undefinedGlobal());
    d.mb.setBody(idx, [d.dynRef(), d.dynRef(), d.dynRef()], c.bytes());
  });
}

/** keyGet for a module where a byte array's prototype can be replaced: that
 * array answers bytesMember, everything else `plain`. */
export function bytesKeyGet(d: DynBuilder, plain: number): number {
  return d.cached("keyGetP", [d.dynRef(), d.deps.strRef(), I32], [d.dynRef()], (idx) => {
    const c = new Code();
    const L = 3;
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(L);
    c.refIsNull();
    c.ifResult(d.dynRef());
    c.localGet(0);
    c.localGet(1);
    c.localGet(2);
    c.call(plain);
    c.else_();
    c.localGet(0);
    c.localGet(L);
    c.localGet(1);
    c.i32Const(0);
    c.call(bytesMember(d));
    c.end();
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** The callee lookup of a method call (ic-call.ts calleeFn), the receiver
 * in local 0 and the name in local 1: where the receiver is a byte array
 * with a replaced prototype, returns the member from the enclosing
 * function, or null where the call is invoke's. */
export function emitBytesCallee(d: DynBuilder, c: Code, link: number): void {
  if (!bytesProtoLive(d)) return;
  c.localGet(0);
  c.call(bytesLink(d));
  c.localTee(link);
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  c.localGet(0);
  c.localGet(link);
  c.localGet(1);
  c.i32Const(1);
  c.call(bytesMember(d));
  c.return_();
  c.end();
}

/** `invoke(name)` for a call site that has made no callee lookup (a name the
 * call cache does not take, or a promise's reaction method): a byte array
 * with a replaced prototype calls the member its chain has. */
export function invokeUnlooked(d: DynBuilder, name: string): number {
  const plain = d.invoke(name);
  if (!bytesProtoLive(d) || name.startsWith("%")) return plain;
  return d.cached(`invokeUnlooked:${name}`, [d.dynRef(), d.arrRef(), d.deps.strRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const M = 3;
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.localGet(0);
    c.localGet(1);
    c.localGet(2);
    c.call(plain);
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(M);
    d.deps.lit(c, name);
    c.i32Const(1);
    c.call(bytesMember(d));
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.globalGet(d.deps.excKind());
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(1);
    c.localGet(2);
    c.call(plain);
    c.return_();
    c.end();
    c.localGet(0);
    c.call(d.thisPush());
    c.localGet(M);
    c.localGet(1);
    c.localGet(2);
    c.call(d.callFn());
    c.localSet(M);
    c.call(d.thisPop());
    c.localGet(M);
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** Object.setPrototypeOf over the value in local 0 and the prototype in
 * local 1: where the first is a byte array and the second an object or
 * null, sets the array's link and returns the array from the enclosing
 * function (null with an error pending). A primitive prototype is left to
 * the caller's TypeError. */
export function emitSetBytesProto(d: DynBuilder, c: Code): void {
  if (!bytesProtoLive(d)) return;
  pushIsByteArray(d, c, 0);
  c.ifVoid();
  pushKindIn(d, c, 1, [DK.UNDEF, DK.BOOL, DK.NUM, DK.STR, DK.BIGINT, DK.SYMBOL]);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(0);
  c.localGet(1);
  c.call(setBytesProto(d));
  c.return_();
  c.end();
  c.end();
}

/** Pushes the name of the byte array's class as V8 writes it in "[object
 * X]": a Buffer is a Uint8Array there. */
function pushClassTag(d: DynBuilder, c: Code, at: number): void {
  if (!d.typedLive) {
    d.deps.lit(c, "Uint8Array");
    return;
  }
  pushKindIn(d, c, at, [DK.BYTES]);
  c.ifResult(d.deps.strRef());
  d.deps.lit(c, "Uint8Array");
  c.else_();
  TYPED_ELEMS.forEach(([, code, name], i) => {
    if (i < TYPED_ELEMS.length - 1) {
      c.localGet(at);
      c.structGet(d.dynT(), DYN_REF);
      c.refCast(d.typedT());
      c.structGet(d.typedT(), 1);
      c.i32Const(code);
      c.i32Eq();
      c.ifResult(d.deps.strRef());
    }
    d.deps.lit(c, name);
    if (i < TYPED_ELEMS.length - 1) c.else_();
  });
  for (let i = 1; i < TYPED_ELEMS.length; i++) c.end();
  c.end();
}

/** `%w.dyn.setBytesProto(u, p) → u`, or null with Node's TypeError pending:
 * the array itself as its prototype, or a new prototype for an array that is
 * not extensible. A prototype that is no plain object throws by name, as it
 * throws for a plain object (GH #279). */
function setBytesProto(d: DynBuilder): number {
  return d.cached("setBytesProto", [d.dynRef(), d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const linked = d.objLinkedT();
    const [O, LINK] = [2, 3];
    const field = protoField(d);
    const level = d.deps.bytesLevel;
    const setLink = (push: () => void): void => {
      c.localGet(O);
      c.refCast(linked);
      push();
      c.structSet(linked, d.olProto());
    };
    pushIsByteArray(d, c, 1);
    c.ifVoid();
    pushBytesRef(d, c, 0);
    pushBytesRef(d, c, 1);
    c.refEq();
    c.ifVoid();
    d.deps.throwTypeError(c, (x) => d.deps.lit(x, "Cyclic __proto__ value"));
    c.refNull(d.dynT());
    c.return_();
    c.end();
    c.end();
    pushKindIn(d, c, 1, [DK.OBJ, DK.NULL]);
    c.i32Eqz();
    c.ifVoid();
    d.deps.throwTypeError(c, (x) => d.deps.lit(x, "Object.setPrototypeOf of a typed array or Buffer held in a dynamic value to an array, a function or another built-in object is not supported yet"));
    c.refNull(d.dynT());
    c.return_();
    c.end();
    pushKindIn(d, c, 1, [DK.NULL]);
    c.ifVoid();
    d.pushNewObj(c, true);
    c.localSet(O);
    c.else_();
    d.pushNewObj(c, false);
    c.localSet(O);
    // Object.prototype is the default link
    c.localGet(1);
    c.structGet(d.dynT(), DYN_REF);
    c.call(d.om.objectProto());
    c.structGet(d.dynT(), DYN_REF);
    c.refEq();
    c.i32Eqz();
    c.ifVoid();
    setLink(() => c.localGet(1));
    c.end();
    c.end();
    d.boxObj(c, (x) => x.localGet(O));
    c.localSet(LINK);
    if (level !== undefined) {
      pushBytesRef(d, c, 0);
      c.structGet(d.deps.bytesTypeU8(), level);
      c.ifVoid();
      c.localGet(0);
      c.localGet(LINK);
      c.call(notExtensible(d));
      c.return_();
      c.end();
    }
    pushBytesRef(d, c, 0);
    c.localGet(LINK);
    c.structSet(d.deps.bytesTypeU8(), field);
    c.localGet(0);
    d.mb.setBody(idx, [d.objRef(), d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bytesNotExtensible(u, link) → u` where `link` holds the
 * prototype the array already has, else null with Node's TypeError
 * pending. V8 names the array by its constructor where the chain answers
 * one, and by its class otherwise. */
function notExtensible(d: DynBuilder): number {
  return d.cached("bytesNotExtensible", [d.dynRef(), d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [OLD, M, MSG] = [2, 3, 4];
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(OLD);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(OLD);
    c.call(d.om.getProto());
    c.localGet(1);
    c.call(d.om.getProto());
    c.call(d.strictEq());
    c.ifVoid();
    c.localGet(0);
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(OLD);
    d.deps.lit(c, "constructor");
    c.i32Const(0);
    c.call(bytesMember(d));
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    pushKindIn(d, c, M, [DK.FUNC]);
    c.ifVoid();
    d.fnPayload(c, (x) => x.localGet(M));
    c.structGet(d.fnT(), FN_NAME);
    c.localSet(MSG);
    c.end();
    c.end();
    c.localGet(MSG);
    c.refIsNull();
    c.ifResult(d.deps.strRef());
    d.deps.lit(c, "[object ");
    pushClassTag(d, c, 0);
    c.call(d.deps.concat());
    d.deps.lit(c, "]");
    c.call(d.deps.concat());
    c.else_();
    d.deps.lit(c, "#<");
    c.localGet(MSG);
    c.call(d.deps.concat());
    d.deps.lit(c, ">");
    c.call(d.deps.concat());
    c.end();
    d.deps.lit(c, " is not extensible");
    c.call(d.deps.concat());
    c.localSet(MSG);
    d.deps.throwTypeError(c, (x) => x.localGet(MSG));
    c.refNull(d.dynT());
    d.mb.setBody(idx, [d.dynRef(), d.dynRef(), d.deps.strRef()], c.bytes());
  });
}
