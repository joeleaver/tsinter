/* Builds that fail after the lowering: which rounds (frontend/lowering/
 * lowering-rounds.ts) they go on through, and what the program is refused
 * with, over lowerings made up here. The rounds: lowering-rounds.test.ts. */
import { describe, expect, test } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerInRounds, type Round, ROUNDS } from "../src/frontend/lowering/lowering-rounds.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";
import { T, F, G, N, M, nameOf, NO_FILES, TWO } from "./made-up-rounds.js";

describe("a build that fails after the lowering", () => {
  const says = (ok: boolean, what: string): CompileResult => ({ ok, what }) as unknown as CompileResult;
  const REFUSED = [{ code: "SC1090" }] as unknown as LowerResult["diagnostics"];
  /** A program with a module in each round from `at` on, of which the one of
   * round `works` builds; the crossing's module is of the round before the one
   * without it. */
  const building = (at: number, works: number, how: { throws?: boolean; crossed?: boolean } = {}) => {
    const tried: (number | undefined)[] = [];
    const result = buildProgram(async (added) => {
      const { fromRound, ambientUnions } = addedOptions(added);
      tried.push(fromRound);
      const crossed = how.crossed === true && ambientUnions;
      const round = Math.min(ROUNDS.length, (fromRound ?? at) + (how.crossed === true && !crossed ? 1 : 0));
      noteAdded(added, { ...(round > 1 ? { nextRound: round + 1 } : {}), ...(round > 4 && fromRound === undefined ? { refusedBefore: REFUSED } : {}), ambientUnions: crossed } as unknown as LowerResult, () => new Map());
      if (round !== works && how.throws === true) throw new Error(`failed ${round}`);
      return says(round === works, `${round}`);
    });
    return { tried, result };
  };

  test("goes on through the rounds that are left", async () => {
    const all = building(2, 5);
    expect(await all.result).toEqual(says(true, "5"));
    expect(all.tried).toEqual([undefined, 3, 4, 5]);
    expect(await building(2, 5, { throws: true }).result).toEqual(says(true, "5"));
    // The first round that either of a build's lowerings leaves comes next.
    const crossing = building(2, ROUNDS.length + 1, { crossed: true });
    expect((await crossing.result).ok).toBe(false);
    expect(crossing.tried).toEqual([undefined, undefined, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12]);
  });

  test("has the phantom fields only after everything without them, if a lowering asked for them", async () => {
    const through = async (asks: boolean, works: string | null): Promise<{ seen: string[]; says: string }> => {
      const seen: string[] = [];
      const result = await buildProgram(async (added) => {
        const { fromRound, ambientUnions, phantomFields, lastStep } = addedOptions(added);
        const at = `${phantomFields === true ? "with " : ""}${ambientUnions ? "crossed" : (fromRound ?? 1)}${lastStep === false ? ", no step" : ""}`;
        seen.push(at);
        // The crossing's module fails and leaves the last round; the rest is refused.
        const fails = ambientUnions && fromRound === undefined;
        noteAdded(added, { module: fails ? fibModule : null, ambientUnions, ...(fails ? { nextRound: ROUNDS.length } : {}), ...(asks ? { asksPhantoms: true } : {}) } as unknown as LowerResult, () => new Map());
        return says(at === works, at);
      });
      return { seen, says: (result as unknown as { what: string }).what };
    };
    const all = ["crossed", "1, no step", "crossed", String(ROUNDS.length), "crossed", "1"];
    expect(await through(false, "with 1")).toMatchObject({ seen: all });
    const tried = await through(true, "with 1, no step");
    expect(tried).toEqual({ seen: [...all, "with crossed", "with 1, no step"], says: "with 1, no step" });
    // Refused both ways: as without them.
    const refused = await through(true, null);
    expect(refused).toEqual({ seen: [...all, ...all.map((s) => `with ${s}`)], says: (await through(false, null)).says });
    expect(await through(true, "1")).toEqual({ seen: all, says: "1" });
  });

  /** The same through the lowering's rounds, with new forms, for a program
   * whose lowerings ask for everything. `modules`: the rounds that give one;
   * `crossed`: those that give one with the crossing; `dies`: the round whose
   * lowering throws. All modules fail but that of round `works` without the
   * crossing. */
  const through = async (modules: string[], how: { crossed?: string[]; works?: string; throws?: boolean; dynamic?: boolean; dies?: string } = {}) => {
    const seen: string[] = [];
    const result = await buildProgram(async (added) => {
      const options = { ...addedOptions(added), ...(how.dynamic === true ? { dynamic: true } : {}) };
      let name = "";
      const lowered = lowerInRounds(NO_FILES, options, () => false, ({ ownModules, refusalLifts }) => {
        const lifts = [F, G, N, M] as Lift[];
        for (const lift of lifts) refusalLifts.takes(lift);
        ownModules.found = true;
        const at = nameOf([...(ownModules.on ? [T] : []), ...lifts.filter((l) => refusalLifts.lifted(l))] as Round);
        const crossed = options.ambientUnions && how.crossed?.includes(at) === true;
        const module = crossed || modules.includes(at) ? fibModule : null;
        // What refusedBefore lowers again is no round's module.
        if (module !== null) name = at;
        seen.push(at);
        if (at === how.dies) throw new Error(`died in ${at}`);
        return { module, diagnostics: module === null ? [{ code: at }] : [], ...(crossed ? { ambientUnions: true } : {}) } as unknown as LowerResult;
      }, undefined, TWO);
      noteAdded(added, lowered, () => new Map());
      if (lowered.module === null) return { ok: false, diagnostics: lowered.diagnostics, sourceTexts: new Map() };
      const works = name === how.works && lowered.ambientUnions !== true;
      seen.push(`${name} ${works ? "works" : "fails"}`);
      if (!works && how.throws === true) throw new Error(`failed ${name}`);
      return works ? says(true, name) : ({ ok: false, diagnostics: [{ code: `failed ${name}` }], sourceTexts: new Map() } as unknown as CompileResult);
    }, TWO.length);
    return { seen, says: result.ok ? "ok" : result.diagnostics.map((d) => d.code as string) };
  };
  const SIX = ["-", "F", "T", "TF", "FG", "TFG"];
  const PAIR = ["FGNM", "TFGNM"];
  /** The rounds up to `name`, whose module fails. */
  const upTo = (name: string): string[] => [...[...SIX, ...PAIR].slice(0, [...SIX, ...PAIR].indexOf(name) + 1), `${name} fails`];

  test("a module of the six never leads to the new forms' pair", async () => {
    for (const old of ["-", "F", "T", "TF"]) {
      expect(await through([old, ...PAIR], { works: "TFGNM" })).toEqual({ seen: upTo(old), says: [`failed ${old}`] });
    }
    // The getter's first goes on to its second, whatever becomes of that.
    for (const throws of [false, true]) {
      expect(await through(["FG", ...PAIR], { works: "FGNM", throws })).toEqual({ seen: [...upTo("FG"), "TFG"], says: ["TF"] });
      expect(await through(["FG", "TFG", ...PAIR], { works: "FGNM", throws })).toEqual({ seen: [...upTo("FG"), "TFG", "TFG fails"], says: ["TF"] });
      expect(await through(["TFG", ...PAIR], { works: "FGNM", throws })).toEqual({ seen: upTo("TFG"), says: ["FG"] });
    }
    expect((await through(["FG", "TFG", ...PAIR], { works: "TFG" })).says).toBe("ok");
    expect(await through(["FG", ...PAIR], { works: "FGNM", dynamic: true })).toEqual({ seen: ["-", "F", "FG", "FG fails"], says: ["F"] });
  });

  test("nor does the build without what that module's lowering added", async () => {
    for (const old of SIX) {
      const { seen, says: said } = await through(PAIR, { crossed: [old], works: "FGNM" });
      expect(seen.filter((s) => PAIR.some((p) => s.startsWith(p)))).toEqual([]);
      // Refused as without new forms.
      expect(said).toEqual(["TFG"]);
    }
    // After a module of the pair it has the pair too.
    expect(await through(PAIR, { crossed: ["FGNM"], works: "FGNM" })).toEqual({ seen: [...upTo("FGNM"), ...SIX, "FGNM", "FGNM works"], says: "ok" });
  });

  test("the pair's first module leads to its second, that to none, and both say what the six said", async () => {
    expect((await through(PAIR, { works: "FGNM" })).says).toBe("ok");
    expect(await through(PAIR, { works: "TFGNM" })).toEqual({ seen: [...upTo("FGNM"), "TFGNM", "TFGNM works"], says: "ok" });
    for (const throws of [false, true]) {
      expect(await through(PAIR, { throws })).toEqual({ seen: [...upTo("FGNM"), "TFGNM", "TFGNM fails"], says: ["TFG"] });
      expect(await through(["FGNM"], { throws })).toEqual({ seen: [...upTo("FGNM"), "TFGNM"], says: ["TFG"] });
      expect(await through(["TFGNM"], { throws })).toEqual({ seen: upTo("TFGNM"), says: ["TFG"] });
    }
    expect(await through(PAIR, { dynamic: true })).toEqual({ seen: ["-", "F", "FG", "FGNM", "FGNM fails"], says: ["FG"] });
  });

  test("the pair's module says its own failure where the second round threw", async () => {
    // There is no refusal to say instead.
    expect(await through(["TFGNM"], { dies: "F" })).toEqual({ seen: upTo("TFGNM"), says: ["failed TFGNM"] });
    await expect(through(["TFGNM"], { dies: "F", throws: true })).rejects.toThrow("failed TFGNM");
    expect(await through(PAIR, { dies: "F" })).toEqual({ seen: [...upTo("FGNM"), "TFGNM", "TFGNM fails"], says: ["failed FGNM"] });
  });

  test("not where the module names no round", async () => {
    const one = building(1, 5);
    expect(await one.result).toEqual(says(false, "1"));
    expect(one.tried).toEqual([undefined]);
    await expect(building(1, 5, { throws: true }).result).rejects.toThrow("failed 1");
  });

  /** The real lowerings of a program whose round 5 (both lifts, no types) gives a module
   * with the crossing only, and that fails; `six`: what round 6 comes to
   * without the crossing and with it; `step`: what the step does. */
  const crossingFails = async (six: "builds" | "fails" | "refused", step: "builds" | "fails" | "refused"): Promise<{ log: string[]; result: CompileResult }> => {
    const log: string[] = [];
    const result = await buildProgram(async (added) => {
      const o = addedOptions(added);
      const lowered = lowerInRounds(NO_FILES, o, () => false, ({ ownModules, refusalLifts }) => {
        refusalLifts.takes(F);
        const both = refusalLifts.takes(G);
        ownModules.found = true;
        const name = ownModules.on ? "6" : "5";
        const built = both && o.ambientUnions && (name === "5" || six !== "refused");
        return { module: built ? fibModule : null, diagnostics: [{ code: name }], ...(built ? { ambientUnions: true, name } : {}) } as unknown as LowerResult;
      }, {
        first: () => ({ built: step === "refused" ? null : { module: fibModule, diagnostics: [], name: "step" } as unknown as LowerResult, hint: "hint", lost: false, later: null }),
        later: () => null,
      });
      noteAdded(added, lowered, () => new Map());
      const { name = "refused" } = lowered as { name?: string };
      log.push(name);
      const ok = (name === "6" && six === "builds") || (name === "step" && step === "builds");
      return (ok ? { ok, what: name } : { ok, diagnostics: lowered.refusedAs ?? lowered.diagnostics }) as unknown as CompileResult;
    });
    return { log, result };
  };

  test("the build without the crossing does not reach the step while a round is left", async () => {
    expect(await crossingFails("builds", "builds")).toEqual({ log: ["5", "refused", "6"], result: says(true, "6") });
  });

  test("it does once no round builds", async () => {
    expect(await crossingFails("refused", "builds")).toEqual({ log: ["5", "refused", "refused", "5", "step"], result: says(true, "step") });
    expect(await crossingFails("fails", "builds")).toEqual({ log: ["5", "refused", "6", "refused", "5", "step"], result: says(true, "step") });
  });

  test("and where the step does not build either, the program is refused as the rounds say", async () => {
    expect((await crossingFails("refused", "refused")).result).toEqual({ ok: false, diagnostics: [{ code: "6", hint: "hint" }] });
    expect((await crossingFails("refused", "fails")).result).toEqual({ ok: false, diagnostics: [{ code: "6" }] });
  });

  test("none builds: the first failure, or for a newer round's the refusal without it", async () => {
    expect(await building(2, ROUNDS.length + 1).result).toEqual(says(false, "2"));
    await expect(building(3, ROUNDS.length + 1, { throws: true }).result).rejects.toThrow("failed 3");
    const refused = { ok: false, diagnostics: REFUSED, sourceTexts: new Map() };
    expect(await building(5, ROUNDS.length + 1).result).toEqual(refused);
    expect(await building(5, ROUNDS.length + 1, { throws: true }).result).toEqual(refused);
  });
});
