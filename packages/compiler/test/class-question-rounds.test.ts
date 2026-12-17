/* The class-question rounds (frontend/lowering/class-question-rounds.ts):
 * a program that builds with the questions unanswered is lowered once, as it
 * always was; one that does not reports the errors it has once they are
 * answered, and none that only the answers make. The programs themselves run
 * against Node in wasm-instanceof-records.test.ts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runFrontend } from "../src/driver/frontend.js";
import { type ClassQuestions, runClassQuestionRounds } from "../src/frontend/lowering/class-question-rounds.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-class-questions-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
function lower(src: string): LowerResult {
  const dir = join(scratch, String(count++));
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src);
  const fe = runFrontend(entry);
  try {
    expect(fe.preflight).toEqual([]);
    return fe.lower({ dynamic: false });
  } finally {
    fe.dispose();
  }
}

/** Each error as its code and the source it points at. */
const errors = (r: LowerResult, src: string): string[] =>
  r.diagnostics.map((d) => `${d.code} ${d.loc.start}:${src.slice(d.loc.start, d.loc.end).slice(0, 13)}`);

/** An error no class question has a part in, and where it must be told. */
const LOCAL = `function unrelated(): number { class Local { n = 1; } return 1; }\nconsole.log(unrelated());\n`;
const localError = (src: string): string => `SC1090 ${src.indexOf("class Local")}:class Local {`;

/** Asks a union's record arm. */
const UNION = `export {};
interface R { r: string }
class A { name = "a"; }
function t(v: A | R): string { return v instanceof A ? v.name : v.r; }
console.log(t(new A()), t({ r: "r" }));
`;
/** Asks an interface only its class enters: it must be that class. */
const SOLE = `export {};
interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function t(v: I): string { return v instanceof C ? "C" + v.hidden : v.name; }
const list: I[] = [new C()];
for (const v of list) console.log(t(v));
`;
/** Builds without an answer: the guard's operand is still dynamic. */
const GUARD = `interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function isI(x: unknown): x is I { return typeof x === "object" && x !== null && "name" in x; }
function show(p: I): string { return "show " + p.name; }
function f(x: unknown): string { if (isI(x)) { if (x instanceof C) return "C" + x.hidden; return show(x); } return "-"; }
console.log(f(new C()), f({ name: "q" }), f(3));
`;
/** Builds without an answer: the un-narrowed read serves. */
const LYING = `export {};
interface R { r: string }
class A { name = "a"; }
class B extends A { b = 7; }
function isB(v: A | R): v is B { return true; }
const q = new A();
function g(v: A | R): boolean { if (isB(v)) { const t: A | R = v; return t === q; } return false; }
console.log(g(q), g(new B()));
`;

describe("a program that builds without the answers", () => {
  it.each([
    ["no question", `console.log("a");\n`, false],
    ["an interface tested past a guard", GUARD, true],
    ["a union narrowed by a guard", LYING, true],
  ])("is lowered once: %s", (_name, src, withheld) => {
    const r = lower(src);
    expect(r.diagnostics).toEqual([]);
    expect(r.module).not.toBeNull();
    expect(r.classQuestions).toEqual({ rounds: 1, answered: false, withheld });
  });
});

describe("a program refused without the answers", () => {
  it.each([["a union", UNION, 2], ["an interface that is its class", SOLE, 3]])("builds with them: %s", (_name, src, rounds) => {
    const r = lower(src);
    expect(errors(r, src)).toEqual([]);
    expect(r.classQuestions).toEqual({ rounds, answered: true, withheld: true });
  });

  it.each([["a union", UNION, 2], ["an interface that is its class", SOLE, 3]])("reports only its unrelated error once they are answered: %s", (_name, question, rounds) => {
    const src = question + LOCAL;
    const r = lower(src);
    expect(r.module).toBeNull();
    expect(errors(r, src)).toEqual([localError(src)]);
    expect(r.classQuestions).toEqual({ rounds, answered: true, withheld: true });
  });

  it("reports the unrelated error the question's own statement hid", () => {
    const src = UNION.replace("return v instanceof A ? v.name : v.r;", "if (v instanceof A) { class Local { n = 1; } return v.name; } return v.r;");
    const r = lower(src);
    expect(errors(r, src)).toEqual([localError(src)]);
    expect(r.classQuestions?.answered).toBe(true);
  });

  it("keeps a real error the question itself meets, beside the unrelated one", () => {
    // A second class of no relation, with its own Symbol.hasInstance (GH #68).
    const src = `${UNION}class Odd { static [Symbol.hasInstance](_v: unknown): boolean { return true; } }
function o(v: A | R): boolean { return v instanceof Odd; }
console.log(o(new A()));\n${LOCAL}`;
    const r = lower(src);
    const got = errors(r, src);
    expect(got).toContain(localError(src));
    expect(got.filter((e) => e !== localError(src)).every((e) => Number(e.split(/[ :]/)[1]) >= src.indexOf("class Odd"))).toBe(true);
  });

  it.each([["an interface tested past a guard", GUARD], ["a union narrowed by a guard", LYING]])("reports the first lowering where no question was refused: %s", (_name, question) => {
    const src = question + LOCAL;
    const r = lower(src);
    expect(errors(r, src)).toEqual([localError(src)]);
    expect(r.classQuestions).toMatchObject({ answered: false, withheld: true });
  });
});

describe("the report where no round builds", () => {
  const result = (...starts: number[]): LowerResult => ({
    module: null,
    diagnostics: starts.map((start) => ({ code: "SC1090", message: `at ${start}`, loc: { file: "m.ts", start, end: start + 1 } })),
    runtimeFences: [],
    stats: { total: 0, failed: 0 } as unknown as LowerResult["stats"],
  });
  /** Runs the rounds over canned results: [first, answered, sole class]. */
  const run = (first: LowerResult, ...later: LowerResult[]): number[] => {
    const seen: ClassQuestions[] = [];
    const r = runClassQuestionRounds((q) => {
      seen.push(q);
      if (seen.length === 1) expect(q.mayAnswer()).toBe(false);
      else if (seen.length <= later.length) q.asked.add(`I${seen.length}`);
      return seen.length === 1 ? first : later[seen.length - 2]!;
    });
    expect(r.classQuestions!.rounds).toBe(later.length + 1);
    return r.diagnostics.map((d) => d.loc.start);
  };

  it("drops the question's refusal and keeps the rest", () => expect(run(result(5, 9), result(9))).toEqual([9]));
  it("shows what the question's refusal hid", () => expect(run(result(5), result(6, 9))).toEqual([6, 9]));
  it("shows none only the answers add", () => expect(run(result(9), result(3, 9))).toEqual([9]));
  it("shows none only the sole class adds", () => expect(run(result(5, 9), result(9), result(2, 3, 9))).toEqual([9]));
  it("takes the sole class where it leaves fewer", () => expect(run(result(5, 9), result(3, 9), result(9))).toEqual([9]));
});
