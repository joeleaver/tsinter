/* Name tables of the surfaces the Assembler emits: open flags, Object's
 * statics, the Math functions, the promise reaction and timer callees,
 * the runtime's plain error tags, the flat string kinds, and dynTest's
 * kind sets. */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK } from "../../dynb/layout.js";
import { IEEE754_MEMBERS } from "../../ieee754.js";

/** Node's open flag strings (stringToFlags, lib/internal/fs/utils.js) as
 * the host contract's small enum (abi.ts op 21): never raw O_* bits, which
 * differ per OS. The hosts map each code back (wn_host.c open_flags, the
 * harness's OPEN_FLAGS_BY_CODE). */
export const OPEN_FLAG_CODES: Record<string, number> = {
  r: 0, "r+": 1, w: 2, wx: 3, "w+": 4, "wx+": 5, a: 6, ax: 7, "a+": 8, "ax+": 9,
  rs: 10, sr: 10, "rs+": 11, "sr+": 11, xw: 3, "xw+": 5, xa: 7, as: 12, sa: 12, "xa+": 9, "as+": 13, "sa+": 13,
};

/** Object's own statics (Node 22+), each a hidden stopping getter on the
 * Object constructor held as a dynamic value. */
export const OBJECT_STATICS = [
  "assign", "create", "defineProperties", "defineProperty", "entries", "freeze", "fromEntries",
  "getOwnPropertyDescriptor", "getOwnPropertyDescriptors", "getOwnPropertyNames", "getOwnPropertySymbols",
  "getPrototypeOf", "groupBy", "hasOwn", "is", "isExtensible", "isFrozen", "isSealed", "keys",
  "preventExtensions", "seal", "setPrototypeOf", "values",
];

/** The Math libCalls emitMath computes (SEMANTICS.md S100): the frontend
 * lowers every Math member statically (surfaces.ts STATIC_MATH_FNS), with
 * its arguments already ToNumber'd; floor/ceil/trunc/abs/round/min/max/
 * random have their own arms. */
export const MATH_LIB_FNS: ReadonlySet<string> = new Set([
  ...[...IEEE754_MEMBERS].map((n) => `math.${n}`),
  "math.pow", "math.hypot", "math.sqrt", "math.sign", "math.fround", "math.f16round", "math.clz32", "math.imul",
]);

/** The three `dynInvoke` names whose real receiver may be a PROMISE box:
 * such a receiver takes the reaction trio (%w.dynthen.*, INC-27 U4),
 * every other receiver the generic dispatch. */
export const PROMISE_REACTION_METHODS = new Set(["then", "catch", "finally"]);

/** The timer-queue libCalls whose first argument is the scheduled
 * callback closure — wrapped in an AsyncLocalStorage module (Unit B). */
export const TIMER_SCHEDULE_FNS: ReadonlySet<string> = new Set([
  "timers.setTimeout",
  "timers.setTimeoutHandle",
  "timers.setInterval",
  "timers.setImmediate",
  "process.nextTick",
]);

/** GH #141: the names the runtime builds a plain `%Error` under, each
 * stamped with its own class tag of %Error's vt (errVtGlobal), so
 * `constructor` answers the class it was BUILT as, whatever its `name`
 * later says. */
export const RUNTIME_PLAIN_ERROR_TAGS = ["URIError", "ReferenceError", "EvalError", "AggregateError", "AssertionError"];

/** GH #141: the class tag of a plain Error REBUILT from a name and message
 * alone — a host's (S098 (c)), the embedded engine's, or a marker-carrying
 * object's (S025) — under a name the tier cannot attribute to a class:
 * `constructor` and inspect's class name stop by name there. */
export const FOREIGN_ERROR_TAG = "%foreign";

/** Expression kinds whose string result is a freshly built or interned
 * flat `$chars` (never read back from value storage): walkExpr skips the
 * flatten after them. (strConcat is not one: in value position it may
 * build a concatenation node — strings unit S2 — and walkExpr gives it
 * its own flat path.) */
export const FLAT_STRING_EXPRS: ReadonlySet<string> = new Set(["strLit", "strIntrinsic", "toString"]);

type DynTestKind = Extract<IrExpr, { kind: "dynTest" }>["test"];

/** dynTest's kind sets, one for one with the C emitter's lowering
 * (emit-exprs.ts). `typeof x === "object"` admits NULL — JS's oldest
 * wart — alongside every object-shaped kind. The two tests that are not
 * kind compares (`truthy` runs the ToBoolean ladder, `error` reads the
 * dyn tree's "%error" encoding) are excluded by the type. */
export const DYN_TEST_KINDS: Record<Exclude<DynTestKind, "truthy" | "error" | "regex">, readonly number[]> = {
  string: [DK.STR],
  number: [DK.NUM],
  boolean: [DK.BOOL],
  undefined: [DK.UNDEF],
  null: [DK.NULL],
  nullish: [DK.UNDEF, DK.NULL],
  bytes: [DK.BYTES],
  view: [DK.BYTES],
  array: [DK.ARR],
  function: [DK.FUNC],
  object: [DK.OBJ, DK.ARR, DK.BYTES, DK.HANDLE, DK.PROMISE, DK.NULL],
};
