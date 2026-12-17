/* Class questions of records, data interfaces and mixed unions
 * (frontend/lowering/lower-class-unions.ts and its neighbours), and the data
 * interface a question stores as its class (SEMANTICS.md S157,
 * frontend/types/sole-class.ts): which errors a program reports, and when
 * the lowering keeps such an interface as its record after all. The
 * programs themselves run against Node in wasm-instanceof-records.test.ts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runFrontend } from "../src/driver/frontend.js";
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

/** Asks an interface its class enters through calls (S125 (a)): it is
 * stored as its class. */
const ASKED = `export {};
interface I { name: string }
class C implements I { name = "c"; hidden = 2; }
function t(v: I): string { return v instanceof C ? "C" + v.hidden : "r" + v.name; }
console.log(t(new C()));
`;
/** ... and a record enters it too, through a Map whose conversion the
 * source does not show: the lowering sees it, and keeps the record. */
const KEPT = `${ASKED}const m = new Map<string, { name: string }>([["a", { name: "m" }]]); const r: Map<string, I> = m;
console.log(t(r.get("a")!));
`;
/** design P2: the interface stored as its class, where the class refuses
 * more than the record would. */
const STORED_ERRORS = `${SOLE}function e(v: I): string { return Object.entries(v).map(([k, x]) => k + x).join(); }
function k(v: I, key: keyof I): string { return v[key]; }
function s(v: I): string { return JSON.stringify(v); }
console.log(e(list[0]!), k(list[0]!, "name"), s(list[0]!));
`;

describe("a program with no question develop refused", () => {
  it.each([
    ["no question", `console.log("a");\n`],
    ["an interface tested past a guard", GUARD],
    ["a union narrowed by a guard", LYING],
  ])("builds: %s", (_name, src) => {
    const r = lower(src);
    expect(r.diagnostics).toEqual([]);
    expect(r.module).not.toBeNull();
    expect(r.recordsKept).toBeUndefined();
  });
});

describe("a program that asks one", () => {
  it.each([["a union", UNION], ["an interface that is its class", SOLE]])("builds: %s", (_name, src) => {
    const r = lower(src);
    expect(errors(r, src)).toEqual([]);
    expect(r.recordsKept).toBeUndefined();
  });

  it.each([["a union", UNION], ["an interface that is its class", SOLE]])("reports only its unrelated error: %s", (_name, question) => {
    const src = question + LOCAL;
    const r = lower(src);
    expect(r.module).toBeNull();
    expect(errors(r, src)).toEqual([localError(src)]);
  });

  it("reports the unrelated error in the question's own statement", () => {
    const src = UNION.replace("return v instanceof A ? v.name : v.r;", "if (v instanceof A) { class Local { n = 1; } return v.name; } return v.r;");
    const r = lower(src);
    expect(errors(r, src)).toEqual([localError(src)]);
  });

  it("keeps a real error the question itself meets, beside the unrelated one", () => {
    // A second class of no relation, with its own Symbol.hasInstance (GH #68).
    const src = `${UNION}class Odd { static [Symbol.hasInstance](_v: unknown): boolean { return true; } }
function o(v: A | R): boolean { return v instanceof Odd; }
console.log(o(new A()));\n${LOCAL}`;
    const r = lower(src);
    const odd = `SC1090 ${src.indexOf("v instanceof Odd")}:v instanceof `;
    expect(errors(r, src)).toEqual([odd, localError(src)]);
  });

  it.each([["an interface tested past a guard", GUARD], ["a union narrowed by a guard", LYING]])("reports only the unrelated error where no question was asked: %s", (_name, question) => {
    const src = question + LOCAL;
    const r = lower(src);
    expect(errors(r, src)).toEqual([localError(src)]);
  });

  it("reports what the interface stored as its class refuses", () => {
    const r = lower(STORED_ERRORS);
    // `shown` (the first 13 characters an error points at) at its end of `text`.
    const at = (text: string, code: string, shown: string): string => `${code} ${STORED_ERRORS.indexOf(text) + text.lastIndexOf(shown)}:${shown}`;
    expect(errors(r, STORED_ERRORS)).toEqual([
      at("Object.entries", "SC2020", "Object.entrie"),
      at("v[key]", "SC1090", "v[key]"),
      at("JSON.stringify(v)", "SC1090", "v"),
    ]);
    expect(r.recordsKept).toBeUndefined();
  });
});

describe("an interface stored as its class that another value enters", () => {
  it("is stored as its class where nothing else does", () => {
    const r = lower(ASKED);
    expect(errors(r, ASKED)).toEqual([]);
    expect(r.recordsKept).toBeUndefined();
  });

  it("is lowered again with it kept as its record", () => {
    const r = lower(KEPT);
    expect(errors(r, KEPT)).toEqual([]);
    expect(r.recordsKept).toEqual(["I"]);
  });
});
