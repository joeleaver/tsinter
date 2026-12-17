/* The members of the conversion functions String, Number and Boolean held
 * as dynamic values (the constructor boxes ctorPlaceholderHelper makes,
 * FN_SIG -2). The box carries `name`, `length` and what the program writes
 * to it. A member Node's function has beyond those stops by name; a key
 * Node's function does not have reads undefined, so `then`, `displayName`
 * or `_name` probes answer as in Node. */
import type { Code } from "../code.js";
import { I32 } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import { FN_NAME, FN_PROTO_MEMBERS, FN_SIG } from "./layout.js";

/** Node 24's own static methods of each conversion function. */
const STATIC_METHODS: Record<string, readonly string[]> = {
  String: ["fromCharCode", "fromCodePoint", "raw"],
  Number: ["isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt"],
  Boolean: [],
};

/** The other own members, beyond `name`, `length` and `prototype`. */
const STATIC_VALUES: Record<string, readonly string[]> = {
  String: [],
  Number: [
    "MAX_VALUE", "MIN_VALUE", "NaN", "NEGATIVE_INFINITY", "POSITIVE_INFINITY",
    "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "EPSILON",
  ],
  Boolean: [],
};

/** Pushes whether the FUNC box in local 0 is the conversion function
 * `name`. */
function pushIsConvFn(d: DynBuilder, c: Code, name: string): void {
  d.fnPayload(c, (x) => x.localGet(0));
  c.structGet(d.fnT(), FN_SIG);
  c.i32Const(-2);
  c.i32Eq();
  c.ifResult(I32);
  d.fnPayload(c, (x) => x.localGet(0));
  c.structGet(d.fnT(), FN_NAME);
  d.deps.lit(c, name);
  c.call(d.deps.strEq());
  c.else_();
  c.i32Const(0);
  c.end();
}

/** keyGet, for a FUNC box in local 0 and the key in local 1: pushes whether
 * the box is a conversion function and the key is no member Node's has (a
 * well-known symbol's reserved key included: `instanceof` reads
 * Symbol.hasInstance and applies the default on undefined). */
export function pushConvFnLacksKey(d: DynBuilder, c: Code): void {
  const pushKeyIn = (keys: readonly string[]): void => {
    c.i32Const(0);
    for (const key of keys) {
      c.localGet(1);
      d.deps.lit(c, key);
      c.call(d.deps.strEq());
      c.i32Or();
    }
  };
  // Every constructor box has these; the rest is per function.
  pushKeyIn(["prototype", ...FN_PROTO_MEMBERS]);
  c.ifResult(I32);
  c.i32Const(0);
  c.else_();
  c.i32Const(0);
  for (const name of ["String", "Number", "Boolean"]) {
    pushIsConvFn(d, c, name);
    c.ifResult(I32);
    pushKeyIn([...STATIC_METHODS[name]!, ...STATIC_VALUES[name]!]);
    c.i32Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
    c.i32Or();
  }
  c.end();
}

/** A method call on the FUNC box in local 0, after its own members: a
 * static method of a conversion function stops by name, never Node's
 * "is not a function". Emits nothing for a method none of them has. */
export function emitConvFnStaticCallFence(d: DynBuilder, c: Code, method: string): void {
  for (const name of ["String", "Number", "Boolean"]) {
    if (!STATIC_METHODS[name]!.includes(method)) continue;
    pushIsConvFn(d, c, name);
    c.ifVoid();
    d.deps.fence(c, (x) => d.deps.lit(x, `calling '${name}.${method}' through a dynamic value that holds ${name} is not supported yet`));
    c.refNull(d.dynT());
    c.return_();
    c.end();
  }
}
