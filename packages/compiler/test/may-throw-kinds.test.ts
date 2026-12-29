/* What the callers of a function learn in a module built without the shared
 * checks (SEMANTICS.md S175). A check there raises whatever a stream's hook
 * left pending and ends a function that runs on in Node. So the analysis may
 * count only the kinds that it counted before the shared checks existed. A new
 * kind that throws needs nothing: it isn't counted there unless it is put on
 * the list, and this test holds the list. */
import { expect, test } from "vitest";
import { computeMayThrow, KNOWN_UNCHECKED } from "../src/backend/shared/may-throw.js";
import { ARR_RULES, BYTES_RULES, MAP_RULES, REGEX_RULES, SET_RULES } from "../src/backend/shared/missing/method-rules.js";
import { EXPR_RULES, STMT_RULES } from "../src/backend/shared/missing/node-rules.js";
import { libFnThrows, RUNTIME_THROWS } from "../src/backend/shared/runtime-throws.js";
import type { IrLibFn, IrModule } from "../src/ir/nodes.js";

const LIST = [
  "%dyn.method", "arrIntrinsic", "arrayGet", "awaitExpr", "awaitUnionExpr", "bytesIntrinsic", "bytesNew", "call", "caughtCheck",
  "dynCall", "dynCheck", "dynDestrCheck", "dynInvoke", "dynIterN", "dynKeyGet", "fieldGet", "fieldIncDec", "genResume", "intrinsic",
  "jsBridgePromise", "jsExit", "jsMarshal", "jsOp", "jsUnview", "jsView", "jsonStringify", "libCall", "recordGet", "recordKeySet",
  "regexIntrinsic", "rethrow", "throw", "toString", "unionDisc", "unionKeyGet", "varRef", "virtualCall", "yieldExpr",
];
const KINDS = [...Object.keys(EXPR_RULES), ...Object.keys(STMT_RULES)];
const METHODS: Record<string, string[]> = {
  arrIntrinsic: Object.keys(ARR_RULES), bytesIntrinsic: Object.keys(BYTES_RULES), mapIntrinsic: Object.keys(MAP_RULES),
  regexIntrinsic: Object.keys(REGEX_RULES), setIntrinsic: Object.keys(SET_RULES),
};

/** Do the callers of a function that holds `node` alone learn that it throws? */
const known = (node: object, checked: boolean): boolean => {
  const fn = { name: "f", params: [], locals: [{ id: "l", tdz: true }], body: [node], returnType: { kind: "void" } };
  return computeMayThrow({ functions: [fn], classes: [], records: [], unions: [], undefSlots: true } as unknown as IrModule, { copied: false, checked }).fns.has("f");
};
/** Nodes of the kind with everything that makes one throw. */
const nodes = (kind: string): object[] => {
  const dyn = { kind: "slotUndef", type: { kind: "dyn" } };
  const weak = (t: object): object => ({ kind: "varRef", localId: "x", type: { weak: true, key: { kind: "dyn" }, elem: { kind: "dyn" }, ...t } });
  const node = {
    kind, checked: [0], why: { text: "missing" }, value: dyn, operand: dyn, obj: dyn, arr: dyn, args: [dyn, dyn], source: { type: { kind: "f64" } },
    callee: { type: dyn.type }, localId: "l", fieldDyn: true, name: "module.await", receiver: weak({ kind: kind === "mapIntrinsic" ? "map" : "set" }), type: { kind: "dyn" },
  };
  return (METHODS[kind] ?? ["m"]).map((method) => ({ ...node, method, fn: "big.add" }));
};

test("the list", () => {
  expect([...KNOWN_UNCHECKED].sort()).toEqual(LIST);
});

test("no other kind is counted without the shared checks", () => {
  expect(KINDS.length).toBeGreaterThan(110);
  expect(KINDS.filter((kind) => !LIST.includes(kind) && nodes(kind).some((n) => known(n, false)))).toEqual([]);
});

test("with them, a missing value and a weak collection's key are", () => {
  expect(KINDS.filter((kind) => !LIST.includes(kind) && nodes(kind).some((n) => known(n, true)))).toEqual(["mapIntrinsic", "setIntrinsic", "present"].sort((a, b) => KINDS.indexOf(a) - KINDS.indexOf(b)));
  expect(known({ kind: "present", why: { stop: "s" } }, true)).toBe(false);
});

test("a runtime call that tests its operands asks as well", () => {
  for (const fn of Object.keys(RUNTIME_THROWS) as IrLibFn[]) {
    expect(known({ kind: "libCall", fn, args: [], checked: [0] }, false), fn).toBe(libFnThrows(fn, { copied: false, checked: false }));
    expect(known({ kind: "libCall", fn, args: [], checked: [0] }, true), fn).toBe(true);
  }
});

/* Where a missing value's error may be raised (MayThrow.escapes). */
test("what a catch lets out of a function that the runtime calls", () => {
  const f = { name: "f", params: [], locals: [], body: [] as object[] };
  const g = { name: "g", params: [], locals: [], body: [{ kind: "throw" }] };
  const main = (body: object[]): object => ({ name: "%main", params: [], locals: [], body });
  const escapes = (body: object[], ...uses: object[]): boolean =>
    computeMayThrow({ functions: [f, g, main(uses)], classes: [], records: [], unions: [] } as unknown as IrModule, { copied: false, checked: false }).escapes(f as never, body);
  const closure = { kind: "closure", fnName: "f" };
  const direct = { kind: "call", callee: "f", args: [] };
  const throws = [{ kind: "throw" }], quiet = [{ kind: "strLit", value: "a" }];
  expect(escapes(throws, direct)).toBe(false);
  expect(escapes(throws, closure)).toBe(true);
  expect(escapes(quiet, closure)).toBe(false);
  // A text that reads like the function's name is no use of the function.
  expect(escapes(throws, direct, { kind: "strLit", value: "f" })).toBe(false);
  expect(escapes([{ kind: "call", callee: "g", args: [] }], closure)).toBe(true);
  // f is called by a closure, and so by the runtime
  g.body = [direct];
  expect(escapes(throws, { kind: "closure", fnName: "g" })).toBe(true);
});
