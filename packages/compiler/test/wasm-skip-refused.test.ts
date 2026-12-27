/* Rounds put off after a refusal called final (frontend/lowering/
 * final-refusal.ts), in real programs: each comes out byte for byte as if every
 * round had been lowered in turn, or is refused in the same words; in fewer
 * lowerings where the step answers first. And the rule itself: with the check
 * on, every round is lowered and none it calls refused may give a module. The
 * order over made-up lowerings: lowering-rounds.test.ts.
 *
 * A new lift adds its own programs here (refusal-lifts.ts LIFTS). */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import type { SkipRefused } from "../src/frontend/lowering/final-refusal.js";
import type { RoundSettings } from "../src/frontend/lowering/lowering-rounds.js";
import type * as TS from "../src/frontend/ts7/adapter.js";
import { compile } from "../src/index.js";
import { filesOf, NAMES, type ProgramName } from "./skip-refused-programs.js";

/** The rounds and the steps after them, as they are made; the rounds with a
 * final refusal; what the rule says of the type of `bag`. */
const seen = vi.hoisted(() => ({ made: [] as string[], final: [] as string[], bag: [] as boolean[] }));

vi.mock("../src/frontend/lowering/lowering-rounds.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lowering-rounds.js")>();
  const on = ({ ownModules, refusalLifts }: RoundSettings): string =>
    [refusalLifts.lifted("getter for a method") ? "G" : refusalLifts.lifted("field of the records left") ? "F" : "", ownModules.on ? "T" : ""].join("") || "-";
  const lowerInRounds: typeof real.lowerInRounds = (program, options, refusalsStand, lower, step) =>
    real.lowerInRounds(program, options, refusalsStand, (round) => {
      seen.made.push(on(round));
      const r = lower(round);
      if (round.refusalLifts.final) seen.final.push(on(round));
      return r;
    }, (round, as) => {
      seen.made.push(`step ${on(round)}`);
      return step!(round, as);
    });
  return { ...real, lowerInRounds };
});
vi.mock("../src/frontend/lowering/own-module-types.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/own-module-types.js")>();
  const { overloadedFirst } = await import("../src/frontend/lowering/final-refusal.js");
  const constantsRegistered: typeof real.constantsRegistered = (L) => {
    for (const s of L.moduleOrder.at(-1)?.statements ?? []) {
      const decl = (s as TS.VariableStatement).declarationList?.declarations[0];
      if (decl !== undefined && (decl.name as TS.Identifier).text === "bag") seen.bag.push(overloadedFirst(L, L.checker.getTypeAtLocation(decl.name)));
    }
    real.constantsRegistered(L);
  };
  return { ...real, constantsRegistered };
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-skip-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

/** What the program comes to: its module's hash, or all that its diagnostics
 * say. In one folder for every setting: a module holds its source paths. */
async function build(name: ProgramName, setting: SkipRefused): Promise<{ out: unknown; made: string; final: string }> {
  vi.stubEnv("TSINTER_SKIP_REFUSED", setting);
  const dir = join(scratch, String(NAMES.indexOf(name)));
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(filesOf(name))) writeFileSync(join(dir, file), text);
  seen.made.length = seen.final.length = seen.bag.length = 0;
  const outPath = join(dir, "out.wasm");
  const r = await compile(join(dir, "main.ts"), { outPath, outDir: dir, backend: "wasm" });
  const out = r.ok ? createHash("sha256").update(readFileSync(outPath)).digest("hex") : r.diagnostics;
  return { out, made: seen.made.join(", "), final: seen.final.join(", ") };
}

/** What is made with nothing put off and with rounds put off, by the switches
 * of each: F and G the lifts (G has F too), T the types; `final`: the rounds
 * that meet a final refusal. */
const MADE: Record<ProgramName, { off: string; on: string; final: string; refused?: true }> = {
  "a slot": { off: "-, step -", on: "-, step -", final: "-" },
  "a lift": { off: "-, F, step -, step F", on: "-, step -, F, step F", final: "-, F" },
  "a getter": { off: "-, G, step -, step G", on: "-, step -, G, step G", final: "-, G" },
  "a getter, a lift, a family": { off: "-, F, G, step -, step F, step G", on: "-, step -, F, step F, G, step G", final: "-, F, G" },
  "own types": { off: "-, T, step -, step T", on: "-, T, step -, step T", final: "-, T" },
  "own types, a getter, a lift": { off: "-, F, T, FT, G, GT, step -, step F, step T, step FT, step G, step GT", on: "-, T, step -, F, step F, step T, FT, step FT, G, step G, GT, step GT", final: "-, F, T, FT, G, GT" },
  "own types, a lift, a family": { off: "-, F, T, FT, step -, step F, step T, step FT", on: "-, T, step -, F, step F, step T, FT, step FT", final: "-, F, T, FT" },
  "own types asked for that would do harm, a tuple, a family": { off: "-, T, step -", on: "-, T, step -", final: "-, T" },
  "the crossing": { off: "-, step -", on: "-, step -", final: "-" },
  "the crossing, a tuple, a family": { off: "-, step -", on: "-, step -", final: "-" },
  "a lift asked for": { off: "-, F, step -", on: "-, step -", final: "-, F" },
  "a lift asked for, a family": { off: "-, F, step -", on: "-, step -", final: "-, F" },
  "a lift asked for, two families": { off: "-, F, step -", on: "-, step -", final: "-, F" },
  "a lift asked for, a tuple, a hidden family": { off: "-, F, step -", on: "-, step -", final: "-, F" },
  "a lift asked for, the crossing, a tuple, a family": { off: "-, F, step -", on: "-, step -", final: "-, F" },
  "everything asked for": { off: "-, F, T, FT, step -, step F, step T", on: "-, T, step -, F, step F, step T", final: "-, F, T, FT" },
  "a lift asked for, then needed": { off: "-, F, step -, step F", on: "-, step -, F, step F", final: "-, F" },
  "two literals": { off: "-, step -", on: "-, step -", final: "-", refused: true },
  "two literals, a lift asked for": { off: "-, F, step -, step F", on: "-, step -, F, step F", final: "-, F", refused: true },
  "a Proxy, everything asked for": { off: "-, F, T, FT, step -, step F, step T, step FT", on: "-, T, step -, F, step F, step T, FT, step FT", final: "-, F, T, FT", refused: true },
  "a Proxy, a getter, own types, a lift": { off: "-, F, T, FT, G, GT, step -, step F, step T, step FT, step G, step GT", on: "-, T, step -, F, step F, step T, FT, step FT, G, step G, GT, step GT", final: "-, F, T, FT, G, GT", refused: true },
  "a tuple builds it": { off: "-", on: "-", final: "" },
  "any before the method": { off: "-, step -", on: "-, step -", final: "" },
  "any after the method": { off: "-, step -", on: "-, step -", final: "-" },
};

describe("the same program, in no more lowerings", () => {
  test.for(NAMES)("%s", { timeout: 300_000 }, async (name) => {
    const off = await build(name, "off");
    const on = await build(name, "on");
    // The check throws where a lowering called refused gives a module.
    const check = await build(name, "check");
    expect(on.out).toEqual(off.out);
    expect(check.out).toEqual(off.out);
    expect(check.made).toBe(off.made);
    expect({ off: off.made, on: on.made, final: check.final, ...(typeof off.out === "string" ? {} : { refused: true }) }).toEqual(MADE[name]);
  });
});

test("an any member before the method makes the interface dynamic, one after it does not", { timeout: 300_000 }, async () => {
  await build("any before the method", "off");
  expect(new Set(seen.bag)).toEqual(new Set([false]));
  await build("any after the method", "off");
  expect(seen.bag[0]).toBe(true);
});
