/* A program with an error at startup gets no new form (lowering-rounds.ts,
 * NEW_FORMS): the error can be false (GH #1230), and a program refused so far
 * would build and end with it. So each program here stays refused, in the words
 * it had before there were new forms. The rows of the implemented module:
 * wasm-gh1107-startup-errors.test.ts. What is older than the forms, and the
 * step after the last round, such a program keeps. */
import { describe, expect, test } from "vitest";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerInRounds, roundsWith, ROUNDS, type Switch } from "../src/frontend/lowering/lowering-rounds.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import type { StartupCrash } from "../src/frontend/program/load-result.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { build, failed, nodeRun, outputOf, program, textOf, TSCONFIG, write } from "./implemented-module-programs.js";

/** Each form's use, and what the refusal says. */
const USES: [Lift, string, RegExp][] = [
  ["in beside a primitive", `interface A { n: number }
interface B { s: string }
const has = (r: number | A | B): boolean => typeof r === "object" && "s" in r;
console.log(has({ s: "x" }), has({ n: 1 }), has(4));`, /^SC1090 .*'in' on '.*' receivers/m],
  ["spread of a converted list", `interface Wall { kind: string; at: number[]; along: number[] }
interface Piece { kind: string; at: number[] }
const walls: Wall[] = [{ kind: "a", at: [1], along: [3] }];
const out: Piece[] = [];
out.push(...walls);
console.log(out.length, out[0]!.kind);`, /^SC1090 pushing a spread of /m],
  ["index record as fixed fields", `const r: Record<string, number> = { a: 8, b: 1 };
const g = (): { a: number; b: number } => r as { a: number; b: number };
console.log(g().a);`, /^SC2002 .*'a' is not a declared field of the source/m],
  ["class instance as its structure", `class Host { get(f: string): number { return f.length; } }
const use = (o: { get(f: string): number }): number => o.get("abc");
console.log(use(new Host()));`, /^SC2002 .*got 'Host'/m],
  ["phantom field", `interface Tag<V = unknown> { readonly kind: string; readonly ghost?: V }
const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
const f = (g: Tag<number | boolean>): boolean => g === N || g === B;
console.log(f(N), f(B));`, /^SC(1043|1090|2002) /m],
  // Never asked for: it is on only where another form is.
  ["read of a tested list", `interface A { n: number }
interface B { s: string }
const has = (r: number | A | B): boolean => typeof r === "object" && "s" in r;
const f = (xs: readonly (A | "none")[]): void => {
  if (!Array.isArray(xs)) return;
  for (let i = 0; i < xs.length; i++) { const e: A | "none" | undefined = xs[i]; if (e !== undefined && typeof e !== "string") console.log(e.n); }
};
f([{ n: 1 }, "none"]);
console.log(has({ s: "x" }), has(4));`, /^SC1090 .*'in' on '.*' receivers/m],
];
const FILE = `export const v: number = 1;\nexport const extra: number = 2;`;
const BLOCK = `export const v: number;`;
const AUG = { "aug.ts": `export {};\ndeclare module "@x/m" { export const extra: number; }` };
/** Node drops both imports' names, and tsinter takes `extra` for one that the
 * module lacks. */
const FALSE_ERROR = `import { extra } from "@x/m";\nimport "./aug.ts";\n`;
const TRUE_ERROR = `// @ts-ignore\nimport "./gone.ts";\n`;

for (const [form, use, says] of USES) {
  describe(form, () => {
    test("without the error the form compiles it", async () => {
      const entry = write(program(form, BLOCK, FILE, use, AUG));
      const node = nodeRun([entry]);
      expect([node.stderr, node.status]).toEqual(["", 0]);
      const built = await outputOf(await build(entry, "wasm"), form, "wasm");
      expect([built.stdout, built.exitCode]).toEqual([node.stdout, 0]);
    }, 120_000);
    for (const [error, imports, node] of [["false", FALSE_ERROR, /^$/], ["true", TRUE_ERROR, /Cannot find module/]] as const) {
      test(`refused with a ${error} one`, async () => {
        const entry = write(program(form, BLOCK, FILE, imports + use, AUG));
        expect(nodeRun([entry]).stderr).toMatch(node);
        const res = await build(entry, "wasm");
        expect(res.ok).toBe(false);
        expect(textOf(res)).toMatch(says);
      }, 120_000);
    }
  });
}

/** What a program with an error at startup keeps: all that is no new form. */
const KEEPS: [string, string, string, Record<string, string>][] = [
  ["the step after the last round", BLOCK, `interface Api { get<T extends string>(k: T): { n: number } }
const api: Api = { get(k: string) { return { n: k.length }; } };
console.log(api.get("ab").n);`, {}],
  ["the types of a module that a file without a link implements", `export interface Pt { x: number }`, `import type { Pt } from "@x/m";
const p: Pt = { x: 1 };
console.log(p.x);`, { "m.cts": `const v = 1;\n`, "tsconfig.json": TSCONFIG.replace("./m.ts", "./m.cts") }],
];
for (const [id, block, use, more] of KEEPS) {
  test(`with the error there is still ${id}`, async () => {
    const entry = write(program(id, block, FILE, TRUE_ERROR + use, more));
    const node = nodeRun([entry]);
    expect([node.stdout, node.status]).toEqual(["", 1]);
    expect(node.stderr).toMatch(/Cannot find module/);
    const built = await failed(await build(entry, "wasm"), id, "wasm");
    expect([built.stdout, built.exitCode]).toEqual(["", 1]);
    expect(built.stderr).toMatch(/Cannot find module/);
  }, 120_000);
}

test("no lowering has a new form, whichever there are", () => {
  const before = new Set<Switch>(roundsWith([]).flat());
  const forms = ROUNDS.flat().filter((s): s is Lift => !before.has(s));
  expect(forms).not.toEqual([]);
  const lowered = (startupCrash: StartupCrash | null): boolean[] => {
    const seen: boolean[] = [];
    lowerInRounds({ getSourceFiles: () => [] } as unknown as ts.Program, { startupCrash }, () => false, ({ refusalLifts }) => {
      seen.push(forms.some((f) => refusalLifts.lifted(f)));
      // Asks for all there is.
      for (const s of ROUNDS.flat()) refusalLifts.takes(s as Lift);
      return { module: null, diagnostics: [{ code: "SC1090" }] } as unknown as LowerResult;
    });
    return seen;
  };
  expect(lowered(null)).toContain(true);
  expect(lowered({ className: "%SyntaxError", message: "m", loc: { file: "main.ts", start: 0, end: 0 } })).not.toContain(true);
});
