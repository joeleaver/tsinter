/* The tables of the missing-value check (backend/shared/missing/, GH #1199,
 * SEMANTICS.md S119), operation by operation:
 *
 *  - an operation whose rule throws or stops does so, with the table's
 *    text, over a missing operand;
 *  - one whose rule is "answers" doesn't trap over one;
 *  - the validator refuses a module where a needed check is absent;
 *  - the number of operands nobody has read may only fall.
 *
 * The modules are built from the tables and the library signatures. Both
 * lanes run the same wasm bytes, so this runs one; the programs of
 * wasm-missing-values.test.ts run both, against Node. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { addPresence } from "../src/backend/shared/missing/add-presence.js";
import { checkPresence } from "../src/backend/shared/missing/check.js";
import { REVIEWED, UNREVIEWED } from "../src/backend/shared/missing/lib-rules.js";
import { ARR_RULES, BYTES_RULES, MAP_RULES, REGEX_RULES, SET_RULES, STR_RULES } from "../src/backend/shared/missing/method-rules.js";
import { EXPR_RULES, STMT_RULES } from "../src/backend/shared/missing/node-rules.js";
import type { Rule } from "../src/backend/shared/missing/rule.js";
import { emitWasmModule } from "../src/backend/wasm/emitter.js";
import { LIB_FN_SIGS } from "../src/ir/validate/sigs.js";
import { BIGINT_T, BOOL, F64, NUMBER_STOP, STRING, VOID, type IrExpr, type IrLibFn, type IrModule, type IrType } from "../src/ir/nodes.js";
import { loc, runtimeErrorClasses } from "./fixtures/async-ir.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-missing-kinds-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** `string | undefined`: what `get`, `description` and `keyFor` answer. */
const MAYBE: IrType = { kind: "union", unionId: "maybe" };
const MAP: IrType = { kind: "map", key: STRING, value: STRING };
const SET: IrType = { kind: "set", elem: STRING };

function moduleOf(...exprs: IrExpr[]): IrModule {
  return {
    irVersion: 3,
    sourceFile: "kinds.ts",
    entry: "%main",
    classes: runtimeErrorClasses,
    unions: [{ id: "maybe", arms: [STRING, { kind: "undefinedT" }] }],
    functions: [{ name: "%main", params: [], returnType: VOID, locals: [], body: exprs.map((expr) => ({ kind: "exprStmt", expr, loc })), loc }],
  };
}

const missing = (type: IrType): IrExpr => ({ kind: "slotUndef", type, loc });

/** A value of `type` that is there; `text` for a string. */
function given(type: IrType, text: string): IrExpr {
  switch (type.kind) {
    case "f64":
      return { kind: "numLit", value: 1, type: F64, loc };
    case "bool":
      return { kind: "boolLit", value: true, type: BOOL, loc };
    case "string":
      return { kind: "strLit", value: text, type: STRING, loc };
    case "bigint":
      return { kind: "libCall", fn: "big.lit", args: [{ kind: "strLit", value: "5", type: STRING, loc }], type: BIGINT_T, loc };
    default:
      throw new Error(`no value for a ${type.kind}`);
  }
}

type Row = { name: string; rule: Rule; expr: IrExpr };

const MAP_ARGS: Record<string, number> = { get: 1, has: 1, delete: 1, set: 2, add: 1 };
const METHOD_TYPE: Record<string, IrType> = { get: MAYBE, has: BOOL, delete: BOOL, size: F64, set: VOID, add: VOID, clear: VOID, toArray: { kind: "array", elem: STRING } };

function methodRows(kind: "mapIntrinsic" | "setIntrinsic", type: IrType, rules: Record<string, Rule>): Row[] {
  return Object.entries(rules)
    .filter(([, rule]) => rule !== "made")
    .map(([method, rule]) => {
      const args = Array.from({ length: MAP_ARGS[method] ?? 0 }, () => given(STRING, "k"));
      return { name: `${type.kind}.${method}`, rule, expr: { kind, method, receiver: missing(type), args, type: METHOD_TYPE[method]!, loc } as IrExpr };
    });
}

/** The literal some functions take as their last argument. */
const LITERAL: Partial<Record<IrLibFn, string>> = { "big.cmp": "<", "big.cmpNum": "<", "big.numCmp": "<" };
/** Their bytes operand is unread, so no module can run them with it given. */
const NOT_RUN: IrLibFn[] = ["big.bufWrite", "big.dvSet"];

/** One row for each operand of a reviewed function that has a rule. */
function libRows(): Row[] {
  return (Object.entries(REVIEWED) as [IrLibFn, Rule | readonly Rule[]][]).flatMap(([fn, rules]) => {
    if (rules === "made" || NOT_RUN.includes(fn)) return [];
    const { argTypes, result } = LIB_FN_SIGS[fn] as { argTypes: readonly IrType[]; result: IrType };
    return argTypes.flatMap((t, at): Row[] => {
      if (t.kind !== "bigint" && t.kind !== "symbol") return [];
      const rule = Array.isArray(rules) ? (rules as readonly Rule[])[at]! : (rules as Rule);
      const args = argTypes.map((a, i) => (i === at ? missing(a) : given(a, LITERAL[fn] ?? "k")));
      return [{ name: `${fn} argument ${at}`, rule, expr: { kind: "libCall", fn, args, type: fn === "sym.desc" || fn === "sym.keyFor" ? MAYBE : result, loc } }];
    });
  });
}

const ROWS = [
  ...methodRows("mapIntrinsic", MAP, MAP_RULES),
  ...methodRows("setIntrinsic", SET, SET_RULES),
  ...libRows(),
];

/** What the program must say as it ends; null: it goes on. */
function ending(rule: Rule): string | null {
  if (rule === "answers") return null;
  if (rule === "mixed") return "TypeError: Cannot mix BigInt and other types, use explicit conversions";
  if (typeof rule !== "object") throw new Error(`a row with the rule ${rule}`);
  if ("read" in rule) return `TypeError: Cannot read properties of undefined (reading '${rule.read}')`;
  return "text" in rule ? `TypeError: ${rule.text}` : rule.stop;
}

/** V8 throws for these, by the emitted function's own test. */
const THROWS_ITSELF = /^big\.as(Int|Uint)N /;

async function run(name: string, mod: IrModule): Promise<string> {
  const file = join(scratch, `${name.replace(/\W+/g, "-")}.wasm`);
  writeFileSync(file, emitWasmModule(mod));
  const trapped = await runWasmToTrap(file).catch(() => null);
  return trapped === null ? `goes on${(await runWasm(file)).stderr}` : String(trapped.stderr);
}

describe("an operation over a missing operand does what its rule says", () => {
  for (const { name, rule, expr } of ROWS) {
    test(name, async () => {
      const said = await run(name, moduleOf(expr));
      const wanted = ending(rule);
      if (wanted !== null) expect(said).toContain(wanted);
      else if (THROWS_ITSELF.test(name)) expect(said).toContain("TypeError: Cannot convert undefined to a BigInt");
      else expect(said).toBe("goes on");
    });
  }

  test("both operands of a mixed operator missing", async () => {
    const add: IrExpr = { kind: "libCall", fn: "big.add", args: [missing(BIGINT_T), missing(BIGINT_T)], type: BIGINT_T, loc };
    expect(await run("both missing", moduleOf(add))).toContain(NUMBER_STOP);
  });
});

describe("the validator", () => {
  for (const { name, rule, expr } of ROWS) {
    if (rule === "answers") continue;
    test(`refuses ${name} without its check`, () => {
      const bare = moduleOf(expr);
      expect(() => checkPresence(bare)).toThrow(/may be missing and is not checked/);
      expect(() => checkPresence(addPresence(bare))).not.toThrow();
    });
  }

  test("refuses a mixed operator that tests only one of its operands", () => {
    const add: IrExpr = { kind: "libCall", fn: "big.add", args: [missing(BIGINT_T), missing(BIGINT_T)], checked: [0], type: BIGINT_T, loc };
    expect(() => checkPresence(moduleOf(add))).toThrow(/big\.add args\[1\]/);
  });

  test("a module that needs no check comes back itself", () => {
    const m = moduleOf({ kind: "mapIntrinsic", method: "size", receiver: { kind: "mapNew", type: MAP, loc } as IrExpr, args: [], type: F64, loc });
    expect(addPresence(m)).toBe(m);
  });
});

describe("whether a bigint or symbol may be missing, which its helpers then test for", () => {
  const two: IrExpr = { kind: "libCall", fn: "big.lit", args: [{ kind: "strLit", value: "2", type: STRING, loc }], type: BIGINT_T, loc };
  const same = (a: IrExpr, b: IrExpr): IrExpr => ({ kind: "libCall", fn: "big.eq", args: [a, b], type: BOOL, loc });
  const list = (elems: IrExpr[], holes?: true): IrExpr => ({ kind: "arrayLit", elems, ...(holes ? { holes } : {}), type: { kind: "array", elem: BIGINT_T }, loc });
  const mayMiss = (e: IrExpr): IrModule["mayMiss"] => addPresence(moduleOf(e)).mayMiss;

  test("not where every one is present", () => {
    expect(mayMiss(same(two, two))).toBeUndefined();
    expect(mayMiss(list([two]))).toBeUndefined();
  });

  test("not where the parameter that holds one is only given present ones", () => {
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: BIGINT_T, loc };
    const isTwo = { name: "isTwo", params: [{ localId: "x.0", name: "x", type: BIGINT_T }], returnType: BOOL, locals: [{ id: "x.0", name: "x", type: BIGINT_T, mutable: false }], body: [{ kind: "return", value: same(x, two), loc }], loc } as IrModule["functions"][number];
    const calling = (arg: IrExpr, ...more: IrExpr[]): IrModule["mayMiss"] => {
      const m = moduleOf({ kind: "call", callee: "isTwo", args: [arg], type: BOOL, loc }, ...more);
      return addPresence({ ...m, functions: [...m.functions, isTwo] }).mayMiss;
    };
    expect(calling(two)).toBeUndefined();
    expect(calling(missing(BIGINT_T))).toEqual({ bigint: true });
    // As a value it may be called with nothing.
    expect(calling(two, { kind: "closure", fnName: "isTwo", captures: [], type: { kind: "func", params: [BIGINT_T], ret: BOOL }, loc })).toEqual({ bigint: true });
  });

  test("a closure's capture is judged as the parameter it captures", () => {
    const fnT = { kind: "func", params: [], ret: BOOL } as const;
    const make = (name: string, x: IrExpr["type"], body: IrExpr, captures: string[]): IrModule["functions"][number] =>
      ({ name, params: captures.length === 0 ? [{ localId: "x.0", name: "x", type: x }] : [], ...(captures.length === 0 ? {} : { captures: [{ localId: "x.0", name: "x", type: x }] }), returnType: body.type, locals: [{ id: "x.0", name: "x", type: x, mutable: false, boxed: true }], body: [{ kind: "return", value: body, loc }], loc }) as IrModule["functions"][number];
    const inner = make("inner", BIGINT_T, same({ kind: "varRef", localId: "x.0", type: BIGINT_T, loc }, two), ["x.0"]);
    const outer = (name: string): IrModule["functions"][number] => make(name, BIGINT_T, { kind: "closure", fnName: "inner", captures: ["x.0"], type: fnT, loc } as IrExpr, []);
    const call = (callee: string, arg: IrExpr): IrExpr => ({ kind: "call", callee, args: [arg], type: fnT, loc });
    const made = (...exprs: [IrExpr, ...IrExpr[]]): IrModule["mayMiss"] => {
      const m = moduleOf(...exprs);
      return addPresence({ ...m, functions: [...m.functions, inner, outer("outer"), outer("other")] }).mayMiss;
    };
    expect(made(call("outer", two), call("other", two))).toBeUndefined();
    expect(made(call("outer", missing(BIGINT_T)))).toEqual({ bigint: true });
    // One of the places that make the closure may be reached another way.
    expect(made(call("outer", two), { kind: "closure", fnName: "other", captures: [], type: { kind: "func", params: [BIGINT_T], ret: fnT }, loc })).toEqual({ bigint: true });
  });

  test("where an expression may be missing, or an array may have a hole", () => {
    expect(mayMiss(same(two, missing(BIGINT_T)))).toEqual({ bigint: true });
    expect(mayMiss(list([two], true))).toEqual({ bigint: true });
    expect(mayMiss(missing({ kind: "array", elem: { kind: "symbol" } }))).toEqual({ symbol: true });
  });
});

test("the operands nobody has read: this number may only fall", () => {
  const count = (rules: object): number => Object.values(rules).filter((r) => r === "unreviewed").length;
  const slots = [...Object.values(EXPR_RULES), ...Object.values(STMT_RULES)].reduce((n, rules) => n + count(rules), 0);
  const methods = [MAP_RULES, SET_RULES, ARR_RULES, STR_RULES, REGEX_RULES, BYTES_RULES].reduce((n, rules) => n + count(rules), 0);
  const lib = UNREVIEWED.length + Object.values(REVIEWED).filter((r) => Array.isArray(r) && r.includes("unreviewed")).length;
  expect({ slots, methods, lib }).toEqual({ slots: 66, methods: 82, lib: 678 });
});
