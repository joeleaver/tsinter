/* The void-result matrix (SEMANTICS.md S083; void-result-rows.ts): every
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
import { buildVoidHides, buildVoidMode } from "../src/frontend/lowering/thenables/void-mode.js";
import { verifyVoidResults } from "../src/frontend/lowering/thenables/void-verify.js";
import type { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { F64, type IrExpr, type IrFunction, type IrType, UNDEFINED_T, VOID, VOID_RESULT } from "../src/ir/nodes.js";
import { options7 } from "./ts7/harness.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";
import { type MatrixRow, NOTHING, NUMBER, type Outcome, PAYLOAD, programOf, ROWS } from "./void-result-rows.js";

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
  if ("stop" in outcome) return checkFenced(lanes, row, lane, "", outcome.stop);
  return checkRefuses(lanes, row, outcome.refuse, undefined, lane);
}

const cases = ROWS.flatMap((r: MatrixRow) => [
  [`${r.id} payload`, r, r.prelude ?? r.payloadPrelude ?? PAYLOAD, r.node, r.payload] as const,
  ...(r.prelude === undefined ? [[`${r.id} nothing`, r, NOTHING, r.nothingNode ?? r.node.replaceAll("p\n", ""), r.nothing] as const] : []),
]);

test.each(cases)("%s: as Node, or stopped by name, on both lanes", async (name, row, prelude, node, outcome) => {
  const src = programOf(prelude, row.body);
  expect(nodeSays(src), `${name}: Node`).toBe(node);
  const r: Row = { id: `VR-${name.replace(" ", "-")}`, files: { "main.ts": src } };
  for (const lane of LANES) await check(r, outcome, lane);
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
    ["async functions and void callbacks, values never used (P05)", "async function run(): Promise<void> { await null; } const cbs: (() => void)[] = [() => { void run(); }]; for (const cb of cbs) cb();", false],
    ["a kept call typed undefined (U07)", `${pre}const h = g as () => undefined; const x = h(); console.log(x === undefined);`, true],
  ])("%s", (_, src, on) => {
    expect(modeOf(src)).toBe(on);
  });

  // Whether a void call may hide a value the given union has no place for.
  test.each<[string, string, boolean]>([
    ["a function returning a number", `${NUMBER}console.log(g());`, true],
    ["only promises, and a promise's executor (PAYLOAD)", `${pre}console.log(g());`, false],
    ["a library's callback returning a number", `${pre}[1].forEach((x) => x * 2);`, false],
    ["a function handed to a library that may give it back", `${pre}const fs: (() => void)[] = []; fs.push(() => 5);`, true],
    ["a function returning unknown", `${pre}const k = (x: unknown): unknown => x;`, true],
    ["a thenable object", `${pre}const k = () => ({ then(r: () => void) { r(); } });`, false],
  ])("hides: %s", (_, src, hides) => {
    expect(scan(src, buildVoidHides)).toBe(hides);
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
    expect(() => verifyVoidResults(L, [fn(body), ctor, m])).not.toThrow();
    const wrong = [{ kind: "exprStmt", expr: { kind: "virtualCall", className: "C", method: "m", args: [source, source], type: VOID, loc }, loc }] as unknown as IrFunction["body"];
    expect(() => verifyVoidResults(L, [fn(wrong), ctor, m])).toThrow(/void verifier/);
  });

  test("passes the places that carry it", () => {
    const body = [
      { kind: "varDecl", localId: "v", init: source, loc },
      { kind: "assign", localId: "v", value: source, loc },
      { kind: "exprStmt", expr: source, loc },
      { kind: "exprStmt", expr: { kind: "call", callee: "h", args: [source], type: VOID, loc }, loc },
      { kind: "varDecl", localId: "v", init: { kind: "seqExpr", stmts: [], result: source, type: VOID_RESULT, loc }, loc },
      { kind: "varDecl", localId: "v", init: { kind: "ternary", cond: { kind: "boolLit", value: true, type: VOID, loc }, then: source, else_: source, type: VOID_RESULT, loc }, loc },
    ] as unknown as IrFunction["body"];
    expect(() => verifyVoidResults(L, [fn(body, [["v", VOID_RESULT]]), g, h])).not.toThrow();
  });

  test.each<[string, unknown, [string, IrType][]]>([
    ["a variable that is no voidResult", { kind: "varDecl", localId: "u", init: source, loc }, [["u", UNDEFINED_T]]],
    ["an untaught operator", { kind: "exprStmt", expr: { kind: "bin", op: "===", left: source, right: source, type: F64, loc }, loc }, []],
    ["an argument for a parameter that is no voidResult", { kind: "exprStmt", expr: { kind: "call", callee: "g", args: [source], type: VOID, loc }, loc }, []],
    ["a sequence whose result is no voidResult", { kind: "exprStmt", expr: { kind: "seqExpr", stmts: [], result: source, type: VOID, loc }, loc }, []],
    ["a return", { kind: "return", value: source, loc }, []],
  ])("refuses %s", (_, stmt, locals) => {
    expect(() => verifyVoidResults(L, [fn([stmt] as IrFunction["body"], locals), g, h])).toThrow(/void verifier/);
  });
});
