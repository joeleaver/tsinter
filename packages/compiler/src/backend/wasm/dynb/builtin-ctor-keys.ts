/* The own keys of the built-in constructors read from a dynamic value
 * (`[].constructor`, `err.constructor`: FN_SIG -2) other than String,
 * Number and Boolean (conv-fn-members.ts): what `in`, Object.hasOwn and
 * hasOwnProperty answer. The box carries only `name` and `length`, so
 * reading one of the others still stops by name. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import { SYM_KEY_PREFIX } from "../om/layout.js";
import { FN_NAME, FN_SIG } from "./layout.js";

/** Node 24's own keys beyond `length`, `name` and `prototype`. */
const OWN_KEYS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Array", ["isArray", "from", "fromAsync", "of", `${SYM_KEY_PREFIX}species`]],
  ["Error", ["captureStackTrace", "prepareStackTrace", "isError", "stackTraceLimit"]],
  ["TypeError", []],
  ["RangeError", []],
  ["SyntaxError", []],
  ["URIError", []],
  ["ReferenceError", []],
  ["EvalError", []],
  ["AggregateError", []],
  ["DOMException", [
    "INDEX_SIZE_ERR", "DOMSTRING_SIZE_ERR", "HIERARCHY_REQUEST_ERR", "WRONG_DOCUMENT_ERR", "INVALID_CHARACTER_ERR",
    "NO_DATA_ALLOWED_ERR", "NO_MODIFICATION_ALLOWED_ERR", "NOT_FOUND_ERR", "NOT_SUPPORTED_ERR", "INUSE_ATTRIBUTE_ERR",
    "INVALID_STATE_ERR", "SYNTAX_ERR", "INVALID_MODIFICATION_ERR", "NAMESPACE_ERR", "INVALID_ACCESS_ERR",
    "VALIDATION_ERR", "TYPE_MISMATCH_ERR", "SECURITY_ERR", "NETWORK_ERR", "ABORT_ERR", "URL_MISMATCH_ERR",
    "QUOTA_EXCEEDED_ERR", "TIMEOUT_ERR", "INVALID_NODE_TYPE_ERR", "DATA_CLONE_ERR",
  ]],
]);

/** The constructors whose prototype is Error itself, so its statics are
 * `in` them (DOMException's is Function.prototype). */
const ERROR_SUBCLASSES: readonly string[] = ["TypeError", "RangeError", "SyntaxError", "URIError", "ReferenceError", "EvalError", "AggregateError"];

/** builtinCtorKey's answers. A constructor missing from the table above
 * answers CTOR_KEY_UNKNOWN, which the caller turns into a stop by name. */
export const CTOR_KEY_UNKNOWN = -1;
export const CTOR_KEY_ABSENT = 0;
export const CTOR_KEY_OWN = 1;
export const CTOR_KEY_INHERITED = 2;

/** `%w.dyn.builtinCtorKey(fn, key) → i32`: what `key` is on the built-in
 * constructor in a FUNC box, as Node creates it (`name` and `length` are
 * the caller's); CTOR_KEY_ABSENT for any other function. */
export function builtinCtorKey(d: DynBuilder): number {
  return d.cached("builtinCtorKey", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const answer = (v: number): void => {
      c.i32Const(v);
      c.return_();
    };
    const nameIs = (name: string): void => {
      d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(d.fnT(), FN_NAME);
      d.deps.lit(c, name);
      c.call(d.deps.strEq());
    };
    const answerIfKey = (keys: readonly string[], v: number): void => {
      for (const key of keys) {
        c.localGet(1);
        d.deps.lit(c, key);
        c.call(d.deps.strEq());
        c.ifVoid();
        answer(v);
        c.end();
      }
    };
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_SIG);
    c.i32Const(-2);
    c.i32Ne();
    c.ifVoid();
    answer(CTOR_KEY_ABSENT);
    c.end();
    answerIfKey(["prototype"], CTOR_KEY_OWN);
    for (const [name, keys] of OWN_KEYS) {
      nameIs(name);
      c.ifVoid();
      answerIfKey(keys, CTOR_KEY_OWN);
      if (ERROR_SUBCLASSES.includes(name)) answerIfKey(OWN_KEYS.get("Error")!, CTOR_KEY_INHERITED);
      answer(CTOR_KEY_ABSENT);
      c.end();
    }
    c.i32Const(CTOR_KEY_UNKNOWN);
    d.mb.setBody(idx, [], c.bytes());
  });
}
