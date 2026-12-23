/* What a program may do with a void call's value and keep it (SEMANTICS.md
 * S083): the closed list of operations, each with the kinds of value it
 * answers for as Node does and never stops at.
 *
 * kept-uses.ts finds the operations a kept value may reach. One that is not
 * here, or not for a kind the value may have, sends the whole program to the
 * lowering with void mode off, where develop's answer is. So an operation
 * the compiler learns later does so until somebody lists it, and a missing
 * entry costs a right answer, never a wrong one.
 *
 * An operation is named `<IR kind>[:<its op, fn, name, method or test>].<operand>`,
 * and where the name alone does not say enough (kept-uses.ts opOf):
 *
 *   - a member read by a key on a builtin prototype or a program class's
 *     member has the key too, `jsOp:getProp(toString)`, and one by a key
 *     only the run knows is `jsOp:getIdx(?)`;
 *   - a method call has the method, `jsOp:callMethod(push)`;
 *   - a member write whose value every record of the program takes there is
 *     `jsOp:setProp(fits)`;
 *   - a check under a test of the same variable is `dynCheck:string(tested)`.
 *
 * The kinds are what the runs of the void result matrices showed; a pair no
 * run has shown is left out. */
import type { KeptKind } from "./kept-kinds.js";

/** Operands that only hand the value on. No kind matters: nothing looks at
 * the value. */
export const MOVES: ReadonlySet<string> = new Set([
  "varDecl.init",
  "assign.value",
  "assignExpr.value",
  "exprStmt.expr",
  "return.value",
  "call.args",
  "seqExpr.result",
  "ternary.then",
  "ternary.else_",
  "optChain.receiver",
  "optChain.body",
  "dynFromJsval.value",
  "jsMarshal.value",
  "dynFrom.value",
  "fieldGet.obj",
  "fieldSet.obj",
]);

/** The same, but whoever holds the place it goes to may read it later:
 * every dynamic value of the program may be a kept one from then on. */
export const STORES: ReadonlySet<string> = new Set([
  "throw.value",
  "jsOp:arrLit.args",
  "jsOp:setProp.args1",
  "jsOp:setProp(fits).args1",
  "jsOp:setIdx.args2",
  "jsOp:callMethod(push).args1",
  "libCall:dyn.packPush.args1",
]);

/** Operations whose dynamic result is a new number, bigint, string or
 * boolean: it neither is nor holds an operand. */
export const FRESH: ReadonlySet<string> = new Set(["add", "sub", "mul", "div", "mod", "pow", "neg", "plus"].map((op) => `jsOp:${op}`));

export interface Listed {
  kinds: ReadonlySet<KeptKind>;
  /** Not where the program's text has this. */
  unless?: RegExp;
}

const of = (...kinds: KeptKind[]): ReadonlySet<KeptKind> => new Set(kinds);
const and = (some: ReadonlySet<KeptKind>, ...more: KeptKind[]): ReadonlySet<KeptKind> => new Set([...some, ...more]);

const SCALARS = of("null", "number", "string", "boolean", "bigint", "symbol");
const OBJECTS = of("array", "record", "instance", "error", "regexp", "bytes", "promise", "map", "set", "generator");
/** Whatever it is, it is there, and no `undefined`, string, number or
 * boolean where its kind is not that. */
const ANY = and(SCALARS, ...OBJECTS, "function", "class", "opaque", "opaqueFunction", "absentMember");
/** Kinds whose typeof is known: a class answers "object" (S083). */
const TYPED = and(SCALARS, ...OBJECTS, "function", "opaque", "absentMember");
/** Kinds whose own members are read as Node reads them. */
const MEMBERS = and(SCALARS, "array", "record", "instance", "error", "function", "regexp", "absentMember");

/** Text that gives an object another answer than its kind has. */
const OWN_ANSWERS = /\b(?:get|set)\s+[\w$[#"']|\b(?:defineProperty|defineProperties|setPrototypeOf|create|Proxy|freeze|seal|preventExtensions|__proto__|toJSON|toString|valueOf|toPrimitive|inspect)\b/;

const looks = (kinds: ReadonlySet<KeptKind>, ops: string[], unless?: RegExp): [string, Listed][] =>
  ops.map((op) => [op, unless === undefined ? { kinds } : { kinds, unless }]);

export const LOOKS: ReadonlyMap<string, Listed> = new Map([
  ...looks(ANY, ["isUndef.operand", "jsOp:truthy.args0", "dynTest:truthy.value", "dynTest:undefined.value", "dynTest:null.value", "dynTest:nullish.value"]),
  ...looks(ANY, ["dynTest:string.value", "dynTest:number.value", "dynTest:boolean.value"]),
  ...looks(ANY, ["dynCheck:string(tested).value", "dynCheck:f64(tested).value", "dynCheck:bool(tested).value"]),
  ...looks(TYPED, ["jsOp:typeof.args0", "dynTest:function.value"]),
  ...looks(and(SCALARS, "array", "record", "instance", "error", "function", "regexp", "map", "generator", "absentMember"), ["dynTest:array.value"]),
  // (An opaque value is its own original: void-retry.ts comparesOpaque.)
  ...looks(and(MEMBERS, "opaque"), ["dynScalarEq.left", "dynScalarEq.right", "jsOp:eq.args", "jsOp:neq.args"]),
  ...looks(MEMBERS, ["jsOp:getProp.args0", "jsOp:getProp(length).args0", "jsOp:getProp(name).args0", "jsOp:getIdx.args0"], OWN_ANSWERS),
  ...looks(of("null", "number", "string", "boolean", "array", "record"), ["jsonStringify.value"], OWN_ANSWERS),
  ...looks(of("number", "record"), ["jsOp:setProp(fits).args0"], OWN_ANSWERS),
  ...looks(of("null", "number", "string", "boolean", "array", "record", "function"), ["libCall:dyn.objKeys.args0", "libCall:dyn.objEntries.args0"], OWN_ANSWERS),
  // (A member that is not there prints as an undefined one.)
  // (An instance and a promise stop, an error prints no stack: S027.)
  ...looks(and(SCALARS, "array", "record", "function"), ["libCall:insp.dynS.args0"], OWN_ANSWERS),
  // (The text of a function, a class or an object with a live view stops.)
  ...looks(SCALARS, ["toString.operand", "jsOp:toStr.args0", "libCall:dyn.toString.args0"], OWN_ANSWERS),
  // (A bigint beside a number and a symbol throw, as in Node.)
  ...looks(SCALARS, ["jsOp:add.args", "jsOp:mul.args", "jsOp:neg.args0", "jsOp:lt.args", "libCall:dyn.numberCall.args0"], OWN_ANSWERS),
]);
