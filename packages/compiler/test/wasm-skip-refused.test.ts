/* Rounds put off after a refusal called final (frontend/lowering/
 * final-refusal.ts), in real programs: each comes out byte for byte as if every
 * round had been lowered in turn, or is refused in the same words; in fewer
 * lowerings where the step answers first. And the rule itself: with the check
 * on, every round is lowered and none it calls refused may give a module. The
 * order over made-up lowerings: lowering-rounds.test.ts.
 *
 * A new lift adds its own programs here. The rule by itself:
 * wasm-never-stored.test.ts. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { RefusedForSure, type SkipRefused } from "../src/frontend/lowering/final-refusal.js";
import type { RoundSettings } from "../src/frontend/lowering/lowering-rounds.js";
import { analyze, compile } from "../src/index.js";
import { CLASS_OR_RECORD, filesOf, NAMES, type ProgramName, TOO_BIG } from "./skip-refused-programs.js";

/** The rounds and the steps after them, as they are made (in brackets: a round
 * that was left); the rounds with a constant none of their lowerings compiles. */
const seen = vi.hoisted(() => ({ made: [] as string[], final: [] as string[] }));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const on = ({ ownModules, refusalLifts }: RoundSettings): string =>
    [refusalLifts.lifted("getter for a method") ? "G" : refusalLifts.lifted("field of the records left") ? "F" : "", ownModules.on ? "T" : "", ownModules.files ? "X" : ""].join("") || "-";
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower, step) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      const at = seen.made.push(on(round)) - 1;
      try {
        return lower(round);
      } catch (e) {
        if (e instanceof RefusedForSure) seen.made[at] = `(${on(round)})`;
        throw e;
      } finally {
        if (round.refusalLifts.final) seen.final.push(on(round));
      }
    }, {
      first: (round, as) => {
        seen.made.push(`step ${on(round)}`);
        return step!.first(round, as);
      },
      later: (left, round, as) => {
        seen.made.push(`later ${on(round)}`);
        return step!.later(left, round, as);
      },
    });
  return { ...real, lowerInRounds };
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-skip-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const FOLDERS = [...NAMES, ...Object.keys(CLASS_OR_RECORD), ...Object.keys(TOO_BIG)];
/** Writes the program to its folder, one for every setting: a module holds its
 * source paths. */
function folderOf(name: string, files: Record<string, string>): string {
  const dir = join(scratch, String(FOLDERS.indexOf(name)));
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  seen.made.length = seen.final.length = 0;
  return dir;
}

/** What the program comes to: its module's hash, or all that its diagnostics
 * say. */
async function build(name: string, setting: SkipRefused, files: Record<string, string>): Promise<{ out: unknown; made: string; final: string }> {
  vi.stubEnv("TSINTER_SKIP_REFUSED", setting);
  const dir = folderOf(name, files);
  const outPath = join(dir, "out.wasm");
  const r = await compile(join(dir, "main.ts"), { outPath, outDir: dir, backend: "wasm" });
  const out = r.ok ? createHash("sha256").update(readFileSync(outPath)).digest("hex") : r.diagnostics;
  return { out, made: seen.made.join(", "), final: seen.final.join(", ") };
}

/** The same with each setting. The check throws where a round goes on that the
 * rule calls refused. */
async function alike(name: string, files: Record<string, string>): Promise<{ off: string; on: string; final: string; refused?: true; out: unknown }> {
  const off = await build(name, "off", files);
  const on = await build(name, "on", files);
  const check = await build(name, "check", files);
  expect(on.out).toEqual(off.out);
  expect(check.out).toEqual(off.out);
  expect(check.made).toBe(off.made);
  return { off: off.made, on: on.made, final: check.final, ...(typeof off.out === "string" ? {} : { refused: true }), out: off.out };
}

/** What is made with nothing put off and with rounds put off, by the switches
 * of each: F and G the lifts (G has F too), T the types; `final`: the rounds
 * that come to a constant none of their lowerings compiles. */
const MADE: Record<ProgramName, { off: string; on: string; final: string; refused?: true }> = {
  "a slot": { off: "-, step -", on: "-, step -", final: "-" },
  "a lift": { off: "-, F, step -, step F", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -, F, step F", final: "-, F" },
  "a getter": { off: "-, G, step -, step G", on: "-, (G), (GT), (GX), (GTX), step -, G, step G", final: "-, G" },
  "a getter, a lift, a family": { off: "-, F, G, step -, step F, step G", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -, F, step F, G, step G", final: "-, F, G" },
  "own types": { off: "-, T, step -, step T", on: "-, (T), (FT), (GT), (GTX), step -, T, step T", final: "-, T" },
  "own types, a getter, a lift": { off: "-, F, T, FT, G, GT, step -, step F, step T, step FT, step G, step GT", on: "-, (F), (T), (FT), (G), (GT), (GX), (GTX), step -, F, step F, T, step T, FT, step FT, G, step G, GT, step GT", final: "-, F, T, FT, G, GT" },
  "own types, a lift, a family": { off: "-, F, T, FT, step -, step F, step T, step FT", on: "-, (F), (T), (FT), (G), (GT), (GX), (GTX), step -, F, step F, T, step T, FT, step FT", final: "-, F, T, FT" },
  "own types asked for that would do harm, a tuple, a family": { off: "-, T, step -", on: "-, (T), (FT), (GT), (GTX), step -", final: "-, T" },
  "the crossing": { off: "-, step -", on: "-, step -", final: "-" },
  "the crossing, a tuple, a family": { off: "-, step -", on: "-, step -", final: "-" },
  "a lift asked for": { off: "-, F, step -", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -", final: "-, F" },
  "a lift asked for, a family": { off: "-, F, step -", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -", final: "-, F" },
  "a lift asked for, two families": { off: "-, F, step -", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -", final: "-, F" },
  "a lift asked for, a tuple, a hidden family": { off: "-, F, step -", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -", final: "-, F" },
  "a lift asked for, the crossing, a tuple, a family": { off: "-, F, step -", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -", final: "-, F" },
  "everything asked for": { off: "-, F, T, FT, step -, step F, step T", on: "-, (F), (T), (FT), (G), (GT), (GX), (GTX), step -, F, step F, T, step T", final: "-, F, T, FT" },
  "a lift asked for, then needed": { off: "-, F, step -, step F", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -, F, step F", final: "-, F" },
  "a lift, and JavaScript": { off: "-, F, step -, step F", on: "-, F, step -, step F", final: "", refused: true },
  "two literals": { off: "-, step -", on: "-, step -", final: "-", refused: true },
  "two literals, a lift asked for": { off: "-, F, step -, step F", on: "-, (F), (FT), (G), (GT), (GX), (GTX), step -, F, step F", final: "-, F", refused: true },
  "a Proxy, everything asked for": { off: "-, F, T, FT, step -, step F, step T, step FT", on: "-, (F), (T), (FT), (G), (GT), (GX), (GTX), step -, F, step F, T, step T, FT, step FT", final: "-, F, T, FT", refused: true },
  "a Proxy, a getter, own types, a lift": { off: "-, F, T, FT, G, GT, step -, step F, step T, step FT, step G, step GT", on: "-, (F), (T), (FT), (G), (GT), (GX), (GTX), step -, F, step F, T, step T, FT, step FT, G, step G, GT, step GT", final: "-, F, T, FT, G, GT", refused: true },
  "a tuple builds it": { off: "-", on: "-", final: "" },
  "any before the method": { off: "-, step -", on: "-, step -", final: "" },
  "any after the method": { off: "-, step -", on: "-, step -", final: "-" },
  "an own type before the method": { off: "-, T, step -, step T", on: "-, T, step -, step T", final: "" },
};

describe("the same program", () => {
  test.for(NAMES)("%s", { timeout: 300_000 }, async (name) => {
    const { out: _, ...made } = await alike(name, filesOf(name));
    expect(made).toEqual(MADE[name]);
  });
});

/** Which round builds it. None of these has a constant refused for good. */
const builtIn = (name: string): string => /lift/.test(name) ? "-, F" : name.endsWith("a getter") ? "-, G" : "-";
describe("a constant refused in one lowering of a round and compiled in a later one", () => {
  test.for(Object.keys(CLASS_OR_RECORD))("%s", { timeout: 300_000 }, async (name) => {
    const { out, on, off, final, refused } = await alike(name, { "main.ts": `${CLASS_OR_RECORD[name]!}export {};\n` });
    expect([on, final]).toEqual([off, ""]);
    // (No form takes the getter's one function for a dynamic `m`.)
    if (/: getter/.test(name)) expect(refused, JSON.stringify(out)).toBe(true);
    else expect([refused, on]).toEqual([undefined, builtIn(name)]);
  });
});

describe("the question adds nothing to what a refused program says", () => {
  test.for(Object.keys(TOO_BIG))("%s", { timeout: 300_000 }, async (name) => {
    const { source, groups } = TOO_BIG[name]!;
    if (groups !== undefined) vi.stubEnv("TSINTER_RECURSIVE_GROUPS", groups);
    const { out } = await alike(name, { "main.ts": `${source}export {};\n` });
    expect((out as { code: string; message: string }[]).map((d) => [d.code, d.message.slice(0, d.message.indexOf(": I > "))])).toEqual([
      ["SC1090", "a type whose static mapping expands past 200000 steps (v"],
      ["SC1090", "a type whose static mapping expands past 200000 steps (the type 'I'"],
    ]);
  });
});

test("analyze(), which lowers a program once, has every round run to its end", { timeout: 300_000 }, async () => {
  vi.stubEnv("TSINTER_SKIP_REFUSED", "on");
  await analyze(join(folderOf("a lift", filesOf("a lift")), "main.ts"), { backend: "wasm" });
  expect(seen.made.join(", ")).toBe(MADE["a lift"].off);
});
