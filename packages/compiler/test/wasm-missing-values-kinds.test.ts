/* The tables of the missing-value check (backend/shared/missing/, GH #1199,
 * SEMANTICS.md S119), operation by operation:
 *
 *  - an operation whose rule throws or stops does so, with the table's
 *    text, over a missing operand;
 *  - one whose rule is "answers" doesn't trap over one, nor one that is
 *    given a pattern in its place;
 *  - the validator refuses a module where a needed check is absent;
 *  - the number of operands nobody has read may only fall.
 *
 * The modules are built from the tables and the library signatures. Both
 * lanes run the same wasm bytes, so this runs one; the programs of
 * wasm-missing-values.test.ts run both, against Node. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { addPresence } from "../src/backend/shared/missing/add-presence.js";
import { checkPresence } from "../src/backend/shared/missing/check.js";
import { REVIEWED, UNREVIEWED } from "../src/backend/shared/missing/lib-rules.js";
import { ARR_RULES, BYTES_RULES, keyRule, MAP_RULES, patternRule, REGEX_RULES, SET_RULES, STR_RULES } from "../src/backend/shared/missing/method-rules.js";
import { EXPR_RULES, STMT_RULES } from "../src/backend/shared/missing/node-rules.js";
import type { Rule } from "../src/backend/shared/missing/rule.js";
import { emitWasmModule } from "../src/backend/wasm/emitter.js";
import { LIB_FN_SIGS, REGEX_INTRINSIC_SIGS } from "../src/ir/validate/sigs.js";
import { BIGINT_T, BOOL, F64, NUMBER_STOP, STRING, SYMBOL_T, VOID, type IrBytesIntrinsicMethod, type IrExpr, type IrLibFn, type IrModule, type IrRegexIntrinsicMethod, type IrType } from "../src/ir/nodes.js";
import { goesOn } from "../src/ir/nodes/expr/present.js";
import { loc, runtimeErrorClasses } from "./fixtures/async-ir.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

/** While `off`, the emitter gets its module back without the checks. */
const pass = vi.hoisted(() => ({ off: false }));
vi.mock("../src/backend/shared/missing/add-presence.js", async (original) => {
  const real = await original<typeof import("../src/backend/shared/missing/add-presence.js")>();
  return { addPresence: (mod: IrModule) => (pass.off ? mod : real.addPresence(mod)) };
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-missing-kinds-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** `string | undefined`: what `get`, `description` and `keyFor` answer. */
const MAYBE: IrType = { kind: "union", unionId: "maybe" };
const MAYBE_NUMBER: IrType = { kind: "union", unionId: "maybeNumber" };
/** What `match` and `exec` answer. */
const MATCHED: IrType = { kind: "union", unionId: "matched" };
/** What `sp.get` answers. */
const FOUND: IrType = { kind: "union", unionId: "found" };
const ERROR: IrType = { kind: "object", className: "%Error" };
const DOM_ERROR: IrType = { kind: "object", className: "%DOMException" };
const MAP: IrType = { kind: "map", key: STRING, value: STRING };
const SET: IrType = { kind: "set", elem: STRING };

function moduleOf(...exprs: IrExpr[]): IrModule {
  return {
    irVersion: 3,
    sourceFile: "kinds.ts",
    entry: "%main",
    classes: runtimeErrorClasses,
    unions: [
      { id: "maybe", arms: [STRING, { kind: "undefinedT" }] },
      { id: "maybeNumber", arms: [F64, { kind: "undefinedT" }] },
      { id: "found", arms: [STRING, { kind: "nullT" }] },
      { id: "matched", arms: [{ kind: "array", elem: STRING }, { kind: "nullT" }] },
    ],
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
    case "array":
      return { kind: "arrayLit", elems: [], type, loc };
    case "bytes":
      return { kind: "bytesNew", source: null, bytesKind: "Uint8Array", type, loc } as IrExpr;
    case "searchParams":
      return { kind: "libCall", fn: "sp.new", args: [], type, loc };
    case "dyn":
      return { kind: "dynFrom", value: given(F64, text), type, loc } as IrExpr;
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

/** A read of an Error's own state. */
function errorRow(fn: IrLibFn, rule: Rule): Row {
  const type = fn === "error.errno" ? MAYBE_NUMBER : fn.startsWith("error.dom") ? LIB_FN_SIGS[fn].result : MAYBE;
  return { name: fn, rule, expr: { kind: "libCall", fn, args: [missing(fn.startsWith("error.dom") ? DOM_ERROR : ERROR)], type, loc } };
}

/** An Error's fields. */
const fieldRows = (): Row[] =>
  ["message", "name"].map((field) => ({ name: `error field ${field}`, rule: { read: field }, expr: { kind: "fieldGet", obj: missing(ERROR), className: "%Error", field, type: STRING, loc } as IrExpr }));

/** A missing RegExp, as the receiver or as a string method's pattern. */
function regexRows(): Row[] {
  return (Object.keys(REGEX_RULES) as IrRegexIntrinsicMethod[]).flatMap((method): Row[] => {
    const { receiver, argTypes, result } = REGEX_INTRINSIC_SIGS[method];
    const own = receiver.kind === "regex";
    const rule = own ? REGEX_RULES[method] : patternRule(method, 0);
    if (rule === "unreviewed") return [];
    const type = result === VOID && method !== "setLastIndex" ? MATCHED : result;
    const args = argTypes.map((t) => (t.kind === "regex" ? missing(t) : given(t, "k")));
    return [{ name: `regex ${method}`, rule, expr: { kind: "regexIntrinsic", method, receiver: own ? missing(receiver) : given(receiver, "k"), args, type, loc } as IrExpr }];
  });
}

/** What a function that answers a union is given for its result. */
const ANSWER: Partial<Record<IrLibFn, IrType>> = { "sym.desc": MAYBE, "sym.keyFor": MAYBE, "sp.get": FOUND };
/** Kinds the table is run over; a missing string or list has programs. */
const RUN: ReadonlySet<IrType["kind"] | undefined> = new Set(["bigint", "symbol", "url", "searchParams", "arraybuffer", "bytes"] as const);
/** Rules that act on what the operand is given with. */
const TOGETHER: ReadonlySet<Rule> = new Set<Rule>(["made", "view", "list", "pairs"]);

/** One row for each operand of a reviewed function that has a rule. */
function libRows(): Row[] {
  return (Object.entries(REVIEWED) as [IrLibFn, Rule | readonly Rule[]][]).flatMap(([fn, rules]) => {
    if (rules === "made" || NOT_RUN.includes(fn)) return [];
    if (fn.startsWith("error.")) return [errorRow(fn, rules as Rule)];
    const { argTypes, result } = LIB_FN_SIGS[fn] as { argTypes: readonly IrType[]; result: IrType };
    return argTypes.flatMap((t, at): Row[] => {
      const rule = Array.isArray(rules) ? (rules as readonly Rule[])[at]! : (rules as Rule);
      // (null: any type.)
      if (!RUN.has((t as IrType | null)?.kind) || TOGETHER.has(rule)) return [];
      const args = argTypes.map((a, i) => (i === at ? missing(a) : given(a, LITERAL[fn] ?? "k")));
      return [{ name: `${fn} argument ${at}`, rule, expr: { kind: "libCall", fn, args, type: ANSWER[fn] ?? result, loc } }];
    });
  });
}

/** A missing typed array, for the methods that take no argument. */
function bytesRows(): Row[] {
  const type: IrType = { kind: "bytes", elem: "u8" };
  const answers: Partial<Record<IrBytesIntrinsicMethod, IrType>> = { length: F64, byteLength: F64, byteOffset: F64, buffer: { kind: "arraybuffer" }, toReversed: type, swap16: type, swap32: type, swap64: type };
  return (Object.entries(answers) as [IrBytesIntrinsicMethod, IrType][]).map(([method, result]) => ({
    name: `bytes.${method}`, rule: BYTES_RULES[method], expr: { kind: "bytesIntrinsic", method, receiver: missing(type), args: [], type: result, loc } as IrExpr,
  }));
}

/** A missing symbol as the key of a weak collection. */
function weakRows(): Row[] {
  const map: IrType = { kind: "map", key: SYMBOL_T, value: STRING, weak: true };
  const set: IrType = { kind: "set", elem: SYMBOL_T, weak: true };
  const key = missing(SYMBOL_T);
  const row = (e: { kind: "mapIntrinsic" | "setIntrinsic"; method: string; args: IrExpr[]; type: IrType }): Row => {
    const of = e.kind === "mapIntrinsic" ? map : set;
    const receiver = { kind: e.kind === "mapIntrinsic" ? "mapNew" : "setNew", type: of, loc } as IrExpr;
    return { name: `weak ${of.kind}.${e.method} of a missing key`, rule: keyRule(e.method as "set" | "add", of, 0), expr: { ...e, receiver, loc } as IrExpr };
  };
  return [
    row({ kind: "mapIntrinsic", method: "set", args: [key, given(STRING, "v")], type: VOID }),
    row({ kind: "mapIntrinsic", method: "get", args: [key], type: MAYBE }),
    row({ kind: "mapIntrinsic", method: "has", args: [key], type: BOOL }),
    row({ kind: "mapIntrinsic", method: "delete", args: [key], type: BOOL }),
    row({ kind: "setIntrinsic", method: "add", args: [key], type: VOID }),
    row({ kind: "setIntrinsic", method: "has", args: [key], type: BOOL }),
    row({ kind: "setIntrinsic", method: "delete", args: [key], type: BOOL }),
  ];
}

const ROWS = [
  ...methodRows("mapIntrinsic", MAP, MAP_RULES),
  ...methodRows("setIntrinsic", SET, SET_RULES),
  ...weakRows(),
  ...libRows(),
  ...fieldRows(),
  ...regexRows(),
  ...bytesRows(),
];

/** What the program must say as it ends; null: it goes on. */
function ending(rule: Rule): string | null {
  if (rule === "answers") return null;
  if (rule === "mixed") return "TypeError: Cannot mix BigInt and other types, use explicit conversions";
  if (typeof rule !== "object") throw new Error(`a row with the rule ${rule}`);
  if ("read" in rule) return `TypeError: Cannot read properties of undefined (reading '${rule.read}')`;
  if ("arg" in rule) return `TypeError [ERR_INVALID_ARG_TYPE]: ${rule.arg}`;
  if ("after" in rule) return `TypeError: ${rule.after}`;
  if (goesOn(rule)) return null;
  if ("late" in rule) return `TypeError: ${rule.late}`;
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

/* No program is known to read a local outside the statements that declare
 * it: these modules hold the proof to it all the same. */
describe("a local declared where a path skips it is not surely there after", () => {
  const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  const declared = { kind: "varDecl", localId: "m.0", init: { kind: "mapNew", type: MAP, loc } as IrExpr, loc } as const;
  const size: IrExpr = { kind: "mapIntrinsic", method: "size", receiver: { kind: "varRef", localId: "m.0", type: MAP, loc }, args: [], type: F64, loc };
  const one = given(F64, "");
  const inBranch: Record<string, IrModule["functions"][number]["body"][number]> = {
    "in a statement's branch": { kind: "if", cond: no, then: [declared], else_: null, loc },
    "in an expression's branch": { kind: "exprStmt", expr: { kind: "ternary", cond: no, then: { kind: "seqExpr", stmts: [declared], result: one, type: F64, loc }, else_: one, type: F64, loc }, loc },
  };
  for (const [name, skipped] of Object.entries(inBranch)) {
    test(name, async () => {
      const m = moduleOf(size);
      const main = m.functions[0]!;
      const body = [skipped, ...main.body];
      const mod = { ...m, functions: [{ ...main, locals: [{ id: "m.0", name: "m", type: MAP, mutable: false }], body }] };
      expect(await run(`declared ${name}`, mod)).toContain("TypeError: Cannot read properties of undefined (reading 'size')");
    });
  }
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

  test("the emitter asks it", () => {
    const bare = moduleOf({ kind: "mapIntrinsic", method: "size", receiver: missing(MAP), args: [], type: F64, loc });
    pass.off = true;
    try {
      expect(() => emitWasmModule(bare)).toThrow(/mapIntrinsic\.size receiver in %main may be missing and is not checked/);
    } finally {
      pass.off = false;
    }
    expect(() => emitWasmModule(bare)).not.toThrow();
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

/* Each of these took time with the square of its size, or overflowed the
 * stack: at these sizes minutes, not the seconds a test may take. */
describe("a big program", () => {
  // Far more than a pass takes that is linear in N, far less than a quadratic one.
  const N = 40_000, LIMIT = 20_000;
  const ids = Array.from({ length: N }, (_, i) => `x${i}.0`);
  const read = (i: number): IrExpr => ({ kind: "varRef", localId: ids[i]!, type: BIGINT_T, loc });
  const declare = (i: number, init: IrExpr): IrModule["functions"][number]["body"][number] => ({ kind: "varDecl", localId: ids[i]!, init, loc });
  const add = (a: IrExpr, b: IrExpr): IrExpr => ({ kind: "libCall", fn: "big.add", args: [a, b], type: BIGINT_T, loc });
  const five = given(BIGINT_T, "");
  const withBody = (body: IrModule["functions"][number]["body"], order = ids): IrModule => {
    const m = moduleOf();
    return { ...m, functions: [{ ...m.functions[0]!, locals: order.map((id) => ({ id, name: id, type: BIGINT_T, mutable: false })), body }] };
  };

  test("a function of many declarations", () => {
    const m = withBody(ids.map((_, i) => declare(i, i === 0 ? five : add(read(i - 1), five))));
    expect(addPresence(m)).toBe(m);
    expect(() => checkPresence(m)).not.toThrow();
  }, LIMIT);

  // presentLocals asks about the last listed first. In one order that is the
  // way the value travels, in the other each is asked before what it copies.
  for (const [listed, order] of [["last", [...ids].reverse()], ["first", ids]] as const) {
    test(`a missing value handed on many times, the ${listed} local listed first`, () => {
      const m = withBody(ids.map((_, i) => declare(i, i === 0 ? missing(BIGINT_T) : read(i - 1))), order);
      const last = { kind: "exprStmt", expr: add(read(N - 1), five), loc } as const;
      const out = addPresence({ ...m, functions: [{ ...m.functions[0]!, body: [...m.functions[0]!.body, last] }] });
      expect(out.functions[0]!.body.at(-1)).toMatchObject({ expr: { checked: [0] } });
      expect(out.mayMiss).toEqual({ bigint: true });
    }, LIMIT);
  }

  test("many records, each holding the next", () => {
    const at = (i: number): IrType => ({ kind: "array", elem: { kind: "record", shapeId: `s${i}` } });
    const records = (end: IrType): IrModule["records"] => ids.map((_, i) => ({ id: `s${i}`, fields: [{ name: "next", type: i === N - 1 ? end : at(i + 1) }] }) as NonNullable<IrModule["records"]>[number]);
    const all = moduleOf(...ids.map((_, i) => missing(at(i))));
    expect(addPresence({ ...all, records: records(STRING) }).mayMiss).toBeUndefined();
    // Only the first, which holds the symbol through all the others.
    expect(addPresence({ ...moduleOf(missing(at(0))), records: records(SYMBOL_T) }).mayMiss).toEqual({ symbol: true });
  }, LIMIT);
});

test("the operands nobody has read: this number may only fall", () => {
  const count = (rules: object): number => Object.values(rules).filter((r) => r === "unreviewed").length;
  const slots = [...Object.values(EXPR_RULES), ...Object.values(STMT_RULES)].reduce((n, rules) => n + count(rules), 0);
  const methods = [MAP_RULES, SET_RULES, ARR_RULES, STR_RULES, REGEX_RULES, BYTES_RULES].reduce((n, rules) => n + count(rules), 0);
  const lib = UNREVIEWED.length + Object.values(REVIEWED).filter((r) => Array.isArray(r) && r.includes("unreviewed")).length;
  expect({ slots, methods, lib }).toEqual({ slots: 41, methods: 17, lib: 612 });
});
