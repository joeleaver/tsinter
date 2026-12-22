/* ToPrimitive and ToString of a typed array, Uint8Array or Buffer held in a
 * dynamic value whose prototype `Object.setPrototypeOf` replaced (GH #914):
 * they ask the new prototype for `toString` and `valueOf`, never the bytes.
 *
 * bytes-proto.ts explains the array's link. Everything here is emitted only
 * where bytesProtoLive answers true. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { bytesInheritsBuiltin, bytesLink, bytesLinkError, bytesMember, bytesProtoLive, pushHasBytesLink, pushKindIn } from "./bytes-proto.js";
import { DK, DYN_KIND } from "./layout.js";
import type { PrimHint } from "./to-primitive.js";
import type { DynBuilder } from "../dyn.js";

/** Calls the FUNC in local `m` with the array in local 0 as `this` and no
 * arguments; its answer, or null with an error pending, goes to `out`. */
function callMember(d: DynBuilder, c: Code, m: number, name: string, out: number): void {
  c.localGet(0);
  c.call(d.thisPush());
  c.localGet(m);
  d.pushNewArr(c);
  d.deps.lit(c, name);
  c.call(d.callFn());
  c.localSet(out);
  c.call(d.thisPop());
}

/** `%w.dyn.bytesInheritedText(u, link) → str`: what the built-in `toString`
 * that `u` inherits answers, or null with an error pending: over an error on
 * the chain Error.prototype's, from the `name` and `message` read off `u`;
 * else Object.prototype's. */
export function bytesInheritedText(d: DynBuilder): number {
  const str = d.deps.strRef();
  return d.cached("bytesInheritedText", [d.dynRef(), d.dynRef()], [str], (idx) => {
    const c = new Code();
    const [U, L, V, NAME, MSG] = [0, 1, 2, 3, 4];
    const read = (key: string, absent: string, into: number): void => {
      c.localGet(U);
      c.localGet(L);
      d.deps.lit(c, key);
      c.i32Const(0);
      c.call(bytesMember(d));
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      c.refNull(d.deps.strType());
      c.return_();
      c.end();
      pushKindIn(d, c, V, [DK.UNDEF]);
      c.ifResult(str);
      d.deps.lit(c, absent);
      c.else_();
      c.localGet(V);
      c.call(d.toStrUser());
      c.end();
      c.localTee(into);
      c.refIsNull();
      c.ifVoid();
      c.refNull(d.deps.strType());
      c.return_();
      c.end();
    };
    const empty = (at: number): void => {
      c.localGet(at);
      d.deps.lit(c, "");
      c.call(d.deps.strEq());
    };
    c.localGet(L);
    c.call(bytesLinkError(d));
    c.refIsNull();
    c.ifVoid();
    // A Map, RegExp or URL has a tag or a toString of its own.
    c.localGet(L);
    c.call(bytesInheritsBuiltin(d));
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, "converting a typed array or Buffer held in a dynamic value to a string, after Object.setPrototypeOf made it inherit from a built-in object, is not supported yet"));
    c.end();
    d.deps.lit(c, "[object Object]");
    c.return_();
    c.end();
    read("name", "Error", NAME);
    read("message", "", MSG);
    empty(NAME);
    c.ifVoid();
    c.localGet(MSG);
    c.return_();
    c.end();
    empty(MSG);
    c.ifVoid();
    c.localGet(NAME);
    c.return_();
    c.end();
    c.localGet(NAME);
    d.deps.lit(c, ": ");
    c.call(d.deps.concat());
    c.localGet(MSG);
    c.call(d.deps.concat());
    d.mb.setBody(idx, [d.dynRef(), str, str], c.bytes());
  });
}

/** `%w.dyn.bytesToPrimStr(u, link) → dyn` / `bytesToPrimNum`: ToPrimitive
 * of `u` with that hint, or null with an error pending. */
export function bytesToPrimitive(d: DynBuilder, hint: PrimHint): number {
  return d.cached(hint === "string" ? "bytesToPrimStr" : "bytesToPrimNum", [d.dynRef(), d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const [U, L, M, S] = [0, 1, 2, 3];
    for (const name of hint === "string" ? ["toString", "valueOf"] : ["valueOf", "toString"]) {
      c.localGet(U);
      c.localGet(L);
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
      // Object.prototype's valueOf answers the array: the next one decides.
      if (name === "toString") {
        c.localGet(U);
        c.localGet(L);
        c.call(bytesInheritedText(d));
        c.localTee(S);
        c.refIsNull();
        c.ifVoid();
        c.refNull(d.dynT());
        c.return_();
        c.end();
        d.boxStr(c, (x) => x.localGet(S));
        c.return_();
      }
      c.else_();
      pushKindIn(d, c, M, [DK.FUNC]);
      c.ifVoid();
      callMember(d, c, M, name, M);
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      c.refNull(d.dynT());
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(d.dynT(), DYN_KIND);
      c.call(d.kindIsPrim());
      c.ifVoid();
      c.localGet(M);
      c.return_();
      c.end();
      c.end();
      c.end();
    }
    d.deps.throwTypeError(c, (x) => d.deps.lit(x, "Cannot convert object to primitive value"));
    c.refNull(d.dynT());
    d.mb.setBody(idx, [d.dynRef(), d.deps.strRef()], c.bytes());
  });
}

/** In toPrimitive, the value in local 0 and `link` a free `$dyn` local:
 * answers for a byte array with a replaced prototype. */
export function emitBytesToPrimitive(d: DynBuilder, c: Code, link: number, hint: PrimHint): void {
  ifLinked(d, c, link, () => {
    c.localGet(0);
    c.localGet(link);
    c.call(bytesToPrimitive(d, hint));
    c.return_();
  });
}

/** Where local 0 holds a byte array with a replaced prototype, converts it
 * in place with the string hint: a null of the type `result` is returned with
 * an error pending. */
export function emitBytesPropertyKey(d: DynBuilder, c: Code, result: number): void {
  if (!bytesProtoLive(d)) return;
  pushHasBytesLink(d, c, 0);
  c.ifVoid();
  c.localGet(0);
  c.call(d.toPrimitive("string"));
  c.localTee(0);
  c.refIsNull();
  c.ifVoid();
  c.refNull(result);
  c.return_();
  c.end();
  c.end();
}

/** In invoke("toString"), the receiver in local 0, where the callee lookup
 * found a built-in prototype's `toString`: answers for a byte array with a
 * replaced prototype. */
export function emitBytesInvokeToString(d: DynBuilder, c: Code, s: number): void {
  if (!bytesProtoLive(d)) return;
  pushHasBytesLink(d, c, 0);
  c.ifVoid();
  c.localGet(0);
  c.localGet(0);
  c.call(bytesLink(d));
  c.call(bytesInheritedText(d));
  c.localTee(s);
  c.refIsNull();
  c.ifVoid();
  c.refNull(d.dynT());
  c.return_();
  c.end();
  d.boxStr(c, (x) => x.localGet(s));
  c.return_();
  c.end();
}

/** Runs `body` where local 0 holds a byte array with a replaced prototype,
 * its link then in local `link`. */
export function ifLinked(d: DynBuilder, c: Code, link: number, body: () => void): void {
  if (!bytesProtoLive(d)) return;
  c.localGet(0);
  c.call(bytesLink(d));
  c.localTee(link);
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  body();
  c.end();
}

/** In toStr, whose callers cannot take an error: answers for a byte array
 * with a replaced prototype, and stops by name where the conversion throws. */
export function emitBytesToStr(d: DynBuilder, c: Code, link: number): void {
  ifLinked(d, c, link, () => {
    c.localGet(0);
    c.localGet(link);
    c.call(bytesToPrimitive(d, "string"));
    c.localTee(link);
    c.refIsNull();
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, "a conversion to a string here that throws, of a typed array or Buffer held in a dynamic value whose prototype Object.setPrototypeOf replaced, is not supported yet"));
    c.end();
    c.localGet(link);
    c.call(d.toStr());
    c.return_();
  });
}

/** In fmtSUser: does `%s` take String() of a byte array with a replaced
 * prototype? Where it finds a `toString` function that is no built-in
 * prototype's. A getter that throws answers 0 with its error pending. */
export function emitBytesFmtS(d: DynBuilder, c: Code, link: number): void {
  ifLinked(d, c, link, () => {
    c.localGet(0);
    c.localGet(link);
    d.deps.lit(c, "toString");
    c.i32Const(1);
    c.call(bytesMember(d));
    c.localTee(link);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    pushKindIn(d, c, link, [DK.FUNC]);
    c.end();
    c.return_();
  });
}

/** In toStrMember (`u.toString()`: the receiver in local 0, its spelling in
 * 1, whether it has an argument in 2): answers for a byte array with a
 * replaced prototype. */
export function emitBytesToStrMember(d: DynBuilder, c: Code, link: number, m: number, s: number): void {
  ifLinked(d, c, link, () => {
    const pendingNull = (): void => {
      c.refIsNull();
      c.ifVoid();
      c.refNull(d.dynT());
      c.return_();
      c.end();
    };
    c.localGet(0);
    c.localGet(link);
    d.deps.lit(c, "toString");
    c.i32Const(1);
    c.call(bytesMember(d));
    c.localTee(m);
    c.refIsNull();
    c.ifVoid();
    c.globalGet(d.deps.excKind());
    c.ifVoid();
    c.refNull(d.dynT());
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(link);
    c.call(bytesInheritedText(d));
    c.localTee(s);
    pendingNull();
    d.boxStr(c, (x) => x.localGet(s));
    c.return_();
    c.end();
    pushKindIn(d, c, m, [DK.FUNC]);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(1);
    c.call(d.notFn());
    c.refNull(d.dynT());
    c.return_();
    c.end();
    c.localGet(2);
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, "calling an object's own toString member with an argument is not supported yet"));
    c.end();
    callMember(d, c, m, "toString", m);
    c.localGet(m);
    pendingNull();
    pushKindIn(d, c, m, [DK.STR]);
    c.i32Eqz();
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, "an own toString member that answers a non-string value, called as a method, is not supported yet"));
    c.end();
    c.localGet(m);
    c.return_();
  });
}
