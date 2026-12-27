/* Programs that build in each of the oldest four rounds of the lowering
 * (frontend/lowering/lowering-rounds.ts), and hold a getter for a method (GH
 * #1134) too, which only the round after them lifts. Each has to build in its
 * own round, to the byte as if there were no newer one, and equal Node on both
 * lanes. The getter lifted, the uses of the record stop in JavaScript and come
 * out empty through a dynamic import() (SEMANTICS.md S178). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { type Round, ROUNDS } from "../src/frontend/lowering/lowering-rounds.js";
import { check, type Row } from "./two-lane-rows.js";

/** What was on in each lowering, and what it came to. */
const lowered = vi.hoisted(() => ({ seen: [] as string[] }));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower) => {
    lowered.seen.push("lowered");
    return real.lowerInRounds(program, options, refusalsStand, (round) => {
      const { ownModules, refusalLifts } = round;
      const on = [ownModules.on && "types", refusalLifts.lifted("field of the records left") && "field", refusalLifts.lifted("getter for a method") && "getter"].filter(Boolean).join("+") || "none";
      const result = lower(round);
      lowered.seen.push(`${on}: ${result.module === null ? "refused" : "built"}`);
      return result;
    });
  };
  return { ...real, lowerInRounds };
});

beforeEach(() => {
  lowered.seen.length = 0;
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-rounds-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const PT = { "pt.d.ts": `declare module "@x/pt" { export interface Pt { x: number; y: number } }\n` };
const USES_PT = `/// <reference path="./pt.d.ts" />\nimport type { Pt } from "@x/pt";\n`;
const API = `export interface Api { press(): number; readonly at: { x: number; y: number } }\n`;
const PLAIN = `export const api: Api = { press() { return 7; }, at: { x: 1, y: 2 } };\n`;
/** The getter for a method, in a function never called. */
const NEVER = `function dead(): Api { return { get press() { return () => 8; }, at: { x: 1, y: 2 } }; }\n`;
/** The same in code that runs. Its own type is the literal's where that has a
 * static form, which it has with the types of the block; without, it is Api's,
 * and the getter refused. */
const SATISFIES = `function mk(): number { ({ get press() { return () => 8; }, at: { x: 1, y: 2 } as Pt } satisfies Api); return 1; }\nconsole.log(mk());\n`;
/** Compiles only with GH #1133's lift. */
const READ = `interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n);
console.log(read(b), read(3));
`;

/** The ways to use the record that a dual method would spoil. */
const uses = (id: string, lib: string, files: Record<string, string> = {}): Row[] => [
  ...Object.entries({
    values: "console.log(Object.values(api).length);",
    spread: "const c = { ...api, z: 1 };\nconsole.log(c.press(), c.z);",
    untyped: "function f(x) { return x.press(); }\nconsole.log(f(api));",
  }).map(([use, src]): Row => ({ id: `${id}-js-${use}`, entry: "main.js", src: `import { api } from "./lib.ts";\n${src}`, files: { "lib.ts": lib, ...files } })),
];
const imported = (id: string, lib: string): Row => ({
  id: `${id}-import`,
  dynamic: true,
  src: `export {};\nconst m = await import("./lib.ts");\nconsole.log(typeof m.api.press, Object.keys(m.api), m.api.at.x);`,
  files: { "lib.ts": lib },
});

/** A program whose `read` needs both the lift and the type. */
const read = (id: string, fns: string): Row => ({
  id,
  src: `${USES_PT}${API}${PLAIN}${NEVER}interface A { n: number } interface B { n: number; s: string }
const b: B = { n: 2, s: "x" };
${fns}
console.log(read(b), read(3), Object.values(api).length);`,
  files: PT,
});

/** By the number of the round that builds them, with the rounds they take. */
const PROGRAMS: [round: number, seen: string[], rows: Row[]][] = [
  [1, ["none: built"], [...uses("one", API + PLAIN + NEVER), imported("one", API + PLAIN + NEVER)]],
  [2, ["none: refused", "field: built"], [...uses("two", API + PLAIN + NEVER + READ), imported("two", API + PLAIN + NEVER + READ)]],
  // `on-lit-drop-values` of PR 1147's review is the first.
  [3, ["none: refused", "types: built"], uses("three", USES_PT + API + PLAIN + SATISFIES, PT)],
  [4, ["none: refused", "field: refused", "types: refused", "types+field: built"], uses("four", USES_PT + API + PLAIN + SATISFIES + READ, PT)],
  // Only the code that the lift compiles asks for the type: the round with the
  // types alone would repeat the first, and the next must still run.
  [4, ["none: refused", "field: refused", "types+field: built"], [read("four-only-lifted-code-meets-the-type",
    `function pt(): number { const q: Pt = { x: 1, y: 2 }; return q.x + q.y; }
const read = (r: number | A | B): number => (typeof r === "number" ? r : r.n + pt());`)]],
  // The other way round: only with the types is the read met.
  [4, ["none: refused", "types: refused", "types+field: built"], [read("four-only-typed-code-meets-the-read",
    `function norm(n: number, p: Pt): number { return n + p.x + p.y; }
const read = (r: number | A | B): number => (typeof r === "number" ? r : norm(r.n, { x: 1, y: 2 }));`)]],
];

/** The module of `row`, and the lowerings it took. */
async function moduleOf(row: Row, which: string): Promise<{ bytes: Buffer; seen: string[] }> {
  const dir = join(scratch, `${row.id}-${which}`);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries({ [row.entry ?? "main.ts"]: row.src + "\n", ...row.files })) writeFileSync(join(dir, name), text);
  lowered.seen.length = 0;
  const result = await compile(join(dir, row.entry ?? "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", ...(row.dynamic ? { dynamic: true } : {}) });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  return { bytes: readFileSync(result.binaryPath), seen: [...lowered.seen] };
}

for (const [round, seen, rows] of PROGRAMS) {
  describe(`built in round ${round}, with a getter for a method: ${seen.length} lowerings`, () => {
    for (const row of rows) {
      for (const backend of ["wasm", "wasm-native"] as const) test(`${row.id} (${backend})`, () => check(row, backend), 120_000);
      test(`${row.id}: its round, and its bytes`, async () => {
        const now = await moduleOf(row, "p");
        expect(now.seen).toEqual(["lowered", ...seen]);
        const list = ROUNDS as Round[];
        const newer = list.splice(4);
        expect(newer.length).toBeGreaterThan(0);
        try {
          expect(now.bytes.equals((await moduleOf(row, "p")).bytes)).toBe(true);
        } finally {
          list.push(...newer);
        }
      }, 120_000);
    }
  });
}
