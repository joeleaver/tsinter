/* The void-result matrix (SEMANTICS.md S083; void-result-rows.ts,
 * void-kept-rows.ts and void-checked-rows.ts): every
 * row on both lanes, each against Node's own run, with the payload and the
 * nothing prelude. Then the void-mode gate (thenables/void-mode.ts) and the
 * void verifier (thenables/void-verify.ts) on their own. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { buildVoidMode } from "../src/frontend/lowering/thenables/void-mode.js";
import { untaughtReads } from "../src/frontend/lowering/thenables/void-verify.js";
import type { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { F64, type IrExpr, type IrFunction, type IrType, UNDEFINED_T, VOID, VOID_RESULT } from "../src/ir/nodes.js";
import { options7 } from "./ts7/harness.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { CHECKED_ROWS } from "./void-checked-rows.js";
import { KEPT_ROWS } from "./void-kept-rows.js";
import { type MatrixRow, NOTHING, type Outcome, OWN_ROWS, PAYLOAD, programOf, ROWS } from "./void-result-rows.js";

const lanes = scratchDir("void-result-matrix");
const LANES = ["wasm", "wasm-native"] as const;

/** What Node prints for `src` (its stdout). */
function nodeSays(src: string): string {
  const dir = mkdtempSync(join(tmpdir(), "void-result-node-"));
  const file = join(dir, "main.ts");
  writeFileSync(file, src);
  return execFileSync(process.execPath, ["--no-warnings", file], { encoding: "utf8" });
}

async function check(row: Row, outcome: Outcome, lane: (typeof LANES)[number]): Promise<void> {
  if (outcome === "match") return checkRow(lanes, row, lane);
  if ("stop" in outcome) return checkFenced(lanes, row, lane, outcome.out ?? "", outcome.stop);
  return checkRefuses(lanes, row, outcome.refuse, undefined, lane);
}

const cases = [...ROWS, ...OWN_ROWS, ...KEPT_ROWS, ...CHECKED_ROWS].flatMap((r: MatrixRow) => [
  [`${r.id} payload`, r, r.prelude ?? r.payloadPrelude ?? PAYLOAD, r.node, r.payload] as const,
  ...(r.prelude === undefined ? [[`${r.id} nothing`, r, NOTHING, r.nothingNode ?? r.node.replaceAll("p\n", ""), r.nothing] as const] : []),
]);

test.each(cases)("%s: as Node, or stopped by name, on both lanes", async (name, row, prelude, node, outcome) => {
  const src = programOf(prelude, row.body);
  expect(nodeSays(src), `${name}: Node`).toBe(node);
  const r: Row = { id: `VR-${name.replace(" ", "-")}`, files: { "main.ts": src } };
  for (const lane of LANES) await check(r, outcome, lane);
});

// A const's function literal is remembered, so it can cross into dynamic code
// as the function it is (S125); in void mode each evaluation of the literal
// is another function, and what crosses is the one the const holds.
test.each(LANES)("a function made twice and handed to a dynamic module is two functions there (%s)", async (lane) => {
  const files = {
    "dep.mjs": "let saved = null;\nexport function keep(fn) { saved = fn; return fn; }\nexport function isKept(fn) { return saved === fn; }\nexport function same(a, b) { return a === b; }\n",
    "main.ts": `import { isKept, keep, same } from "./dep.mjs";
const five = (): number => 5; const g: () => void = () => five(); console.log(typeof g());
function run(first: boolean) {
  const collect = (value: string, previous: string[] = []): string[] => [...previous, value];
  if (first) keep(collect);
  console.log(isKept(collect), same(collect, collect), collect("x").join());
}
run(true); run(false);
`,
  };
  await checkRow(lanes, { id: "VR-literal-again", files }, lane);
});

// Dynamic code that picks a path by a callback's length (review 6).
test.each(LANES)("a dynamic module reads a const literal's own length (%s)", async (lane) => {
  const files = {
    "dep.mjs": 'export function run(fn) { return fn.length > 1 ? "with done" : String(fn("t")); }\n',
    "main.ts": `import { run } from "./dep.mjs";
const g: () => void = () => {}; const five = () => 5; five(); const r = g(); if (r === undefined) console.log("nothing");
function main() { const join = (a: string, sep: string[] = []) => [...sep, a]; console.log(run(join)); }
main();
`,
  };
  await checkRow(lanes, { id: "VR-literal-length", files }, lane);
});

// A read the compiler checks on its second lowering (void-retry.ts), in a
// module that is not the entry.
test.each(LANES)("a read refused in another module is checked there (%s)", async (lane) => {
  const files = {
    "dep.ts": `export const count = { n: 0 };
export function un(): undefined { count.n++; return undefined; }
export function pieces(s: string, limit: () => undefined): number { return s.split(",", limit()).length; }
`,
    "main.ts": `import { count, pieces, un } from "./dep.ts";
const five = (): number => 5; five();
console.log(pieces("a,b", un), "abc".substr(1, un()), count.n);
`,
  };
  await checkRow(lanes, { id: "VR-checked-module", files }, lane);
});

// A program no retry builds: what refused it before void mode, or, where that
// was an internal error, the refusal of the read; never what a retry met.
const RETRY = "internal compiler error";
const READS = "const five = (): number => 5; five(); const un = (): undefined => undefined; const u = five as unknown as () => undefined; const h: () => void = five;\n";
test.each([
  ["a variable", 'const v = un(); console.log("abc".slice(v));', "SC2003 union types must match exactly: expected 'number', got 'null | undefined'"],
  ["another refusal", 'console.log(h(), "abc".slice(u()));', "SC1090 console.log of a void call result"],
  ["the read alone", 'console.log("abc".slice(un()));', "SC1090 a '() => void' function's result used by an operation that cannot take the value it returned"],
])("a program refused with its reads checked too: %s", async (name, body, text) => {
  await checkRefuses(lanes, { id: `VR-refused-${name.replaceAll(" ", "-")}`, files: { "main.ts": `${READS}${body}\nexport {};\n` } }, text, RETRY);
});

describe("the void-mode gate", () => {
  const programs: ad.Ts7Program[] = [];
  afterAll(() => {
    for (const p of programs) p.dispose();
  });
  const scan = (src: string, build: typeof buildVoidMode): boolean => {
    const dir = mkdtempSync(join(tmpdir(), "void-mode-"));
    const file = join(dir, "main.ts");
    writeFileSync(file, `${src}\nexport {};\n`);
    const p = ad.createProgram([file, ambientDtsPath(), fallbackDtsPath()], options7());
    programs.push(p);
    return build(p.getTypeChecker(), [p.getSourceFile(file)!]);
  };
  const modeOf = (src: string): boolean => scan(src, buildVoidMode);
  const pre = PAYLOAD;
  test.each<[string, string, boolean]>([
    ["a kept void call (F02)", `${pre}const v = g(); await v;`, true],
    ["a void call passed on (F17)", `${pre}async function h(x: void) { await x; } await h(g());`, true],
    ["a void call printed (O06)", `${pre}console.log(g());`, true],
    ["a void call compared", `${pre}console.log(g() === undefined);`, true],
    ["a void call as a non-void function's result", `${pre}const h = (): unknown => g(); await h();`, true],
    ["statements only (P04)", `${pre}g(); [1].forEach(() => g());`, false],
    ["void, awaited and comma-dropped", `${pre}void g(); await g(); (g(), 1); for (g(); ; g()) break;`, false],
    ["returned where the register serves it (R01, R02, R03)", `${pre}function h(): void { return g(); } async function k() { return g(); } await h(); await k(); await Promise.resolve().then(() => g());`, false],
    ["through a logical operator in a statement", `${pre}const c = Math.random() < 2; c && g(); c ? g() : g();`, false],
    ["kept, where no function gives anything (gate b)", "function h(): void {} const v = h(); console.log(v);", false],
    ["kept, from a function declared void that returns an any", "function h(x: any): void { return x; } const v = h(5); console.log(v);", true],
    ["kept, from a void arrow whose body is an any", "const h = (x: any): void => x; const v = h(5); console.log(v);", true],
    ["kept, where a void function returns another void call", "function h(): void {} function k(): void { return h(); } const v = k(); console.log(v);", false],
    ["async functions and void callbacks, values never used (P05)", "async function run(): Promise<void> { await null; } const cbs: (() => void)[] = [() => { void run(); }]; for (const cb of cbs) cb();", false],
    ["a kept call typed never, of a function cast to it", `${pre}const h = g as () => never; const x: string | undefined = h(); console.log(x);`, true],
    ["a kept call typed never, where such functions only throw", `${pre}const fail = (): never => { throw new Error("x"); }; const y = JSON.parse("1") as never; const x: string = Math.random() < 2 ? "a" : fail(); console.log(x, y);`, false],
    ["a kept call typed undefined (U07)", `${pre}const h = g as () => undefined; const x = h(); console.log(x === undefined);`, true],
  ])("%s", (_, src, on) => {
    expect(modeOf(src)).toBe(on);
  });
});

describe("the void verifier", () => {
  const loc = { file: "main.ts", line: 1, col: 1 };
  const L = { globalsList: [] } as unknown as Lowerer;
  const source: IrExpr = { kind: "call", callee: "g", args: [], type: VOID_RESULT, loc } as IrExpr;
  const fn = (body: IrFunction["body"], locals: [string, IrType][] = [], params: [string, IrType][] = []): IrFunction =>
    ({
      name: "main",
      params: params.map(([localId, type]) => ({ localId, name: localId, type })),
      returnType: VOID,
      locals: locals.map(([id, type]) => ({ id, name: id, type, mutable: true })),
      body,
      loc,
    }) as IrFunction;
  const g = fn([], [], []);
  g.name = "g";
  const h = fn([], [], [["x", VOID_RESULT]]);
  h.name = "h";

  test("passes a constructor's and a method's voidResult parameters", () => {
    const ctor = fn([], [], [["this", { kind: "object", className: "C" }], ["x", VOID_RESULT]]);
    ctor.name = "%C.constructor";
    const m = fn([], [], [["this", { kind: "object", className: "C" }], ["x", VOID_RESULT]]);
    m.name = "%C.m";
    const self: IrExpr = { kind: "varRef", localId: "c", type: { kind: "object", className: "C" }, loc } as IrExpr;
    const body = [
      { kind: "exprStmt", expr: { kind: "new", className: "C", args: [source], type: { kind: "object", className: "C" }, loc }, loc },
      { kind: "exprStmt", expr: { kind: "virtualCall", className: "C", method: "m", args: [self, source], type: VOID, loc }, loc },
    ] as unknown as IrFunction["body"];
    expect(untaughtReads(L, [fn(body), ctor, m])).toEqual([]);
    const wrong = [{ kind: "exprStmt", expr: { kind: "virtualCall", className: "C", method: "m", args: [source, source], type: VOID, loc }, loc }] as unknown as IrFunction["body"];
    expect(untaughtReads(L, [fn(wrong), ctor, m])).toHaveLength(1);
  });

  test("passes the places that carry it", () => {
    const body = [
      { kind: "varDecl", localId: "v", init: source, loc },
      { kind: "assign", localId: "v", value: source, loc },
      { kind: "exprStmt", expr: { kind: "assignExpr", localId: "v", value: source, type: VOID_RESULT, loc }, loc },
      { kind: "exprStmt", expr: source, loc },
      { kind: "exprStmt", expr: { kind: "call", callee: "h", args: [source], type: VOID, loc }, loc },
      { kind: "varDecl", localId: "v", init: { kind: "seqExpr", stmts: [], result: source, type: VOID_RESULT, loc }, loc },
      { kind: "varDecl", localId: "v", init: { kind: "ternary", cond: { kind: "boolLit", value: true, type: VOID, loc }, then: source, else_: source, type: VOID_RESULT, loc }, loc },
    ] as unknown as IrFunction["body"];
    expect(untaughtReads(L, [fn(body, [["v", VOID_RESULT]]), g, h])).toEqual([]);
  });

  test.each<[string, unknown, [string, IrType][]]>([
    ["a variable that is no voidResult", { kind: "varDecl", localId: "u", init: source, loc }, [["u", UNDEFINED_T]]],
    ["an assignment expression to a variable that is no voidResult", { kind: "exprStmt", expr: { kind: "assignExpr", localId: "u", value: source, type: UNDEFINED_T, loc }, loc }, [["u", UNDEFINED_T]]],
    ["an untaught operator", { kind: "exprStmt", expr: { kind: "bin", op: "===", left: source, right: source, type: F64, loc }, loc }, []],
    ["an argument for a parameter that is no voidResult", { kind: "exprStmt", expr: { kind: "call", callee: "g", args: [source], type: VOID, loc }, loc }, []],
    ["a sequence whose result is no voidResult", { kind: "exprStmt", expr: { kind: "seqExpr", stmts: [], result: source, type: VOID, loc }, loc }, []],
    ["a return", { kind: "return", value: source, loc }, []],
  ])("refuses %s", (_, stmt, locals) => {
    expect(untaughtReads(L, [fn([stmt] as IrFunction["body"], locals), g, h])).not.toEqual([]);
  });
});
