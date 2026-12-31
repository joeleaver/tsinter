/* What the callers of a function learn about each kind of node (GH #1199,
 * SEMANTICS.md S175). A kind that throws and isn't counted lets its function's
 * callers run on. One counted in a module without the shared checks, where a
 * check raises whatever a stream's hook left pending, ends functions that run
 * on in Node. So every kind stands in one of the lists here, and a new one
 * fails the first test until someone has decided which. */
import { expect, test } from "vitest";
import { checkNoPresence } from "../src/backend/shared/missing/check.js";
import { computeMayThrow } from "../src/backend/shared/may-throw.js";
import { ARR_RULES, BYTES_RULES, MAP_RULES, REGEX_RULES, SET_RULES } from "../src/backend/shared/missing/method-rules.js";
import { EXPR_RULES, STMT_RULES } from "../src/backend/shared/missing/node-rules.js";
import { libFnThrows, RUNTIME_THROWS } from "../src/backend/shared/runtime-throws.js";
import type { IrLibFn, IrModule } from "../src/ir/nodes.js";

/** Counted in every module: all that were before the shared checks existed. */
const ALWAYS = [
  "arrIntrinsic", "arrayGet", "awaitExpr", "awaitUnionExpr", "bytesIntrinsic", "bytesNew", "call", "caughtCheck", "dynCall", "dynCheck",
  "dynDestrCheck", "dynInvoke", "dynIterN", "dynKeyGet", "fieldGet", "fieldIncDec", "genResume", "intrinsic", "jsBridgePromise", "jsExit",
  "jsMarshal", "jsOp", "jsUnview", "jsView", "jsonStringify", "libCall", "recordGet", "recordKeySet", "regexIntrinsic", "rethrow", "throw",
  "toString", "unionDisc", "unionKeyGet", "varRef", "virtualCall", "yieldExpr",
];
/** Counted with the shared checks: a weak collection's refused key, and the
 * tests for a missing value, which a module without them doesn't have. */
const WITH_CHECKS = ["present", "mapIntrinsic", "setIntrinsic", "bytesSet", "newValue", "instanceOfValue", "recordKeyGet"];
/** Throws nothing itself. */
const NEVER = [
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "isUndef", "arrHasUndef", "bin", "unary", "incDec", "assignExpr", "toBool",
  "logical", "strConcat", "strEq", "strCmp", "ternary", "nullish", "orDefault", "optChain", "chainRecv", "strIntrinsic", "regexLit",
  "templateStrings", "tplStringsDyn", "arrayLit", "arrayNewLen", "mapNew", "setNew", "hostCall", "closure", "closureCapture", "callValue", "selfRef",
  "newPromise", "asyncDelegate", "promiseWithResolvers", "tupleOpen", "tupleLength", "lengthHeld", "tupleCheck", "new", "classRef",
  "upcast", "promiseVoidWiden", "arityWiden", "downcast", "instanceOf", "typedIntegrity", "typedLevel",
  "recordProto", "copyOrigin", "voidResolve", "typedDefined", "arrExtras", "recordLit", "recordOvfKeys", "recordOrder",
  "dynFrom", "dynFromJsval", "dynArrLit", "dynObjLit", "dynTest", "dynHasKey", "dynScalarEq", "seqExpr", "jsViewOfClass", "jsHoldsPromise",
  "jsFits", "unionWrap", "caughtTest", "caughtNarrow", "caughtToDyn", "unionNarrow", "unionIsTag", "unionEq", "varDecl", "assign",
  "exprStmt", "if", "while", "doWhile", "for", "switch", "arraySet", "forOf", "return", "fieldSet", "recordSet",
  "recordKeyDelete", "recordOrderSet", "break", "continue", "block", "runtimeFence", "tryCatch",
];
const KINDS = [...Object.keys(EXPR_RULES), ...Object.keys(STMT_RULES)];
const METHODS: Record<string, string[]> = {
  arrIntrinsic: Object.keys(ARR_RULES), bytesIntrinsic: Object.keys(BYTES_RULES), mapIntrinsic: Object.keys(MAP_RULES),
  regexIntrinsic: Object.keys(REGEX_RULES), setIntrinsic: Object.keys(SET_RULES),
};

/** Do the callers of a function that holds `node` alone learn that it throws?
 * Beside it stand a function that does and a record without a signature. */
const known = (node: object, checked: boolean): boolean => {
  const fn = { name: "f", params: [], locals: [{ id: "l", tdz: true }], body: [node], returnType: { kind: "void" } };
  const thrower = { name: "thrower", params: [], locals: [], body: [{ kind: "rethrow" }], returnType: { kind: "void" } };
  return computeMayThrow({ functions: [fn, thrower], classes: [], records: [{ id: "s", fields: [] }], unions: [], undefSlots: true } as unknown as IrModule, { copied: false, checked }).fns.has("f");
};
/** Nodes of the kind with everything that makes one throw. */
const nodes = (kind: string, tests: boolean): object[] => {
  const dyn = { kind: "slotUndef", type: { kind: "dyn" } };
  const weak = (t: object): object => ({ kind: "varRef", localId: "x", type: { weak: true, key: { kind: "dyn" }, elem: { kind: "dyn" }, ...t } });
  const node = {
    kind, ...(tests ? { checked: [0] } : {}), why: { text: "missing" }, value: dyn, operand: dyn, obj: dyn, arr: dyn, args: [dyn, dyn], source: { type: { kind: "f64" } },
    callee: kind === "call" ? "thrower" : { type: dyn.type }, shapeId: "s", localId: "l", fieldDyn: true, name: "module.await", receiver: weak({ kind: kind === "mapIntrinsic" ? "map" : "set" }), type: { kind: "dyn" },
  };
  return (Object.hasOwn(METHODS, kind) ? METHODS[kind]! : ["m"]).map((method) => ({ ...node, method, fn: "fs.unlinkSync" }));
};

test("each kind stands in one list", () => {
  expect([...ALWAYS, ...WITH_CHECKS, ...NEVER].sort()).toEqual([...KINDS].sort());
});

test("the analysis counts what the lists say", () => {
  const counted = (checked: boolean, tests: boolean): string[] => KINDS.filter((kind) => nodes(kind, tests).some((n) => known(n, checked))).sort();
  expect(counted(true, true)).toEqual([...ALWAYS, ...WITH_CHECKS].sort());
  expect(counted(false, false).filter((kind) => kind !== "present")).toEqual([...ALWAYS].sort());
});

test("a weak collection's key counts only with the shared checks, a tested operand always", () => {
  for (const kind of ["mapIntrinsic", "setIntrinsic"]) {
    expect(nodes(kind, false).some((n) => known(n, false)), kind).toBe(false);
    expect(nodes(kind, false).some((n) => known(n, true)), kind).toBe(true);
    expect(nodes(kind, true).every((n) => known(n, true)), kind).toBe(true);
  }
  for (const fn of Object.keys(RUNTIME_THROWS) as IrLibFn[]) {
    expect(known({ kind: "libCall", fn, args: [] }, true), fn).toBe(libFnThrows(fn, { copied: false, checked: true }));
    expect(known({ kind: "libCall", fn, args: [], checked: [0] }, true), fn).toBe(true);
  }
});

test("a missing value's error counts, a stop by name doesn't", () => {
  expect(known({ kind: "present", why: { read: "size" } }, true)).toBe(true);
  expect(known({ kind: "present", why: { stop: "s" } }, true)).toBe(false);
});

test("a module lowered without the tests may hold none", () => {
  const mod = (body: object[]): IrModule => ({ functions: [{ name: "f", body }] }) as unknown as IrModule;
  expect(() => checkNoPresence(mod([{ kind: "exprStmt", expr: { kind: "varRef", localId: "present" } }]))).not.toThrow();
  expect(() => checkNoPresence(mod([{ kind: "exprStmt", expr: { kind: "present", value: {}, why: { stop: "s" } } }]))).toThrow(/f tests for a missing value/);
});
