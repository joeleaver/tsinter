/* What a built-in constructor held as a dynamic value owns (the boxes
 * ctorPlaceholderHelper makes, FN_SIG -2: `[].constructor`,
 * `err.constructor`, String, Number, Boolean), beyond `name` and `length`,
 * which every function box answers itself.
 *
 * One question, `builtinKey(fn, key)`, for every operation that asks (`in`,
 * Object.hasOwn, hasOwnProperty, write, delete, defineProperty, descriptors,
 * key listing): what `key` is on the function NOW, as far as Node created
 * it. The tables below say what Node creates. The program can delete such a
 * property, so a delete is recorded in the function's `gone` object
 * (fnPropsT) and the answer is then KEY_ABSENT for good: a key written again
 * after that is the program's own, like any other. What the program wrote
 * or redefined is in the function's own table, which each caller reads
 * first.
 *
 * Only the constructors the module builds a box for can be asked about, so
 * the bodies here are built last (finishCtorFns) and hold no other table.
 * A module built without the assembler has no box, so they are built at
 * once there (late). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import { SYM_KEY_PREFIX } from "../om/layout.js";
import { convFnKey } from "./conv-fn-members.js";
import { ENTRY_KEY, FN_CLOS, FN_NAME, FN_SIG, OBJ_ENTRIES, OBJ_LEN } from "./layout.js";

/** builtinKey's answers. KEY_NOT: the function is no built-in constructor
 * read from a value. KEY_UNKNOWN: it is one without a table here, which the
 * caller turns into a stop by name. A positive answer is an own key. */
export const KEY_UNKNOWN = -2;
export const KEY_NOT = -1;
export const KEY_ABSENT = 0;
/** A static method: writable, non-enumerable, configurable. */
export const KEY_METHOD = 1;
/** `prototype`: read-only, non-enumerable, non-configurable. */
export const KEY_PROTOTYPE = 2;
/** Number's constants: the same attributes. */
export const KEY_CONSTANT = 3;
/** DOMException's constants: read-only, ENUMERABLE, non-configurable. */
export const KEY_SHOWN = 4;
/** Error.stackTraceLimit: an ordinary (enumerable) property. */
export const KEY_LIMIT = 5;
/** Array[Symbol.species]: a configurable getter. */
export const KEY_GETTER = 6;

const ERROR_METHODS = ["captureStackTrace", "prepareStackTrace", "isError"];

/** Node 24's own keys of each constructor but String, Number and Boolean
 * (conv-fn-members.ts), beyond `length`, `name` and `prototype`. */
const OWN_KEYS: ReadonlyMap<string, readonly (readonly [number, readonly string[]])[]> = new Map([
  ["Array", [[KEY_METHOD, ["isArray", "from", "fromAsync", "of"]], [KEY_GETTER, [`${SYM_KEY_PREFIX}species`]]]],
  ["Error", [[KEY_METHOD, ERROR_METHODS], [KEY_LIMIT, ["stackTraceLimit"]]]],
  ["TypeError", []],
  ["RangeError", []],
  ["SyntaxError", []],
  ["URIError", []],
  ["ReferenceError", []],
  ["EvalError", []],
  ["AggregateError", []],
  ["DOMException", [[KEY_SHOWN, [
    "INDEX_SIZE_ERR", "DOMSTRING_SIZE_ERR", "HIERARCHY_REQUEST_ERR", "WRONG_DOCUMENT_ERR", "INVALID_CHARACTER_ERR",
    "NO_DATA_ALLOWED_ERR", "NO_MODIFICATION_ALLOWED_ERR", "NOT_FOUND_ERR", "NOT_SUPPORTED_ERR", "INUSE_ATTRIBUTE_ERR",
    "INVALID_STATE_ERR", "SYNTAX_ERR", "INVALID_MODIFICATION_ERR", "NAMESPACE_ERR", "INVALID_ACCESS_ERR",
    "VALIDATION_ERR", "TYPE_MISMATCH_ERR", "SECURITY_ERR", "NETWORK_ERR", "ABORT_ERR", "URL_MISMATCH_ERR",
    "QUOTA_EXCEEDED_ERR", "TIMEOUT_ERR", "INVALID_NODE_TYPE_ERR", "DATA_CLONE_ERR",
  ]]]],
]);

/** The constructors whose prototype is Error itself, so its statics are
 * `in` them (DOMException's is Function.prototype). */
const ERROR_SUBCLASSES: readonly string[] = ["TypeError", "RangeError", "SyntaxError", "URIError", "ReferenceError", "EvalError", "AggregateError"];

/** A function whose body is built by finishCtorFns, where the owner boxes
 * built-in constructors (DynDeps.builtinCtorBoxes); elsewhere no box exists,
 * so it is built at once, for none. `boxes`: the built-in constructors the
 * module has a box for, each with its box's helper. */
export function late(
  d: DynBuilder,
  key: string,
  params: "key" | "fn",
  results: boolean,
  build: (c: Code, boxes: ReadonlyMap<string, number>) => void,
  locals: ValType[] = [],
): number {
  return d.cached(key, params === "key" ? [d.dynRef(), d.deps.strRef()] : [d.dynRef()], results ? [I32] : [], (idx) => {
    const finish = (boxes: ReadonlyMap<string, number>): void => {
      const c = new Code();
      build(c, boxes);
      d.mb.setBody(idx, locals, c.bytes());
    };
    if (d.deps.builtinCtorBoxes === true) d.lateCtorFns.push(finish);
    else finish(new Map());
  });
}

function pushSigIsBuiltin(d: DynBuilder, c: Code): void {
  d.fnPayload(c, (x) => x.localGet(0));
  c.structGet(d.fnT(), FN_SIG);
  c.i32Const(-2);
  c.i32Eq();
}

function pushNameIs(d: DynBuilder, c: Code, name: string): void {
  d.fnPayload(c, (x) => x.localGet(0));
  c.structGet(d.fnT(), FN_NAME);
  d.deps.lit(c, name);
  c.call(d.deps.strEq());
}

function pushNameIsOneOf(d: DynBuilder, c: Code, names: readonly string[]): void {
  names.forEach((name, i) => {
    pushNameIs(d, c, name);
    if (i > 0) c.i32Or();
  });
}

function answerIfKey(d: DynBuilder, c: Code, keys: readonly string[], answer: number): void {
  for (const key of keys) {
    c.localGet(1);
    d.deps.lit(c, key);
    c.call(d.deps.strEq());
    c.ifVoid();
    c.i32Const(answer);
    c.return_();
    c.end();
  }
}

/** `%w.dyn.builtinKey(fn, key) → i32`: one of the KEY_ answers. */
export function builtinKey(d: DynBuilder): number {
  return late(d, "builtinKey", "key", true, (c, boxes) => {
    if (boxes.size === 0) {
      c.i32Const(KEY_NOT);
      return;
    }
    pushSigIsBuiltin(d, c);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(KEY_NOT);
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(1);
    c.call(convFnKey(d));
    c.i32Const(KEY_NOT);
    c.i32Ne();
    c.ifVoid();
    c.localGet(0);
    c.localGet(1);
    c.call(convFnKey(d));
    c.return_();
    c.end();
    emitGoneIsAbsent(d, c);
    answerIfKey(d, c, ["prototype"], KEY_PROTOTYPE);
    for (const [name, groups] of OWN_KEYS) {
      if (!boxes.has(name)) continue;
      pushNameIs(d, c, name);
      c.ifVoid();
      for (const [answer, keys] of groups) answerIfKey(d, c, keys, answer);
      c.i32Const(KEY_ABSENT);
      c.return_();
      c.end();
    }
    c.i32Const(KEY_UNKNOWN);
  });
}

/** Pushes whether builtinKey(local 0, local 1) is one of `answers`. */
export function pushBuiltinKeyIs(d: DynBuilder, c: Code, ...answers: number[]): void {
  answers.forEach((a, i) => {
    c.localGet(0);
    c.localGet(1);
    c.call(builtinKey(d));
    c.i32Const(a);
    c.i32Eq();
    if (i > 0) c.i32Or();
  });
}

/** `%w.dyn.inheritsStatic(fn, key) → i32`: TypeError and its siblings
 * inherit what Error owns: its own statics and what the program added to
 * it, less what it deleted. */
export function inheritsStatic(d: DynBuilder): number {
  return late(d, "inheritsStatic", "key", true, (c, boxes) => {
    const subclasses = ERROR_SUBCLASSES.filter((name) => boxes.has(name));
    if (subclasses.length > 0) {
      pushSigIsBuiltin(d, c);
      c.ifVoid();
      pushNameIsOneOf(d, c, subclasses);
      c.ifVoid();
      const error = boxes.get("Error");
      if (error !== undefined) {
        c.call(error);
        c.localGet(1);
        c.call(d.hasOwn());
        c.return_();
      } else {
        // no box of Error exists, so nothing changed it
        for (const [, keys] of OWN_KEYS.get("Error")!) answerIfKey(d, c, keys, 1);
      }
      c.end();
      c.end();
    }
    c.i32Const(0);
  });
}

/** `%w.dyn.shownGuard(fn)`: before a listing of a function's enumerable own
 * properties (keys, entries, spread, assign, for-in): Error's
 * stackTraceLimit and DOMException's constants are enumerable, and their
 * values are not modeled, so the listing stops by name while they are
 * there, unless the program wrote stackTraceLimit before any other. */
export function shownGuard(d: DynBuilder): number {
  return late(d, "shownGuard", "fn", false, (c, boxes) => {
    const stop = (name: string): void =>
      d.deps.fence(c, (x) => d.deps.lit(x, `listing the enumerable properties of the ${name} constructor read from a dynamic value is not supported yet`));
    const listed = ["Error", "DOMException"].filter((name) => boxes.has(name));
    if (listed.length === 0) return;
    pushSigIsBuiltin(d, c);
    c.ifVoid();
    if (listed.includes("DOMException")) {
      pushNameIs(d, c, "DOMException");
      c.ifVoid();
      stop("DOMException");
      c.end();
    }
    if (listed.includes("Error")) {
      pushNameIs(d, c, "Error");
      c.localGet(0);
      d.deps.lit(c, "stackTraceLimit");
      c.call(builtinKey(d));
      c.i32Const(KEY_LIMIT);
      c.i32Eq();
      c.i32And();
      c.localGet(0);
      c.call(limitListedFirst(d));
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      stop("Error");
      c.end();
    }
    c.end();
  });
}

/** `%w.dyn.forInGuard(fn)`: for-in over TypeError or a sibling visits
 * Error's enumerable properties after its own, which stops by name while
 * Error has one. */
export function forInGuard(d: DynBuilder): number {
  return late(d, "forInGuard", "fn", false, (c, boxes) => {
    const subclasses = ERROR_SUBCLASSES.filter((name) => boxes.has(name));
    if (subclasses.length === 0) return;
    pushSigIsBuiltin(d, c);
    c.ifVoid();
    pushNameIsOneOf(d, c, subclasses);
    c.ifVoid();
    const error = boxes.get("Error");
    const stop = (): void =>
      d.deps.fence(c, (x) => d.deps.lit(x, "for-in over an error constructor read from a dynamic value is not supported yet"));
    if (error !== undefined) {
      c.call(error);
      d.deps.lit(c, "stackTraceLimit");
      c.call(builtinKey(d));
      c.i32Const(KEY_LIMIT);
      c.i32Eq();
      c.ifVoid();
      stop();
      c.end();
      d.arrLen(c, (x) => d.arrPayload(x, (y) => {
        y.call(error);
        y.i32Const(0);
        y.call(d.objWalk());
      }));
      c.ifVoid();
    }
    stop();
    if (error !== undefined) c.end();
    c.end();
    c.end();
  });
}

/** Is `stackTraceLimit` the first enumerable entry of the function's table
 * (where Node lists it)? */
function limitListedFirst(d: DynBuilder): number {
  return d.cached("limitListedFirst", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    const FP = 1;
    const T = 2;
    pushFnProps(d, c);
    c.localTee(FP);
    c.refIsNull();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    d.objPayload(c, (x) => {
      x.localGet(FP);
      x.structGet(d.fnPropsT(), 1);
    });
    c.localTee(T);
    c.structGet(d.objT(), OBJ_LEN);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.localGet(T);
    c.structGet(d.objT(), OBJ_ENTRIES);
    c.i32Const(0);
    c.arrayGet(d.entriesArrayType());
    c.structGet(d.entryT(), ENTRY_KEY);
    d.deps.lit(c, "stackTraceLimit");
    c.call(d.deps.strEq());
    d.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: d.fnPropsT() }, d.objRef()], c.bytes());
  });
}

function pushFnProps(d: DynBuilder, c: Code): void {
  d.fnPayload(c, (x) => x.localGet(0));
  c.structGet(d.fnT(), FN_CLOS);
  c.call(d.fnPropsFind());
}

/** Field of fnPropsT: the built-in own keys the program deleted (an object
 * with those keys, null before the first). Only the object model deletes. */
const FP_GONE = 4;

/** Returns KEY_ABSENT when the program deleted the key in local 1 from the
 * function in local 0. */
export function emitGoneIsAbsent(d: DynBuilder, c: Code): void {
  if (!d.objModelLive) return;
  c.localGet(0);
  c.localGet(1);
  c.call(isGone(d));
  c.ifVoid();
  c.i32Const(KEY_ABSENT);
  c.return_();
  c.end();
}

function isGone(d: DynBuilder): number {
  return d.cached("fnKeyGone", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const FP = 2;
    const G = 3;
    const answerNoIfNull = (): void => {
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
    };
    pushFnProps(d, c);
    c.localTee(FP);
    answerNoIfNull();
    c.localGet(FP);
    c.structGet(d.fnPropsT(), FP_GONE);
    c.localTee(G);
    answerNoIfNull();
    c.localGet(G);
    c.localGet(1);
    c.call(d.objGet());
    c.refIsNull();
    c.i32Eqz();
    d.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: d.fnPropsT() }, d.objRef()], c.bytes());
  });
}

/** `%w.dyn.markGone(fn, key)`: records the delete of a built-in own key. */
export function markGone(d: DynBuilder): number {
  return d.cached("fnMarkGone", [d.dynRef(), d.deps.strRef()], [], (idx) => {
    const c = new Code();
    const FP = 2;
    const G = 3;
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_CLOS);
    c.call(d.fnPropsEnsure());
    c.localTee(FP);
    c.structGet(d.fnPropsT(), FP_GONE);
    c.localTee(G);
    c.refIsNull();
    c.ifVoid();
    d.pushNewObj(c, false);
    c.localSet(G);
    c.localGet(FP);
    c.localGet(G);
    c.structSet(d.fnPropsT(), FP_GONE);
    c.end();
    c.localGet(G);
    c.localGet(1);
    c.globalGet(d.undefinedGlobal());
    c.call(d.objPut());
    d.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: d.fnPropsT() }, d.objRef()], c.bytes());
  });
}
