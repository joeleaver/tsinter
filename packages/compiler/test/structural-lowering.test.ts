/* GH #1137 (SEMANTICS.md S125 (a)): a class instance passed as its structure
 * is lowered as such only in a program that is refused without
 * (frontend/lowering/structural-lowering.ts). A program that builds without
 * gets the one lowering it always got; the programs themselves run against
 * Node in wasm-s125-structural-class.test.ts. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runFrontend } from "../src/driver/frontend.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { chooseStructural } from "../src/frontend/lowering/structural-lowering.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-structural-lowering-"));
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
const instances = (r: LowerResult): string[] => r.module!.functions.map((f) => f.name).filter((n) => n.includes("%s%"));

const HOST = "class Host { get(f: string): number { return f.length; } }\n";
const ARROW = "const use = (o: { get(f: string): number }): number => o.get(\"ab\");\n";

describe("programs that build without the rule are lowered without it", () => {

  const built = lower("console.log(1);");
  const rules = (answers: (on: boolean, found: () => void) => LowerResult): { asked: boolean[]; result: LowerResult } => {
    const asked: boolean[] = [];
    const result = chooseStructural((rule) => {
      asked.push(rule.on);
      return answers(rule.on, () => { rule.found = true; });
    });
    return { asked, result };
  };
  const none: LowerResult = { ...built, module: null, diagnostics: [] };

  it("keeps the first lowering that builds, even where a class met a structure in it", () => {
    const r = rules((_, found) => { found(); return built; });
    expect(r.asked).toEqual([false]);
    expect(r.result).toBe(built);
  });
  it("keeps a refusal that no class instance took part in", () => {
    const r = rules(() => none);
    expect(r.asked).toEqual([false]);
    expect(r.result).toBe(none);
  });
  it("lowers again with the rule only where one did", () => {
    const r = rules((on, found) => { found(); return on ? built : none; });
    expect(r.asked).toEqual([false, true]);
    expect(r.result).toBe(built);
  });
  it("keeps the refusal where the lowering with the rule gives no answer", () => {
    const r = rules((on, found) => { found(); if (on) throw new Error("no answer"); return none; });
    expect(r.asked).toEqual([false, true]);
    expect(r.result).toBe(none);
  });

  it.each([
    ["S125 (a)'s own function", `${HOST}function use(o: { get(f: string): number }): number { return o.get("ab"); }\nconsole.log(use(new Host()));`],
    ["a generic function given an object literal", `const put = <F, V>(o: { get(f: F): V }, f: F): V => o.get(f);\nconsole.log(put({ get: (f: string) => f.length }, "ab"));`],
    ["a class copied into a data-only structure", `class P { x = 1; }\nconst read = (o: { x: number }): number => o.x;\nconsole.log(read(new P()));`],
    ["a type parameter bounded by the structure", `${HOST}const use = <T extends { get(f: string): number }>(o: T): number => o.get("ab");\nconsole.log(use(new Host()));`],
    ["an interface with one class (S157)", `interface H { get(f: string): number }\nclass Host implements H { #n = 1; get(f: string): number { return f.length + this.#n; } }\nconst use = (o: H): number => o.get("ab");\nconsole.log(use(new Host()));`],
  ])("%s", (_, src) => {
    const r = lower(src);
    expect(r.diagnostics).toEqual([]);
    expect(instances(r)).toEqual([]);
  });

  it("names one instance per class, and none for a second call", () => {
    const r = lower(`${HOST}class Two { get(f: string): number { return 2; } }\n${ARROW}console.log(use(new Host()), use(new Two()), use(new Host()));`);
    expect(r.diagnostics).toEqual([]);
    expect(instances(r)).toHaveLength(2);
  });
});
