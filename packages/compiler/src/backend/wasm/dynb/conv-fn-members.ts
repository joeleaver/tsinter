/* The members of the conversion functions String, Number and Boolean held
 * as dynamic values (the constructor boxes ctorPlaceholderHelper makes,
 * FN_SIG -2). The box carries `name`, `length` and what the program writes
 * to it; what else Node creates on the function is listed here, for
 * builtinKey (builtin-ctor-keys.ts), which every operation asks:
 *
 *  - `prototype` is its own read-only object (primitive-protos.ts);
 *  - Number's constants are read-only numbers;
 *  - the static methods are present, writable and deletable, but reading
 *    or calling one the program has not replaced stops by name;
 *  - any other key is absent, so `then`, `displayName` or `_name` probes
 *    answer as in Node. */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { KEY_ABSENT, KEY_CONSTANT, KEY_METHOD, KEY_NOT, KEY_PROTOTYPE, emitGoneIsAbsent, inheritsStatic, late } from "./builtin-ctor-keys.js";
import type { DynBuilder } from "../dyn.js";
import { SYM_HAS_INSTANCE } from "../om/layout.js";
import { FN_NAME, FN_PROTO_MEMBERS, FN_SIG } from "./layout.js";

export const CONV_FNS = ["String", "Number", "Boolean"] as const;
export type ConvFn = (typeof CONV_FNS)[number];

/** errorProto's first kind that is a primitive's prototype (String's, then
 * Number's and Boolean's, as CONV_FNS orders them). */
export const PRIM_PROTO = 4;

/** Node 24's own static methods of each conversion function. */
const STATIC_METHODS: Record<ConvFn, readonly string[]> = {
  String: ["fromCharCode", "fromCodePoint", "raw"],
  Number: ["isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt"],
  Boolean: [],
};

/** A conversion function's own keys in Node's order. */
export function convFnOwnNames(name: ConvFn): string[] {
  return ["length", "name", "prototype", ...STATIC_METHODS[name], ...(name === "Number" ? NUMBER_CONSTANTS.map(([key]) => key) : [])];
}

/** Number's constants: non-writable, non-enumerable, non-configurable. */
const NUMBER_CONSTANTS: readonly (readonly [string, number])[] = [
  ["MAX_VALUE", Number.MAX_VALUE],
  ["MIN_VALUE", Number.MIN_VALUE],
  ["NaN", NaN],
  ["NEGATIVE_INFINITY", -Infinity],
  ["POSITIVE_INFINITY", Infinity],
  ["MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER],
  ["MIN_SAFE_INTEGER", Number.MIN_SAFE_INTEGER],
  ["EPSILON", Number.EPSILON],
];

/** `%w.dyn.convFnOf(fn) → i32`: which conversion function a FUNC box is
 * (an index into CONV_FNS), or -1. */
export function convFnOf(d: DynBuilder): number {
  return late(d, "convFnOf", "fn", true, (c, boxes) => {
    if (!CONV_FNS.some((name) => boxes.has(name))) {
      c.i32Const(-1);
      return;
    }
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_SIG);
    c.i32Const(-2);
    c.i32Eq();
    c.ifVoid();
    CONV_FNS.forEach((name, i) => {
      if (!boxes.has(name)) return;
      d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(d.fnT(), FN_NAME);
      d.deps.lit(c, name);
      c.call(d.deps.strEq());
      c.ifVoid();
      c.i32Const(i);
      c.return_();
      c.end();
    });
    c.end();
    c.i32Const(-1);
  });
}

/** `%w.dyn.convFnKey(fn, key) → i32`: KEY_NOT, or what `key` is on the
 * conversion function (builtinKey's answers for these three, which every
 * module can read members of). */
export function convFnKey(d: DynBuilder): number {
  return late(d, "convFnKey", "key", true, (c, boxes) => {
    if (!CONV_FNS.some((name) => boxes.has(name))) {
      c.i32Const(KEY_NOT);
      return;
    }
    const WHICH = 2;
    const keyIs = (key: string): void => {
      c.localGet(1);
      d.deps.lit(c, key);
      c.call(d.deps.strEq());
    };
    const answerIf = (keys: readonly string[], answer: number): void => {
      for (const key of keys) {
        keyIs(key);
        c.ifVoid();
        c.i32Const(answer);
        c.return_();
        c.end();
      }
    };
    c.localGet(0);
    c.call(convFnOf(d));
    c.localTee(WHICH);
    c.i32Const(-1);
    c.i32Eq();
    c.ifVoid();
    c.i32Const(KEY_NOT);
    c.return_();
    c.end();
    emitGoneIsAbsent(d, c);
    answerIf(["prototype"], KEY_PROTOTYPE);
    CONV_FNS.forEach((name, i) => {
      if (!boxes.has(name) || STATIC_METHODS[name].length === 0) return;
      c.localGet(WHICH);
      c.i32Const(i);
      c.i32Eq();
      c.ifVoid();
      answerIf(STATIC_METHODS[name], KEY_METHOD);
      if (name === "Number") answerIf(NUMBER_CONSTANTS.map(([key]) => key), KEY_CONSTANT);
      c.end();
    });
    c.i32Const(KEY_ABSENT);
  }, [I32]);
}

/** Pushes whether convFnKey(local 0, local 1) is one of `answers`. */
export function pushConvFnKeyIs(d: DynBuilder, c: Code, ...answers: number[]): void {
  answers.forEach((a, i) => {
    c.localGet(0);
    c.localGet(1);
    c.call(convFnKey(d));
    c.i32Const(a);
    c.i32Eq();
    if (i > 0) c.i32Or();
  });
}

/** For a FUNC box in local 0: returns the prototype object of String,
 * Number or Boolean when it is one of them. Needs the object model. */
export function emitConvFnPrototype(d: DynBuilder, c: Code): void {
  CONV_FNS.forEach((_, i) => {
    c.localGet(0);
    c.call(convFnOf(d));
    c.i32Const(i);
    c.i32Eq();
    c.ifVoid();
    c.call(d.errorProto(PRIM_PROTO + i));
    c.return_();
    c.end();
  });
}

/** Pushes whether the key in local 1 is one of `keys`. */
export function pushKeyIn(d: DynBuilder, c: Code, keys: readonly string[]): void {
  keys.forEach((key, i) => {
    c.localGet(1);
    d.deps.lit(c, key);
    c.call(d.deps.strEq());
    if (i > 0) c.i32Or();
  });
}

/** Pushes the constant the key in local 1 names, as a dynamic value (the
 * caller checked KEY_CONSTANT). */
export function pushConvFnConstant(d: DynBuilder, c: Code): void {
  for (const [key, value] of NUMBER_CONSTANTS) {
    c.localGet(1);
    d.deps.lit(c, key);
    c.call(d.deps.strEq());
    c.ifVoid();
    d.boxSureNum(c, (x) => x.f64Const(value));
    c.return_();
    c.end();
  }
  c.unreachable();
}

/** `%w.dyn.fnInherits(key) → i32`: does Function.prototype or
 * Object.prototype have `key` (what `in` answers for a key the function
 * does not own)? Symbol.hasInstance included. */
function fnInherits(d: DynBuilder): number {
  return d.cached("fnInherits", [d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    [...new Set(["name", "length", ...FN_PROTO_MEMBERS, SYM_HAS_INSTANCE])].forEach((m, i) => {
      c.localGet(0);
      d.deps.lit(c, m);
      c.call(d.deps.strEq());
      if (i > 0) c.i32Or();
    });
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.fnHas(fn, key) → i32`: `key in fn` for a FUNC box. */
export function fnHas(d: DynBuilder): number {
  return d.cached("fnHas", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    c.localGet(1);
    c.call(fnInherits(d));
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(1);
    c.call(d.hasOwn());
    c.localGet(0);
    c.localGet(1);
    c.call(inheritsStatic(d));
    c.i32Or();
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** `%w.dyn.convStaticFn(fn, key) → $dyn`: the static method `key` of the
 * built-in constructor `fn` (the caller checked KEY_METHOD) as a function
 * value with Node's name, length and native-code text; calling it stops by
 * name. A new box each time: the caller stores it as the property. */
export function convStaticFn(d: DynBuilder): number {
  return d.cached("convStaticFn", [d.dynRef(), d.deps.strRef()], [d.dynRef()], (idx) => {
    const thunk = d.mb.declareFunc(d.thunkSig(), "%w.dyn.convStaticThunk");
    d.mb.declareFuncRef(thunk);
    const t = new Code();
    d.deps.fence(t, (x) => {
      // FN_CLOS is the method's own "Number.isNaN" string (below).
      d.deps.lit(x, "calling '");
      x.localGet(0);
      emitFlatCast(x, d.deps.strType());
      x.call(d.deps.concat());
      d.deps.lit(x, "' through a dynamic value is not supported yet");
      x.call(d.deps.concat());
    });
    t.refNull(d.dynT());
    d.mb.setBody(thunk, [], t.bytes());
    const c = new Code();
    d.boxFn(
      c,
      (x) => {
        d.fnPayload(x, (y) => y.localGet(0));
        x.structGet(d.fnT(), FN_NAME);
        d.deps.lit(x, ".");
        x.call(d.deps.concat());
        x.localGet(1);
        x.call(d.deps.concat());
      },
      (x) => x.refFunc(thunk),
      -1,
      (x) => x.localGet(1),
      (x) => {
        // Array.of declares none; these three take two arguments, every
        // other one takes one.
        x.i32Const(1);
        ["parseInt", "captureStackTrace", "prepareStackTrace"].forEach((two) => {
          x.localGet(1);
          d.deps.lit(x, two);
          x.call(d.deps.strEq());
          x.i32Add();
        });
        x.localGet(1);
        d.deps.lit(x, "of");
        x.call(d.deps.strEq());
        x.i32Sub();
      },
      (x) => {
        d.deps.lit(x, "function ");
        x.localGet(1);
        x.call(d.deps.concat());
        d.deps.lit(x, "() { [native code] }");
        x.call(d.deps.concat());
      },
      (x) => x.i32Const(2), // no `prototype`, and no constructor
    );
    d.mb.setBody(idx, [], c.bytes());
  });
}

/** A method call on the FUNC box in local 0, after its own members: a
 * static method of a conversion function stops by name, never Node's
 * "is not a function". Emits nothing for a method none of them has. */
export function emitConvFnStaticCallFence(d: DynBuilder, c: Code, method: string): void {
  CONV_FNS.forEach((name, i) => {
    if (!STATIC_METHODS[name].includes(method)) return;
    c.localGet(0);
    c.call(convFnOf(d));
    c.i32Const(i);
    c.i32Eq();
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, `calling '${name}.${method}' through a dynamic value that holds ${name} is not supported yet`));
    c.refNull(d.dynT());
    c.return_();
    c.end();
  });
}
