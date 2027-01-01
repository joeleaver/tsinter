/* The walks over the rounds for the later lifts (frontend/lowering/
 * lowering-walks.ts), over lowerings made up here. The rules are shown on the
 * six rounds before the new forms; the last tests have all of them, and the step.
 * What the walks do to real programs: wasm-lowering-rounds.test.ts. */
import { describe, expect, test } from "vitest";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { LATER, lowerInRounds, ROUNDS, type RoundSettings, type Switch, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { tryWalks, type Walked } from "../src/frontend/lowering/lowering-walks.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import type { AllSteps } from "../src/frontend/lowering/round-steps.js";
import { fibModule } from "./fixtures/fib-ir.js";
import { DEVELOPS, F, G, I as INDEX, NO_FILES, T } from "./made-up-rounds.js";

const S = "search for a dynamic value";
const K = "keys of a spread in a map slot";
const P = "map result that fills a tuple";
const I = "run-time key in a record of fixed fields";
const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [S]: "S", newer: "N", newest: "M" };
const nameOf = (on: readonly Switch[]): string => on.map((s) => LETTER[s]).join("") || "-";
const codes = (r: LowerResult): string[] => r.diagnostics.map((d) => d.code);

test("the later lifts: none moves", () => {
  expect(LATER).toEqual([S, "type inside a NoInfer", K, P, I, "list of Sets or Maps", "loop over Sets and Maps of different types", "merges and null tests beside a copy"]);
});

/** How a round ends: refused with these codes, or as said. "stops" is the early
 * stop, where the round may. */
type End = readonly string[] | "builds" | "throws" | "stops";

/** A made-up program: the lifts `needs` refuse it by itself; `asks` are met at
 * a use that refuses nothing. `ends` is by what was on, as in `made`. */
interface Walks {
  needs?: string[];
  asks?: string[] | ((on: string) => string[]);
  ends?: Record<string, End>;
  /** Other mistakes: those a lowering reports. */
  says?: (on: string) => string[];
  from?: number;
  /** The later lifts; default LIFTS. */
  later?: readonly Lift[];
}
const LIFTS = [S, "newer", "newest"] as unknown as Lift[];
const N = "newer", M = "newest";
function walked(how: Walks): { ran: string[]; sets: (readonly Switch[])[]; tried: Walked } {
  const ran: string[] = [];
  const sets: (readonly Switch[])[] = [];
  const tried = tryWalks(DEVELOPS.length, how.later ?? LIFTS, how.from ?? 1, (later, first, note) => tryRounds(DEVELOPS, first, (round, mayStop) => {
    const on = [...round, ...later];
    const name = nameOf(on);
    ran.push(name);
    sets.push(on);
    const end = how.ends?.[name];
    if (end === "throws") throw new Error(`died in ${name}`);
    if (end === "stops" && mayStop) throw new RefusedWithoutThem();
    const off = (all: readonly string[] = []): Switch[] => all.filter((s) => !on.includes(s as Switch)) as Switch[];
    const needs = off(how.needs);
    const said = [...needs, ...(how.says?.(name) ?? [])];
    const module = said.length === 0 && (end === undefined || end === "builds") ? fibModule : null;
    const diagnostics = [...said, ...(Array.isArray(end) ? end : [])].map((code) => ({ code }));
    const asked = new Set([...needs, ...off(typeof how.asks === "function" ? how.asks(name) : how.asks)]);
    note(asked);
    return { result: { module, diagnostics } as unknown as LowerResult, asked };
  }));
  return { ran, sets, tried };
}

describe("a later lift is on in all the rounds, walked again in their order", () => {
  test("only where the first walk builds nothing, and only the lifts asked for", () => {
    expect(walked({ asks: [S, N] }).ran).toEqual(["-"]);
    expect(walked({ needs: [F], asks: [S] }).ran).toEqual(["-", "F"]);
    expect(walked({ needs: [S] }).ran).toEqual(["-", "S"]);
    expect(walked({ says: () => ["mistake"], asks: [F, T] }).ran).toEqual(["-", "F", "T", "TF"]);
  });

  test("the program takes the round it takes without the use, whatever its older lifts are", () => {
    for (const older of [[], [F], [T], [T, F], [G], [T, G], [T, F, G]]) {
      for (const asks of [[], [F], [G], [T], [T, F, G]]) {
        const without = walked({ needs: older, asks });
        const round = without.ran.at(-1)!;
        const { ran, tried } = walked({ needs: [...older, S], asks });
        expect(tried.built?.module).toBe(fibModule);
        expect(ran.filter((r) => r.includes("S"))).toEqual(without.ran.map((r) => (r === "-" ? "S" : `${r}S`)));
        expect(ran.at(-1)).toBe(round === "-" ? "S" : `${round}S`);
      }
    }
  });

  test("without the later lifts every lowering is one of the rounds, each walk in their order", () => {
    const { sets } = walked({ asks: [T, F, G, S, N, M], says: (on) => [on] });
    const places = sets.map((on) => DEVELOPS.findIndex((r) => nameOf(r) === nameOf(on.filter((s) => !LIFTS.includes(s as Lift)))));
    // None of three lifts, one, two and all three: no lowering twice.
    expect(places).toEqual(Array.from({ length: 4 }, () => [0, 1, 2, 3, 4, 5]).flat());
    expect(new Set(sets.map(nameOf)).size).toBe(24);
  });

  test("another lift met on the way comes on too", () => {
    expect(walked({ needs: [S], asks: (on) => (on === "S" ? [N] : []), ends: { S: ["refused"] } }).ran).toEqual(["-", "S", "SN", "N"]);
  });

  test("of several, the oldest comes on first, and those that nothing needs go off again", () => {
    // Each but the last is tried without, and none can go.
    expect(walked({ needs: [S, N, M] }).ran).toEqual(["-", "S", "SN", "SNM", "NM", "SM"]);
    // The use of the other is one that refuses nothing.
    expect(walked({ needs: [N], asks: [S] }).ran).toEqual(["-", "S", "SN", "N"]);
    expect(walked({ needs: [N, G], asks: [S] }).ran).toEqual(["-", "FG", "S", "FGS", "SN", "FGSN", "N", "FGN"]);
    // Refused with all of them on, it stays refused.
    expect(walked({ needs: [N], asks: [S], ends: { SN: ["S125"] } }).ran).toEqual(["-", "S", "SN"]);
    // What builds with the older ones never meets a newer one.
    expect(walked({ needs: [S], asks: [N, M] }).ran).toEqual(["-", "S"]);
    // A mistake that no lift takes away.
    expect(walked({ says: () => ["mistake"], asks: [S, N, M] }).ran).toEqual(["-", "S", "SN", "SNM"]);
  });

  test("each walk stops by itself, and what the first round throws ends a later one", () => {
    expect(walked({ needs: [T, S], ends: { "-": "stops", S: "stops" } }).ran).toEqual(["-", "T", "S", "TS"]);
    const { ran, tried } = walked({ needs: [S, F], ends: { S: "throws" } });
    expect([ran, tried.built, codes(tried.refusal())]).toEqual([["-", "F", "S"], null, [S]]);
  });

  test("refused in every walk, it says what it said, or the part that is left with the lift", () => {
    const says = (how: Walks): string[] => codes(walked(how).tried.refusal());
    expect(says({ needs: [S], says: () => ["mistake"] })).toEqual(["mistake"]);
    expect(says({ needs: [S], says: (on) => (on === "S" ? ["S125"] : []) })).toEqual([S]);
    expect(says({ needs: [S], says: (on) => (on === "S" ? ["mistake", "S125"] : ["mistake"]) })).toEqual([S, "mistake"]);
    expect(says({ needs: [S], says: (on) => (on.includes("S") ? ["SC9001"] : []) })).toEqual([S]);
    // What a walk with the fill leaves out is named all the same (GH #1318).
    expect(says({ needs: [P], later: LATER, says: () => ["mistake"] })).toEqual([P, "mistake"]);
    expect(says({ needs: [S, P], later: LATER, says: () => ["mistake"] })).toEqual([P, "mistake"]);
  });

  test("a module says where its walk goes on", () => {
    const goesOn = (how: Walks): unknown[] => {
      const built = walked(how).tried.built!;
      return [built.nextRound, built.lift];
    };
    // And how many later lifts there were before the newest that came on.
    expect(goesOn({ asks: [S] })).toEqual([undefined, undefined]);
    expect(goesOn({ needs: [S] })).toEqual([undefined, { older: 0, driverSays: false }]);
    expect(goesOn({ needs: [S], asks: (on) => (on === "S" ? [N] : []), ends: { S: ["refused"], N: ["refused"] } })).toEqual([undefined, { older: 1, driverSays: false }]);
    // Round 6 of the walk with the first lift, of seven numbers a walk.
    expect(goesOn({ needs: [F, G, S], asks: [T] })).toEqual([13, { older: 0, driverSays: false }]);
    expect(goesOn({ needs: [F, G, S] })).toEqual([14, { older: 0, driverSays: false }]);
    const from = walked({ from: 13, needs: [S] });
    expect(from.ran).toEqual(["TFGS"]);
  });
});

describe("over all rounds, with the step after them", () => {
  /** The lowerings of a program, each by its later lifts and its place in the
   * walk. `builds`: does this one? `step`: does the step, with these lifts?
   * It meets `asks` in every lowering, and `inStep` only in the step. */
  const lowerings = (how: { asks?: readonly string[]; inStep?: readonly Lift[]; builds?: (on: string, index: boolean) => boolean; step?: (on: string) => boolean; lastStep?: false }): { ran: string[]; built: string | null } => {
    const ran: string[] = [];
    const laterOf = ({ refusalLifts }: RoundSettings): string => LATER.filter((l) => refusalLifts.offers(l)).map((l) => LETTER[l] ?? (l === I ? "I" : "?")).join("") || "-";
    const lower = (round: RoundSettings): LowerResult => {
      for (const l of how.asks ?? []) round.refusalLifts.takes(l as Lift);
      const on = laterOf(round);
      const index = round.refusalLifts.offers(INDEX);
      ran.push(`${on}${index ? " forms" : ""}`);
      return { module: how.builds?.(on, index) === true ? fibModule : null, diagnostics: [{ code: on }] } as unknown as LowerResult;
    };
    const step: AllSteps = {
      first: (round) => {
        for (const l of how.inStep ?? []) round.refusalLifts.takes(l);
        const on = laterOf(round);
        ran.push(`${on} step`);
        return { built: how.step?.(on) === true ? { module: fibModule, diagnostics: [] } as unknown as LowerResult : null, hint: null, lost: false, later: null };
      },
      later: () => null,
    };
    const r = lowerInRounds(NO_FILES, how.lastStep === false ? { lastStep: false } : {}, () => false, lower, step);
    return { ran, built: r.module === null ? null : ran.at(-1)! };
  };

  test("the new forms and the step come before every later lift", () => {
    const asks = [INDEX, S];
    // Either could build it.
    expect(lowerings({ asks, builds: (on, index) => index || on === "S" })).toEqual({ ran: ["-", "- forms"], built: "- forms" });
    expect(lowerings({ asks, step: () => true, builds: (on) => on === "S" })).toEqual({ ran: ["-", "- forms", "- step"], built: "- step" });
    expect(lowerings({ asks, builds: (on) => on === "S" })).toEqual({ ran: ["-", "- forms", "- step", "- step", "S"], built: "S" });
  });

  test("a form and a later lift that are both needed are on together, and so are the step and one", () => {
    expect(lowerings({ asks: [INDEX, S], builds: (on, index) => index && on === "S" }).built).toBe("S forms");
    expect(lowerings({ asks: [S], step: (on) => on === "S" })).toEqual({ ran: ["-", "- step", "S", "S step"], built: "S step" });
    // Asked for only by the step's lowerings.
    expect(lowerings({ inStep: [I], step: (on) => on === "I" })).toEqual({ ran: ["-", "- step", "I", "I step"], built: "I step" });
  });

  test("where the step has to wait, there is no further walk", () => {
    expect(lowerings({ asks: [S], builds: (on) => on === "S", lastStep: false })).toEqual({ ran: ["-"], built: null });
  });

  test("the numbers of a later walk's rounds go on after the first's", () => {
    const from = (fromRound: number): string[] => {
      const ran: string[] = [];
      lowerInRounds(NO_FILES, { fromRound }, () => false, (round) => {
        ran.push(`${LATER.filter((l) => round.refusalLifts.offers(l)).length} ${round.refusalLifts.offers(INDEX)} ${round.ownModules.on}`);
        round.ownModules.found = true;
        return { module: null, diagnostics: [] } as unknown as LowerResult;
      });
      return ran;
    };
    const walk = ROUNDS.length + 1;
    expect(from(7)).toEqual(["0 true false", "0 true true"]);
    expect(from(walk + 7)).toEqual(["1 true false", "1 true true"]);
    expect(from(3 * walk + 8)).toEqual(["2 true true"]);
  });
});
