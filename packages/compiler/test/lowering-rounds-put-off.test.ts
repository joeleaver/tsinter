/* Rounds put off at a constant that none of their lowerings compiles
 * (frontend/lowering/lowering-rounds.ts, WHAT IS PUT OFF), over lowerings made
 * up here: the order, and that a program comes out as if the rounds had been
 * lowered in turn. Real programs: wasm-skip-refused.test.ts. */
import { describe, expect, test, vi } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { NotFinal, RefusedForSure, type SkipRefused } from "../src/frontend/lowering/final-refusal.js";
import type { FamilyChoice } from "../src/frontend/lowering/record-family-choice.js";
import { lowerInRounds, ROUNDS, stepAfter, type Switch, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { fibModule } from "./fixtures/fib-ir.js";
import { T, F, G, S, I, B, L, C, R, X, codes, type End, type Made, made as madeUp, nameOf, NO_FILES, WITH_FILES } from "./made-up-rounds.js";

/** Without the new forms, unless told otherwise. */
const made = (how: Made, ran?: string[]): ReturnType<typeof madeUp> => madeUp({ rounds: WITH_FILES, ...how }, ran);
const ranFor = (how: Made): string[] => made(how).ran;

describe("rounds put off at a constant they never compile", () => {
  /** The rounds and the steps in the order they are made, the step's answer,
   * and what the program refused in every round says. */
  const all = (how: Made, steps: Record<string, "builds" | "throws"> = {}, asks: readonly string[] = [], later: Record<string, "builds" | "refused"> = {}): { log: string[]; built: string | null; says: string[] | string } => {
    const log: string[] = [];
    const { tried } = made(how, log);
    let built = tried.built;
    if (built === null) {
      built = stepAfter(how.rounds ?? WITH_FILES, tried.ended, (on, as) => {
        const name = nameOf(on);
        log.push(`step ${on === as.on ? name : `${name} by ${nameOf(as.on)}`}`);
        if (steps[name] === "throws") throw new Error(name);
        return { built: steps[name] === "builds" ? { module: fibModule, diagnostics: [{ code: name }] } as unknown as LowerResult : null, hint: null, lost: false, later: later[name] === undefined ? null : ({ loss: null } as unknown as FamilyChoice), asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]), idle: new Set((how.idle?.(name) ?? []) as Switch[]) };
      }, (_, on) => {
        const name = nameOf(on);
        log.push(`later ${name}`);
        return { built: later[name] === "builds" ? { module: fibModule, diagnostics: [{ code: `later ${name}` }] } as unknown as LowerResult : null, asked: new Set() };
      }).built;
    }
    const answer = [...log];
    let says: string[] | string;
    try {
      says = codes(tried.refusal());
    } catch (e) {
      says = (e as Error).message;
    }
    return { log: answer, built: built === null ? null : (codes(built)[0] ?? "a round"), says };
  };

  // A round in brackets was started and left.
  test("the step comes first, and each round to its end before its own step", () => {
    const how = { final: "all", asks: [F, G] } as const;
    // What F asked for is not known: TF could be more than its repeat.
    const left = ["(F)", "(TF)", "(FG)", "(TFG)", "(FGX)", "(TFGX)"];
    expect(all(how, { "-": "builds" }).log).toEqual(["-", ...left, "step -"]);
    expect(all(how, { F: "builds" }).log).toEqual(["-", ...left, "step -", "F", "step F"]);
    expect(all(how).log).toEqual(["-", ...left, "step -", "F", "step F", "FG", "step FG"]);
    expect(all({ ...how, skip: "off" }, { "-": "builds" }).log).toEqual(["-", "F", "FG", "step -"]);
  });
  test("what a step left for later comes once every round put off has run and had its step", () => {
    const how = { final: "all", asks: [F, G] } as const;
    const { log, built } = all(how, {}, [], { "-": "refused", F: "builds" });
    expect(log).toEqual(["-", "(F)", "(TF)", "(FG)", "(TFG)", "(FGX)", "(TFGX)", "step -", "F", "step F", "FG", "step FG", "later -", "later F"]);
    expect(built).toBe("later F");
    expect(all(how, { F: "builds" }, [], { "-": "builds" }).built).toBe("F");
  });
  test("a round that would repeat the first is not started", () => {
    expect(ranFor({ final: "all", asks: [] })).toEqual(["-"]);
    expect(made({ final: "all", asks: [] }).tried.putOff()).toBe(false);
    expect(made({ final: "all", asks: [F] }).tried.putOff()).toBe(true);
    expect(made({ final: "all", asks: [F], skip: "off" }).tried.putOff()).toBe(false);
  });
  test("one that would repeat a round put off is started, and left out once that has run", () => {
    expect(all({ final: "all", asks: [T] }).log).toEqual(["-", "(T)", "(TF)", "(TFG)", "(TFGX)", "step -", "T", "step T"]);
  });
  test("the first round runs to its end, or to its own early stop", () => {
    expect(ranFor({ final: "all" })).toEqual(["-", "(F)", "(T)", "(TF)", "(FG)", "(TFG)", "(FGX)", "(TFGX)"]);
    expect(all({ final: "all", ends: { "-": "stops" } }, { T: "builds" }).log).toEqual(["-", "(T)", "(TF)", "(TFG)", "(TFGX)", "T", "step T"]);
  });
  test("a module that a file implements, met only by a round put off: its rounds still have their turn", () => {
    // Round F meets the module after the place where it was left.
    const how = { final: "all", asks: [F, G, X], noFiles: (ran: readonly string[]) => !ran.includes("F") } as const;
    expect(ranFor(how)).toEqual(["-", "(F)", "(TF)", "(FG)", "(TFG)", "(FGX)", "(TFGX)"]);
    for (const skip of ["on", "off"] as const) expect(all({ ...how, skip }, { FGX: "builds" }).built, skip).toBe("FGX");
    // None meets it: those rounds are left out once the ones before them have run.
    expect(all({ ...how, noFiles: true }, {}).log).not.toContain("FGX");
  });
  test("nothing is put off without being told to", () => {
    const ran: string[] = [];
    tryRounds(WITH_FILES, 1, (on, mayStop) => {
      ran.push(`${nameOf(on)} ${mayStop}`);
      return { result: { module: null, diagnostics: [] } as unknown as LowerResult, asked: new Set([F]), final: true };
    });
    expect(ran).toEqual(["- without the types", "F null"]);
  });
  test("nor in a build that goes on from a later round", () => {
    expect(ranFor({ from: 5, final: "all", asks: [T, F, G] })).toEqual(["FG", "TFG"]);
  });
  test("the check runs every round to its end, and throws where one builds or never comes to the constant", () => {
    const how = { final: "all", asks: [F, G], skip: "check" } as const;
    expect(ranFor(how)).toEqual(["-", "F", "FG"]);
    expect(() => made({ ...how, ends: { "-": "builds" } })).toThrow(NotFinal);
    expect(() => made({ ...how, ends: { FG: "builds" } })).toThrow(NotFinal);
    expect(() => made({ ...how, final: ["-", "FG"] })).toThrow(NotFinal);
    expect(() => made({ ...how, final: ["F"] })).toThrow(NotFinal);
  });
  test("a contradiction inside a round is not taken for a round that throws", () => {
    expect(() => tryRounds(WITH_FILES, 1, (on) => {
      if (nameOf(on) === "F") throw new NotFinal("a lowering");
      return { result: { module: null, diagnostics: [] } as unknown as LowerResult, asked: new Set([F]), final: false };
    }, false, false, () => false, "check")).toThrow(NotFinal);
  });
  test("without the check it shows where a round goes on, or once it is asked for", () => {
    expect(() => made({ final: ["-"], asks: [F, G] })).toThrow(NotFinal);
    expect(() => made({ final: ["-"], asks: [F, G], ends: { F: "builds" } })).toThrow(NotFinal);
    expect(() => made({ final: ["-"], asks: [F, G], ends: { F: "throws" } })).toThrow(NotFinal);
    expect(() => made({ final: ["F"], asks: [F, G] })).toThrow(NotFinal);
    expect(() => all({ final: "all", asks: [F, G], ends: { FG: "builds" } })).toThrow(NotFinal);
  });

  test("answer, refusal and hints are those of the rounds lowered in turn", () => {
    const subsets = <X>(xs: readonly X[]): X[][] => xs.reduce<X[][]>((all, x) => [...all, ...all.map((s) => [...s, x])], [[]]);
    const names = WITH_FILES.map(nameOf);
    let put = 0;
    for (const asks of subsets([T, F, G, X])) for (const stepAsks of [[], [F], [T, F, G]]) for (const first of ["refused", "stops"]) {
      for (const throwing of subsets(names.slice(1))) for (const step of [null, ...names]) {
        const ends: Record<string, End> = Object.fromEntries(throwing.map((n) => [n, "throws"]));
        if (first === "stops") ends["-"] = "stops";
        const steps = step === null ? {} : { [step]: "builds" as const };
        const [on, off] = (["on", "off"] as const).map((skip) => all({ asks, final: "all", ends, skip, noFiles: (ran) => !asks.includes(X) || !ran.some((n) => n.startsWith("F") || n.startsWith("T")) }, steps, stepAsks));
        if (on!.log.filter((l) => !l.startsWith("(")).length < off!.log.length) put++;
        const what = JSON.stringify({ asks, ends, steps, stepAsks });
        expect([on!.built, on!.says], what).toEqual([off!.built, off!.says]);
        expect(on!.log.filter((l) => l.startsWith("step")), what).toEqual(off!.log.filter((l) => l.startsWith("step")));
      }
    }
    expect(put).toBeGreaterThan(300);
  });

  /** With links the program asks for the types of a file's module only where
   * they are off. */
  const linked = (r: string): readonly string[] => (r.includes("L") ? [T] : [T, L, X]);
  const forms = [S, I, B, L, C, R];
  test("with the new forms every round after the first is started, and the last pair runs as it would have", () => {
    const left = ["(T)", "(TF)", "(TFG)", "(FGSIBLCR)", "(TFGSIBLCR)", "(FGSIBLCRX)", "(TFGSIBLCRX)", "(FGX)", "(TFGX)"];
    const how = { rounds: ROUNDS, final: "all", asks: linked } as const;
    const turn = ["step -", "T", "step T", "FGSIBLCR", "step FGSIBLCR", "TFGSIBLCR", "step TFGSIBLCR", "FGX", "step FGX", "TFGX", "step TFGX"];
    expect(all(how).log).toEqual(["-", ...left, ...turn]);
    // One left early says nothing of its forms; run to its end, that they changed nothing.
    const idle = { ...how, asks: [T, S, X], idle: () => forms };
    expect(ranFor(idle)).toEqual(["-", ...left]);
    expect(all(idle).log.filter((l) => l.includes("X") && !l.startsWith("("))).toEqual(["FGSIBLCRX", "step FGSIBLCRX", "TFGSIBLCRX", "step TFGSIBLCRX"]);
    // Rounds left out in place are not started.
    expect(ranFor({ ...how, noForms: true })).toEqual(["-", "(T)", "(TF)", "(TFG)", "(FGX)", "(TFGX)"]);
    expect(ranFor({ ...how, noTypes: true })).toEqual(["-", "(FGSIBLCR)"]);
  });
  test("a constant that only the links make one: the rounds without them go on, and the rule is held to", () => {
    const how = { rounds: ROUNDS, asks: linked, final: ["FGSIBLCR", "TFGSIBLCR", "FGSIBLCRX", "TFGSIBLCRX"] } as const;
    expect(() => made(how)).toThrow(NotFinal);
    expect(all({ ...how, skip: "off" }).built).toBeNull();
  });
  test("with the new forms too, all comes out as if the rounds had been lowered in turn", { timeout: 300_000 }, () => {
    const names = ROUNDS.map(nameOf);
    const late = names.slice(6);
    const throwing = [[], ...names.slice(1).map((n) => [n]), ...late.flatMap((a, i) => late.slice(i + 1).map((b) => [a, b]))];
    const asking: ((r: string) => readonly string[])[] = [linked, () => [S], () => [T, S, X], () => [F, X], (r) => (r.includes("S") ? [T, X] : [G, S]), (r) => (r.includes("T") ? [X] : [T, S]), (r) => (r.includes("L") ? [T, X] : [F, L])];
    const idling: ((r: string) => readonly string[])[] = [() => [], () => forms, () => forms.filter((s) => s !== L), (r) => (r.startsWith("T") ? forms : [])];
    let put = 0;
    for (const asks of asking) for (const idle of idling) for (const noForms of [false, true]) for (const stepAsks of [[], [T, S]]) {
      for (const dead of throwing) for (const step of [null, ...names]) {
        const ends: Record<string, End> = Object.fromEntries(dead.map((n) => [n, "throws"]));
        // A lowering meets a file's module or not, whether it has the switch or not.
        const noFiles = (ran: readonly string[]): boolean => !ran.some((n) => !n.startsWith("(") && !n.includes(" ") && asks(n).includes(X));
        const steps = step === null ? {} : { [step]: "builds" as const };
        const [on, off] = (["on", "off"] as const).map((skip) => all({ rounds: ROUNDS, asks, idle, noForms, noFiles, final: "all", ends, skip }, steps, stepAsks));
        if (on!.log.filter((l) => !l.startsWith("(")).length < off!.log.length) put++;
        const same = on!.built === off!.built && String(on!.says) === String(off!.says) && String(on!.log.filter((l) => l.startsWith("step"))) === String(off!.log.filter((l) => l.startsWith("step")));
        if (!same) expect(on, JSON.stringify({ asks: asks.toString(), idle: idle.toString(), noForms, stepAsks, ends, steps })).toEqual(off);
      }
    }
    expect(put).toBeGreaterThan(1000);
  });
});

describe("the build of a program with rounds put off", () => {
  const says = (ok: boolean, what: string): CompileResult => ({ ok, what }) as unknown as CompileResult;
  /** The real rounds of a program that the first refuses for good: "step" is
   * the module of its step. What each build lowered, and what came out. */
  const putOff = async (setting: SkipRefused, how: { module: "builds" | "fails" | "throws"; second?: "builds" }): Promise<{ log: string[]; result: CompileResult | string }> => {
    vi.stubEnv("TSINTER_SKIP_REFUSED", setting);
    const log: string[] = [];
    try {
      const result = await buildProgram(async (added) => {
        const lowered = lowerInRounds(NO_FILES, addedOptions(added), () => true, ({ refusalLifts }) => {
          const name = refusalLifts.takes(F) ? "F" : "-";
          log.push(name);
          refusalLifts.final = true;
          if (refusalLifts.mayStop) {
            log.push("left");
            throw new RefusedForSure();
          }
          const built = name === "F" && how.second === "builds";
          return { module: built ? fibModule : null, diagnostics: [{ code: name }] } as unknown as LowerResult;
        }, {
          first: () => {
            log.push("step");
            return { built: how.second === "builds" ? null : { module: fibModule, diagnostics: [], refusedAs: [{ code: "own" }] } as unknown as LowerResult, hint: null, lost: false, later: null };
          },
          later: () => null,
        });
        noteAdded(added, lowered, () => new Map());
        if (how.module === "throws") throw new Error("failed");
        return (how.module === "builds" ? says(true, "built") : { ok: false, diagnostics: lowered.refusedAs ?? lowered.diagnostics }) as unknown as CompileResult;
      });
      return { log, result };
    } catch (e) {
      return { log, result: (e as Error).message };
    } finally {
      vi.unstubAllEnvs();
    }
  };

  /** The rounds with F, each started and left. */
  const left = Array.from({ length: ROUNDS.filter((r) => r.includes(F)).length }, () => ["F", "left"]).flat();
  test("a failed module after rounds put off: once more with none, and what that says", async () => {
    expect(await putOff("on", { module: "builds" })).toEqual({ log: ["-", ...left, "step"], result: says(true, "built") });
    expect(await putOff("off", { module: "builds" })).toEqual({ log: ["-", "F", "step"], result: says(true, "built") });
    const refused = { ok: false, diagnostics: [{ code: "F" }] };
    expect(await putOff("off", { module: "fails" })).toEqual({ log: ["-", "F", "step"], result: refused });
    expect(await putOff("on", { module: "fails" })).toEqual({ log: ["-", ...left, "step", "-", "F", "step"], result: refused });
    expect(await putOff("on", { module: "throws" })).toEqual({ log: ["-", ...left, "step", "-", "F", "step"], result: "failed" });
  });
  test("a round that builds after all is the program, and the check says so", async () => {
    expect(await putOff("on", { module: "builds", second: "builds" })).toEqual({ log: ["-", ...left, "step", "F", "-", "F"], result: says(true, "built") });
    expect((await putOff("check", { module: "builds", second: "builds" })).result).toMatch(/round 2 goes on after a refusal called final/);
  });
});
