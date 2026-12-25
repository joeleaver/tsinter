/* A refused program that needs two rules at once: a closed slot for a
 * generic interface member (SEMANTICS.md S173) and tuples shared through a
 * `??`, a conditional or a union's arm (S164). Each rule alone has its own
 * tests (wasm-sole-literal*.test.ts, wasm-tuple-arms*.test.ts); here is what
 * one does to the other, and which lowerings a program gets
 * (frontend/lowering/refused-again.ts). */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import type { ScrDiagnostic } from "../src/diagnostics/registry/diagnostic.js";
import { loadProgram } from "../src/frontend/program.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerToIr } from "../src/frontend/lowering/lower-entry.js";
import { lowerRefused, type LowerRules } from "../src/frontend/lowering/refused-again.js";
import { atKey, TupleArms } from "../src/frontend/lowering/tuple-arms.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import { check, type Row } from "./two-lane-rows.js";

const API = `interface Api { get<T extends string>(k: T): { n: number }; v: number }
const api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };
`;
const TUPLES = `const keep: [number, number] = [2, 1];
const other: number[] = [3];
`;
const SHARE = `const f = (t: [number, number] | undefined): number[] => { const r: number[] = t ?? other; r[0] = 5; return r; };
`;
const GET = `api.get("ab").n`;

const row = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};\n` });

const MATCH: Row[] = [
  row("both", `${API}${TUPLES}${SHARE}console.log(f(keep), keep, f(undefined), other, ${GET});`),
  row("one-function", `${API}${TUPLES}function main(t: [number, number] | undefined): void { const r: number[] = t ?? other; r[0] = ${GET}; console.log(r, keep, other); }\nmain(keep);\nmain(undefined);`),
  row("result", `interface Api { pair<T extends string>(k: T): [number, number] | undefined; v: number }
${TUPLES}const api: Api = { pair(k: string): [number, number] | undefined { return k === "a" ? keep : undefined; }, v: 1 };
const r: number[] = api.pair("a") ?? other;
r[0] = 5;
r.push(9);
const s: number[] = api.pair("b") ?? other;
s[0] = 6;
console.log(r, keep.length, keep[0], s, other, s === other);`),
  row("argument", `interface Api { sum<T extends string>(k: T, xs: number[]): number; v: number }
const api: Api = { sum(k: string, xs: number[]) { xs[0] = 7; return xs.length + k.length; }, v: 1 };
${TUPLES}function main(t: [number, number] | undefined): void { console.log(api.sum("a", t ?? other)); }\nmain(keep);\nmain(undefined);\nconsole.log(keep, other);`),
  row("in-the-member", `${TUPLES}interface Api { set<T extends string>(k: T, t: [number, number] | undefined): number; v: number }
const api: Api = { set(k: string, t: [number, number] | undefined) { const r: number[] = t ?? other; r[0] = k.length; return r.length; }, v: 1 };
console.log(api.set("abcd", keep), api.set("abcde", undefined), keep, other);`),
  row("never-called", `${API}${TUPLES}${SHARE}console.log(f(keep), keep, api.v);`),
  row("conditional", `${API}${TUPLES}const mk = (c: boolean): number[] => c ? keep : [];\nconst r = mk(true);\nr[0] = ${GET};\nconsole.log(r, keep, mk(false));`),
  row("union-arm", `${API}${TUPLES}const h = (o: { xs?: number[] }): void => { if (o.xs) o.xs[0] = ${GET}; };\nh({ xs: keep });\nconsole.log(keep);`),
  row("slot-alone", `${API}console.log(${GET});`),
  row("tuple-alone", `${TUPLES}${SHARE}console.log(f(keep), keep, f(undefined), other);`),
];

/** Shared tuples alone, in a program develop builds: a lost void result that
 * nothing shows does not refuse it. */
const G = "const g: () => void = () => 5;\n";
const KEPT: Row[] = [
  row("unread", `${G}g();\nconst v = g();\nconsole.log("x");`),
  row("maybe-undefined", `const m = new Map<string, number>();\nconst g: () => void = () => m.get("a");\nconst v = g();\nconsole.log(v === undefined);`),
  row("maybe-no-return", `const g: () => void = () => { if (keep.length > 5) return 5; };\nconst v = g();\nconsole.log(v === undefined);`),
  row("maybe-cast", `const m = new Map<string, number>();\nconst g: () => void = () => m.get("a") as number;\nconst v = g();\nconsole.log(v === undefined);`),
  row("maybe-element", `const g: () => void = () => keep[Number("7")]!;\nconst v = g();\nconsole.log(v === undefined);`),
  row("null", `const g: () => void = () => null;\nconst v = g();\nconsole.log(v == undefined);`),
  row("not-in-this-run", `${G}const v = g();\nif (other.length > 9) console.log(v === undefined);\nconsole.log("x");`),
  row("ended-before", `${G}function main(): void { if (other.length < 9) return; console.log(typeof g()); }\nmain();\nconsole.log("x");`),
  row("unreached", `${G}function dead(): void { const v = g(); console.log(v === undefined); }\nconsole.log(typeof f);`),
  row("really-void", `${G}const h = (): void => { g(); };\nconst v = h();\nconsole.log(v === undefined);`),
  row("ignored-argument", `${G}const ignore = (x: unknown): string => "k";\nconsole.log(ignore(g()));`),
  row("other-function", `let n = 0;\nconst on = (h: () => void): void => { h(); };\non(() => n++);\nconst v = on(() => n++);\nconsole.log(n, v === undefined);`),
].map((r) => ({ ...r, src: `${TUPLES}${SHARE}console.log(f(keep));\n${r.src}` }));

const refused = (id: string, src: string, more: Partial<Row> = {}): Row => ({ ...row(id, src), refuses: /SC1090/, ...more });
const ARMS = "const a: number[] = keep;\nconst u: number[] | [number, number] = keep;\nconst w: number[] | [number, number] = a;\n";
const LOST = /this function's result would be lost/;
const REFUSED: Row[] = [
  // A guard of the tuples (GH #1025), beside a closed slot.
  refused("compared-by-arm", `${API}${TUPLES}${SHARE}${ARMS}console.log(f(keep), u === w, ${GET});`),
  refused("compared-by-arm-alone", `${API}${TUPLES}${ARMS}console.log(u === w, ${GET});`),
  // Refusals of closed slots, beside a shared tuple.
  refused("two-literals", `${API}${TUPLES}${SHARE}const b: Api = { get(k: string) { return { n: 1 }; }, v: 1 };\nconsole.log(f(keep), ${GET}, b.get("a").n);`),
  refused("elsewhere", `import { EventEmitter } from "node:events";\n${API}${TUPLES}${SHARE}console.log(f(keep));\nconst e = new EventEmitter();\ne.on("x", (x: Api) => { console.log(x.get("m").n); });\nconst fs: any = e.listeners("x");\nfs[0](api);`),
  // The void check (S172), with both rules and with the tuples alone.
  refused("void-both", `${API}${TUPLES}${SHARE}${G}const v = g();\nconsole.log(f(keep), ${GET}, v === undefined);`, { refuses: /./, refusesHint: LOST }),
  refused("void-tuple", `${G}const v = g();\n${TUPLES}${SHARE}console.log(f(keep), v === undefined);`, { refusesHint: LOST }),
  refused("void-text", `${TUPLES}${SHARE}console.log(f(keep));\n${G}const v = \`\${g()}\`;\nconsole.log(v);`, { refusesHint: LOST }),
  refused("void-in-function", `${TUPLES}${SHARE}console.log(f(keep));\n${G}function main(): void { const v = g(); console.log(typeof v); }\nmain();`, { refusesHint: LOST }),
];

describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of [["match", MATCH], ["kept", KEPT], ["refused", REFUSED]] as const) {
    test.each(rows.map((r) => ({ ...r, id: `${kind}-${r.id}` })))("$id", (r) => check(r, backend));
  }
});

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "tsinter-again-"));
  await writeFile(join(dir, "package.json"), '{"type":"module"}\n');
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("a refusal after the lowering keeps the first lowering's diagnostics", () => {
  const STR = `interface Api { get<T extends string>(k: string): string }\nconst api: Api = { get(k: string) { return k + "!"; } };\n`;
  test.each<[string, string, boolean]>([
    ["spawn", `import * as net from "node:net";\nimport { spawn } from "node:child_process";\n${STR}console.log(api.get("x"));\nspawn("true", [], { stdio: "ignore" });\nnet.createServer();\nexport {};\n`, false],
    ["spawn-both", `import * as net from "node:net";\nimport { spawn } from "node:child_process";\n${STR}${TUPLES}${SHARE}console.log(f(keep), api.get("x"));\nspawn("true", [], { stdio: "ignore" });\nnet.createServer();\nexport {};\n`, false],
    ["library-record", `${STR}export function f(n: { a: number }): number { return api.get("a").length + n.a; }\n`, true],
    ["library-interface", `${STR}export function f(a: Api): number { return a.get("a").length; }\n`, true],
  ])("%s", async (id, src, library) => {
    const entry = join(dir, `${id}.ts`);
    await writeFile(entry, src);
    const res = await compile(entry, { backend: "wasm", outPath: join(dir, `${id}.wasm`), outDir: dir, ...(library ? { library: {} } : {}) });
    expect(res.ok).toBe(false);
    const messages = res.ok ? [] : res.diagnostics.map((d) => `${d.code} ${d.message}`);
    expect(messages.filter((m) => m.startsWith("SC1090 calls of the generic method 'get'"))).toHaveLength(1);
    expect(messages.filter((m) => !/^SC(1090|2002) /.test(m))).toEqual([]);
  });
});

/** Which lowerings a program gets, told by lowerings that only answer. */
describe("the lowerings", () => {
  type Say = "access" | "tuple" | "foreign";
  type Answer = { refuses: Say[]; acted?: true; guarded?: true } | "builds" | "stops";
  const SRC = `${API}${TUPLES}console.log(${GET});\nexport {};\n`;

  async function run(first: Say[], found: boolean, answers: Record<string, Answer>): Promise<{ tried: string[]; built: boolean; own: boolean }> {
    const entry = join(dir, "order.ts");
    await writeFile(entry, SRC);
    return withSourceWorld(async () => {
      const load = loadProgram(entry);
      try {
        const real = lowerToIr(load.program, load.entry, [load.entry]);
        expect(real.module).not.toBeNull();
        const at: Record<Say, number> = { access: SRC.indexOf(GET), tuple: SRC.indexOf("[3]"), foreign: SRC.indexOf("console.log") };
        const diag = (s: Say): ScrDiagnostic => ({ ...real.refusedAs![0]!, code: "SC1090", message: s, loc: { file: load.entry.fileName, start: at[s], end: at[s] + 1 } });
        const refusing = (says: Say[]): LowerResult => ({ ...real, module: null, diagnostics: says.map(diag) });
        const base = refusing(first);
        const copies = new TupleArms(false);
        copies.found = found;
        copies.places.add(atKey(diag("tuple").loc));
        const tried: string[] = [];
        const lower = ({ generics, tupleArms }: LowerRules): LowerResult => {
          const name = generics.closedSlots ? (tupleArms.share ? "both" : "slots") : "tuples";
          tried.push(name);
          const answer = answers[name]!;
          if (answer === "builds") return real;
          if (answer === "stops") {
            // A module with a stop at run time the first lowering has not.
            tupleArms.acted = true;
            return { ...real, runtimeFences: [diag("foreign")] };
          }
          if (answer.acted) tupleArms.acted = true;
          if (answer.guarded) tupleArms.lose();
          return refusing(answer.refuses);
        };
        const result = lowerRefused(load.program, base, copies, { withValues: lower, lower });
        if (result.module !== null) expect(result.refusedAs).toBe(base.diagnostics);
        return { tried, built: result.module !== null, own: result === base };
      } finally {
        load.dispose();
      }
    });
  }

  test.each<[string, Say[], boolean, Record<string, Answer>, string[], boolean]>([
    ["a refused access: both at once", ["access"], true, { both: "builds" }, ["both"], true],
    ["each refusal one rule's: both at once", ["access", "tuple"], true, { both: "builds" }, ["both"], true],
    ["a refused tuple: the tuples alone", ["tuple"], true, { tuples: "builds" }, ["tuples"], true],
    ["then both, if that shows a refused access", ["tuple"], true, { tuples: { refuses: ["access"] }, both: "builds" }, ["tuples", "both"], true],
    ["a refusal of neither: the tuples must lift it", ["access", "foreign"], true, { tuples: { refuses: ["access"] }, both: "builds" }, ["tuples", "both"], true],
    ["they do not", ["access", "foreign"], true, { tuples: { refuses: ["access", "foreign"] } }, ["tuples"], false],
    ["there are none", ["access", "foreign"], false, {}, [], false],
    ["only the slots alone build", ["access"], false, { both: { refuses: ["foreign"], acted: true }, slots: "builds" }, ["both", "slots"], true],
    ["sharing adds a stop", ["access"], false, { both: "stops", slots: "builds" }, ["both", "slots"], true],
    ["a refused tuple whose sharing adds a stop", ["tuple"], true, { tuples: "stops" }, ["tuples"], false],
    ["not with a refused tuple", ["access", "tuple"], true, { both: { refuses: ["foreign"], acted: true } }, ["both"], false],
    ["sharing changed nothing", ["access"], false, { both: { refuses: ["access"] } }, ["both"], false],
    ["a guard of sharing spoke", ["access"], false, { both: { refuses: ["foreign"], guarded: true } }, ["both"], false],
  ])("%s", async (_, first, found, answers, tried, built) => {
    expect(await run(first, found, answers)).toEqual({ tried, built, own: !built });
  });

  // Only the lowering with the tuples alone asks isWhole.
  test.each<[string, string, number]>([
    ["a program of both rules does not get it", `${API}${TUPLES}${SHARE}console.log(f(keep), ${GET});\nexport {};\n`, 0],
    ["a program of the tuples does", `${TUPLES}${SHARE}console.log(f(keep));\nexport {};\n`, 1],
  ])("the tuples alone: %s", async (_, src, times) => {
    const entry = join(dir, "alone.ts");
    await writeFile(entry, src);
    const asked = vi.spyOn(TupleArms.prototype, "isWhole");
    try {
      await withSourceWorld(async () => {
        const load = loadProgram(entry);
        try {
          expect(lowerToIr(load.program, load.entry, [load.entry]).module).not.toBeNull();
        } finally {
          load.dispose();
        }
      });
      expect(asked).toHaveBeenCalledTimes(times);
    } finally {
      asked.mockRestore();
    }
  });
});
