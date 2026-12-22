/* DynBuilder part: an untyped container's builtin prototype (GH
 * #183/#185): its proto code, the iterator source, and the bound method
 * values a member read of Map, WeakMap, WeakSet, RegExp or Promise
 * methods answers.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, OBJ_PROTO, OBJ_PROTO_NULL, OBJ_PROTO_MAP, BUILTIN_OBJ_NAMES } from "./layout.js";
import { BUILTIN_ARITY, BUILTIN_PROTO_NAMES_BY_CLASS, BUILTIN_METHODS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynBuiltinMethodsPart = {
  /** With the OBJ payload's proto code on the stack, leaves i32: is it a
   * null-prototype object. A plain flag test where codes 2-4 cannot
   * exist, so those modules' bytes are unchanged. */
  protoIsNull(c: Code): void {
    if (!this.builtinObjsLive) return;
    c.i32Const(OBJ_PROTO_NULL);
    c.i32Eq();
  },

  /** With an OBJ payload's proto code in local `code`, pushes the class
   * name text `render(name)` gives for each stand-in class and `other`
   * for every other code — a chain of ifs over the three codes. */
  pushByBuiltinProto(c: Code, code: number, render: (name: string) => string, other: (c: Code) => void): void {
    for (const [tag, name] of BUILTIN_OBJ_NAMES) {
      c.localGet(code);
      c.i32Const(tag);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, render(name));
      c.else_();
    }
    other(c);
    for (let i = 0; i < BUILTIN_OBJ_NAMES.length; i++) c.end();
  },

  /** %w.dyn.builtinOf(d) → i32: the proto code of an OBJ value, 0 for
   * every other kind. Built only where builtinObjs is live. */
  builtinOf(): number {
    return this.cached("builtinOf", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      this.objPayload(c, (x) => x.localGet(0));
      c.structGet(this.objT(), OBJ_PROTO);
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.iterSrc(d) → d, or, when d is an untyped Map, a fresh array
   * of its [key, value] entries in insertion order (GH #183/#185; board
   * #218's stand-in iterated nothing). The WeakMap and WeakSet stay OBJ,
   * which is not iterable, as in Node. */
  iterSrc(): number {
    return this.cached("iterSrc", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(this.dynRef());
      if (this.builtinTablesLive) {
        c.localGet(0);
        c.call(this.builtinMapEntries());
      } else {
        this.pushNewArr(c);
        c.localSet(1);
        this.boxArr(c, (x) => x.localGet(1));
      }
      c.else_();
      c.localGet(0);
      c.end();
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.bmethod:<Class>.<name>() → the interned FUNC box an untyped
   * container's method reads as (`const s = m.set`, `m[name]`): Node's
   * name, length and native-code text, one box per class and name (so
   * `m.get === n.get`), whose thunk calls the method on its `this` — a
   * receiver of another class stops by name. */
  builtinMethodFn(cls: number, method: string): number {
    const clsName = BUILTIN_OBJ_NAMES.find(([tag]) => tag === cls)![1];
    const key = `${clsName}.${method}`;
    const hit = this.builtinMethodFns.get(key);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.bmethod:${key}`);
    this.builtinMethodFns.set(key, idx);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.bthunk:${key}`);
    this.mb.declareFuncRef(thunk);
    {
      const c = new Code();
      const R = 2;
      c.call(this.thisGet());
      c.localTee(R);
      c.call(this.builtinOf());
      c.i32Const(cls);
      c.i32Eq();
      c.ifVoid();
      c.localGet(R);
      c.localGet(1);
      this.deps.lit(c, `${clsName}.prototype.${method}`);
      c.call(this.invoke(method));
      c.return_();
      c.end();
      this.deps.fence(c, (x) => this.deps.lit(x, `${clsName}.prototype.${method} called on a receiver that is not an untyped ${clsName}`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [this.dynRef()], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, `${clsName}.prototype.${method}`),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      BUILTIN_ARITY[method] ?? 0,
      (x) => this.deps.lit(x, `function ${method}() { [native code] }`),
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.dyn.rmethod:<label>() → the interned FUNC box a built-in method
   * reads as (`re.test`, `u[k]`): Node's name and length, one box per label
   * (`a.test === b.test`), whose thunk runs the method on its `this`; a
   * receiver `pushIsReceiver` (i32, from its local) turns down stops by
   * name. `nativeText`: its string is the native-code text; without it the
   * conversion stops by name (S019). */
  receiverMethodFn(m: {
    label: string;
    method: string;
    arity: number;
    nativeText: boolean;
    receiver: string;
    pushIsReceiver: (c: Code, recv: number) => void;
  }): number {
    const { label, method } = m;
    const hit = this.builtinMethodFns.get(label);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.rmethod:${label}`);
    this.builtinMethodFns.set(label, idx);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.rthunk:${label}`);
    this.mb.declareFuncRef(thunk);
    {
      const c = new Code();
      const R = 2;
      c.call(this.thisGet());
      c.localSet(R);
      m.pushIsReceiver(c, R);
      c.ifVoid();
      c.localGet(R);
      c.localGet(1);
      this.deps.lit(c, label);
      c.call(this.invoke(method));
      c.return_();
      c.end();
      this.deps.fence(c, (x) => this.deps.lit(x, `${label} called on a receiver that is not a ${m.receiver}`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [this.dynRef()], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, label),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      m.arity,
      m.nativeText ? (x) => this.deps.lit(x, `function ${method}() { [native code] }`) : undefined,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The function value an island RegExp's `test` reads as (`re.test`
   * before a call through the value — a JavaScript source's member call
   * reads the member, then calls it with `this` the receiver):
   * RegExp.prototype.test, on an island RegExp only. */
  regexMethodFn(method: "test"): number {
    return this.receiverMethodFn({
      label: `RegExp.prototype.${method}`,
      method,
      arity: 1,
      nativeText: true,
      receiver: "RegExp shared into dynamic code",
      pushIsReceiver: (c, r) => {
        c.localGet(r);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifResult(I32);
        this.objPayload(c, (x) => x.localGet(r));
        c.refTest(this.objRegexT());
        c.else_();
        c.i32Const(0);
        c.end();
      },
    });
  },

  /** %w.dyn.pmethod:<name>() → the interned FUNC box a dynamic PROMISE's
   * `then` / `catch` / `finally` reads as (SEMANTICS.md S015's promise
   * amendment): one box per name, as Promise.prototype's are (`p.then ===
   * q.then`), truthy, `typeof` "function", with Node's name, length and
   * native-code text. Calling it as a value stops by name (method calls
   * dispatch directly and never come here). commander's thenable test reads it:
   * `promise?.then && typeof promise.then === 'function'`. */
  promiseMethodFn(method: "then" | "catch" | "finally"): number {
    const key = `Promise.${method}`;
    const hit = this.builtinMethodFns.get(key);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.pmethod:${method}`);
    this.builtinMethodFns.set(key, idx);
    this.promiseMethodGlobals.set(method, g);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.pthunk:${method}`);
    this.mb.declareFuncRef(thunk);
    {
      // A call through the value (`p.then.call(p, f)`, a detached `t(f)`)
      // stops by name: the promise reaction is the emitter's, gated per
      // module before this body could be requested. Method calls
      // (`p.then(f)`) never reach here — they dispatch directly.
      const c = new Code();
      this.deps.fence(c, (x) => this.deps.lit(x, `calling Promise.prototype.${method} read as a value from a dynamic promise (call it as a method: p.${method}(...))`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, `Promise.prototype.${method}`),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      method === "then" ? 2 : 1,
      (x) => this.deps.lit(x, `function ${method}() { [native code] }`),
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.dyn.builtinMember(d, key) → the method function an untyped
   * container's class has under `key` (an own property of that name
   * shadows it), or null. */
  builtinMember(): number {
    return this.cached("builtinMember", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const P = 2;
      c.localGet(0);
      c.call(this.builtinOf());
      c.localTee(P);
      c.i32Const(OBJ_PROTO_MAP);
      c.i32LtU();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      // An own property shadows the prototype's.
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const [method, classes] of BUILTIN_METHODS) {
        if (method.startsWith("%")) continue;
        c.localGet(1);
        this.deps.lit(c, method);
        c.call(this.deps.strEq());
        c.ifVoid();
        for (const cls of classes) {
          c.localGet(P);
          c.i32Const(cls);
          c.i32Eq();
          c.ifVoid();
          c.call(this.builtinMethodFn(cls, method));
          c.return_();
          c.end();
        }
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.builtinProtoHas(d, key) → i32: is `key` a member of the
   * untyped container `d`'s class prototype (0 for anything else)? */
  builtinProtoHas(): number {
    return this.cached("builtinProtoHas", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const P = 2;
      c.localGet(0);
      c.call(this.builtinOf());
      c.localSet(P);
      for (const [cls, names] of BUILTIN_PROTO_NAMES_BY_CLASS) {
        c.localGet(P);
        c.i32Const(cls);
        c.i32Eq();
        c.ifVoid();
        for (const name of names) {
          c.localGet(1);
          this.deps.lit(c, name);
          c.call(this.deps.strEq());
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        c.end();
      }
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    protoIsNull: (typeof dynBuiltinMethodsPart)["protoIsNull"];
    pushByBuiltinProto: (typeof dynBuiltinMethodsPart)["pushByBuiltinProto"];
    builtinOf: (typeof dynBuiltinMethodsPart)["builtinOf"];
    iterSrc: (typeof dynBuiltinMethodsPart)["iterSrc"];
    builtinMethodFn: (typeof dynBuiltinMethodsPart)["builtinMethodFn"];
    receiverMethodFn: (typeof dynBuiltinMethodsPart)["receiverMethodFn"];
    regexMethodFn: (typeof dynBuiltinMethodsPart)["regexMethodFn"];
    promiseMethodFn: (typeof dynBuiltinMethodsPart)["promiseMethodFn"];
    builtinMember: (typeof dynBuiltinMethodsPart)["builtinMember"];
    builtinProtoHas: (typeof dynBuiltinMethodsPart)["builtinProtoHas"];
  }
}
