/* The rounds of a program with phantom fields (GH #1166, frontend/lowering/
 * lowering-rounds.ts, PHANTOM FIELDS), over lowerings made up here. Real
 * programs: wasm-gh1166-phantom-fields.test.ts. */
import { describe, expect, test } from "vitest";
import { addedOptions, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerInRounds, roundsWith, stepAfter, type Switch } from "../src/frontend/lowering/lowering-rounds.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import { T, N, P, X, nameOf, NO_FILES, PHANTOMS, type Made, made, ranFor, codes, said } from "./made-up-rounds.js";

/** All rounds, those with the types of files' modules too. */
const WITH_PHANTOMS_AND_FILES = roundsWith([N, P]);

describe("the phantom fields", () => {
  const all = (how: Made): { ran: string[]; built: boolean; says: string[] } => {
    const { ran, tried } = made({ rounds: PHANTOMS, ...how });
    return { ran: ran.slice(ran.findIndex((r) => r.includes("N"))), built: tried.built !== null, says: tried.built === null ? codes(tried.refusal()) : [] };
  };
  test("are on only where a lowering before the round asked for them", () => {
    expect(all({ asks: [N] })).toEqual({ ran: ["FGN"], built: false, says: ["FGN"] });
    expect(all({ asks: [N, P], ends: { FGNP: "builds" } })).toEqual({ ran: ["FGNP"], built: true, says: [] });
    // The other form uncovers them.
    expect(all({ asks: (on) => (on === "FGN" ? [T, P] : [T, N]), ends: { TFGNP: "builds" } })).toEqual({ ran: ["FGN", "TFGNP"], built: true, says: [] });
    expect(all({ from: 8, asks: [P] }).ran).toEqual(["TFGN"]);
    expect(all({ from: 8, asks: [P], phantomsAsked: true }).ran[0]).toBe("TFGNP");
  });
  test("are left out again where no round builds with them", () => {
    expect(all({ asks: [T, N, P], ends: { FGN: "builds" } })).toEqual({ ran: ["FGNP", "TFGNP", "FGN"], built: true, says: [] });
    expect(all({ asks: [T, N, P] })).toEqual({ ran: ["FGNP", "TFGNP", "FGN", "TFGN"], built: false, says: ["TFGNP"] });
    // Nothing else was asked for: no lowering is repeated.
    expect(ranFor({ rounds: PHANTOMS, asks: [P] })).toEqual(["-", "FGNP"]);
    expect(said({ rounds: PHANTOMS, asks: [P] })).toEqual(["FGNP"]);
  });
  test("a module that the rule refuses is as if there were no such form", () => {
    expect(all({ asks: [T, N, P], ends: { FGNP: "ruled out", FGN: "builds" } })).toEqual({ ran: ["FGNP", "FGN"], built: true, says: [] });
    expect(all({ asks: [T, N, P], ends: { FGNP: "ruled out" } })).toEqual({ ran: ["FGNP", "FGN", "TFGN"], built: false, says: ["TFGN"] });
    expect(all({ asks: [T, N, P], ends: { TFGNP: "ruled out" } })).toEqual({ ran: ["FGNP", "TFGNP", "FGN", "TFGN"], built: false, says: ["TFGN"] });
    expect(said({ rounds: PHANTOMS, asks: [P], ends: { FGNP: "ruled out" } })).toEqual(["-"]);
  });
  test("a module with them, if it fails, goes on with them", () => {
    const added = { unions: { allowed: true }, defaults: { allowed: true }, rounds: { from: undefined, next: 0, older: false, phantoms: false, hadPhantoms: false, refused: null } } as unknown as Parameters<typeof noteAdded>[0];
    const { built } = made({ rounds: PHANTOMS, asks: [T, N, P], ends: { FGNP: "builds" } }).tried;
    expect(built).toMatchObject({ nextRound: 8, newForms: true, phantomFields: true });
    noteAdded(added, built!, () => new Map());
    expect(added.rounds).toMatchObject({ next: 8, phantoms: true });
    expect(addedOptions({ ...added, rounds: { ...added.rounds, hadPhantoms: true } })).toMatchObject({ phantomFields: true });
    expect(made({ rounds: PHANTOMS, asks: [N], ends: { FGN: "builds" } }).tried.built).not.toHaveProperty("phantomFields");
  });
});

describe("the phantom fields in the last step", () => {
  /** The steps made, all refused but those `ends` names. */
  const steps = (how: Made, ends: Record<string, "builds"> = {}, asksInStep: readonly Switch[] = []): string[] => {
    const { tried } = made({ rounds: PHANTOMS, ...how });
    const ran: string[] = [];
    stepAfter(tried.steps.on, tried.steps.ended, (on, as) => {
      ran.push(as.on === on ? nameOf(on) : `${nameOf(on)} by ${nameOf(as.on)}`);
      return { built: ends[nameOf(on)] === "builds" ? as.result : null, hint: null, lost: false, later: null, asked: new Set(asksInStep) };
    }, () => ({ built: null, asked: new Set() }));
    return ran;
  };
  test("each pair has them first, and then goes without", () => {
    expect(steps({ asks: [N, P] })).toEqual(["-", "FGNP", "FGN"]);
    expect(steps({ asks: [N, P] }, { FGNP: "builds" })).toEqual(["-", "FGNP"]);
    expect(steps({ asks: [N, P], rounds: WITH_PHANTOMS_AND_FILES })).toEqual(["-", "FGNP", "FGN"]);
  });
  test("nobody asked, or only a step", () => {
    expect(steps({ asks: [N] })).toEqual(["-", "FGN"]);
    expect(steps({ asks: [N] }, {}, [P])).toEqual(["-", "FGNP by FGN", "FGN"]);
  });
  test("none has them where the rule refused a module of a round", () => {
    expect(steps({ asks: [N, P], ends: { FGNP: "ruled out" } })).toEqual(["-", "FGN"]);
  });
  test("a pair without a module goes without them before the next pair", () => {
    const { ran } = made({ rounds: WITH_PHANTOMS_AND_FILES, asks: [T, N, P, X] });
    expect(ran.slice(ran.indexOf("FGNP"))).toEqual(["FGNP", "TFGNP", "FGN", "TFGN", "FGNPX", "TFGNPX", "FGNX", "TFGNX", "FGX", "TFGX"]);
  });
  test("ruled out in a step, the program says what it says without them", () => {
    const { tried } = made({ rounds: PHANTOMS, asks: [N, P] });
    expect([codes(tried.refusal()), codes(tried.refusal(true))]).toEqual([["FGNP"], ["FGN"]]);
  });
  /** Through lowerInRounds, the rule refusing what the step makes with them. */
  test("the rule is asked in the step too", () => {
    const ran: string[] = [];
    const r = lowerInRounds(NO_FILES, {}, () => false, ({ refusalLifts }) => {
      for (const lift of [N, P] as Lift[]) refusalLifts.takes(lift);
      return { module: null, diagnostics: [{ code: refusalLifts.offers(P) ? "with" : refusalLifts.offers(N) ? "without" : "-" }] } as unknown as LowerResult;
    }, {
      first: ({ refusalLifts }) => {
        ran.push(refusalLifts.offers(P) ? "with" : refusalLifts.offers(N) ? "without" : "-");
        if (refusalLifts.offers(P)) refusalLifts.ruledOut = true;
        return { built: null, hint: null, lost: false, later: null };
      },
      later: () => null,
    }, PHANTOMS);
    expect([ran, codes(r)]).toEqual([["-", "with", "without"], ["without"]]);
  });
});
