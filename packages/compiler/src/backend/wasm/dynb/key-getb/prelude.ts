/* %w.dyn.keyGet's first steps (dynb/key-get.ts runs them in order): load the
 * receiver's kind, the bigint fence, a symbol's and a typed array's own
 * surfaces, the nullish receiver, and the promise method boxes. */
import { DK, DYN_KIND } from "../layout.js";
import type { DynBuilder } from "../../dyn.js";
import type { KeyGetFrame } from "./frame.js";

/** The names BigInt.prototype and Object.prototype answer a bigint. */
const BIGINT_MEMBERS = ["constructor", "toString", "valueOf", "toLocaleString", "__proto__", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable",
  "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"];

/** Loads the receiver's kind into K; a bigint's, a symbol's and a dynamic
 * typed array's own surfaces answer here. */
export function emitReceiverPrelude(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K, MSG } = f;
  c.localGet(0);
  c.structGet(dynT, DYN_KIND);
  c.localSet(K);
  // A bigint has no property of its own: its prototypes' members, and any
  // symbol key, stop by name; any other key reads undefined (Node).
  this.bigArm(c, K, () => {
    const member = (): void => {
      c.ifVoid();
      this.bigFence(c, K, "reading a member of");
      c.end();
    };
    for (const m of BIGINT_MEMBERS) {
      c.localGet(1);
      this.deps.lit(c, m);
      c.call(this.deps.strEq());
      member();
    }
    if (this.symLive) {
      c.localGet(1);
      c.call(this.reservedKey());
      member();
    }
    c.globalGet(this.undefinedGlobal());
  });
  // A symbol's own surface: `description`; Symbol.prototype's other
  // members stop by name; any other key reads undefined (Node).
  this.symArm(c, K, () => {
    c.localGet(1);
    this.deps.lit(c, "description");
    c.call(this.deps.strEq());
    c.ifVoid();
    this.symPayload(c, 0);
    c.structGet(this.deps.sym!.symType(), this.deps.sym!.descField());
    c.localTee(MSG);
    c.refIsNull();
    c.ifResult(this.dynRef());
    c.globalGet(this.undefinedGlobal());
    c.else_();
    this.boxStr(c, (x) => x.localGet(MSG));
    c.end();
    c.return_();
    c.end();
    for (const m of ["toString", "valueOf", "constructor"]) {
      c.localGet(1);
      this.deps.lit(c, m);
      c.call(this.deps.strEq());
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, `reading '${m}' of a Symbol held in a dynamic value as a value is not supported yet`));
      c.unreachable();
      c.end();
    }
    c.globalGet(this.undefinedGlobal());
  });
  // Unit I: a dynamic typed array's own surface (dyn.ts typedKey).
  this.typedArm(c, 0, K, () => {
    c.localGet(0);
    c.localGet(1);
    c.call(this.typedKey());
  });
}

/** An undefined or null receiver: `opt` short-circuits, else Node's TypeError. */
export function emitNullishReceiver(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K, MSG } = f;
  // Nullish receiver: short-circuit, or Node's message.
  c.localGet(K);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  c.localGet(K);
  c.i32Const(DK.NULL);
  c.i32Eq();
  c.i32Or();
  c.ifVoid();
  c.localGet(2);
  c.ifVoid();
  c.globalGet(this.undefinedGlobal());
  c.return_();
  c.end();
  c.localGet(K);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  c.ifResult(this.deps.strRef());
  this.deps.lit(c, "Cannot read properties of undefined (reading '");
  c.else_();
  this.deps.lit(c, "Cannot read properties of null (reading '");
  c.end();
  c.localGet(1);
  c.call(this.deps.concat());
  this.deps.lit(c, "')");
  c.call(this.deps.concat());
  c.localSet(MSG);
  this.deps.throwTypeError(c, (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
}

/** Promise.prototype's then/catch/finally read off a promise, and the
 * call/apply/bind of those boxes stopping by name. */
export function emitPromiseMembers(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K } = f;
  // A promise's then/catch/finally read as a value (S015's promise
  // amendment): Promise.prototype's interned method boxes.
  c.localGet(K);
  c.i32Const(DK.PROMISE);
  c.i32Eq();
  c.ifVoid();
  for (const m of ["then", "catch", "finally"] as const) {
    c.localGet(1);
    this.deps.lit(c, m);
    c.call(this.deps.strEq());
    c.ifVoid();
    c.call(this.promiseMethodFn(m));
    c.return_();
    c.end();
  }
  c.end();
  // Function.prototype's call/apply/bind read off one of those boxes:
  // not modeled on them (S015's promise amendment) — stops by name.
  c.localGet(K);
  c.i32Const(DK.FUNC);
  c.i32Eq();
  c.ifVoid();
  for (const m of ["then", "catch", "finally"] as const) {
    const g = this.promiseMethodGlobals.get(m);
    if (g === undefined) continue;
    c.localGet(0);
    c.globalGet(g);
    c.refEq();
    c.ifVoid();
    for (const fk of ["call", "apply", "bind"] as const) {
      c.localGet(1);
      this.deps.lit(c, fk);
      c.call(this.deps.strEq());
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, `reading '${fk}' of Promise.prototype.${m} read as a value from a dynamic promise`));
      c.refNull(dynT);
      c.return_();
      c.end();
    }
    c.end();
  }
  c.end();
}
