/* The rounds a refused program is lowered in (frontend/lowering/
 * lowering-rounds.ts), over lowerings made up here. What they do to real
 * programs: wasm-lowering-rounds.test.ts. */
import { describe, expect, test } from "vitest";
import { addedModuleRuns, addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { LATER, lowerInRounds, type Round, ROUNDS, type RunRound, type Switch, type RoundSettings, type Tried, tryRounds, tryWalks } from "../src/frontend/lowering/lowering-rounds.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { type Lift, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

const T = "types of own modules";
const F = "field of the records left";
const G = "getter for a method";
const S = "search for a dynamic value";
const K = "keys of a spread in a map slot";
const P = "map result that fills a tuple";
const I = "run-time key in a record of fixed fields";
const C = "list of Sets or Maps";
const V = "loop over Sets and Maps of different types";
const W = "merges and null tests beside a copy";
const R = "spread push that only reads";
const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [S]: "S", [K]: "K", [P]: "P", [I]: "I", [C]: "C", [V]: "V", [W]: "W", [R]: "R", newer: "N", newest: "M" };
const nameOf = (on: readonly Switch[]): string => on.map((s) => LETTER[s]).join("") || "-";

test("the rounds: none is added, and none moves", () => {
  expect(ROUNDS).toEqual([[], [F], [T], [T, F], [F, G], [T, F, G]]);
  expect(LATER).toEqual([S, "type inside a NoInfer", K, P, I, C, V, W, R]);
});
/** The list with a further lift, or two. */
const AT = { file: "main.ts", start: 0, end: 1 };
const NEWER: readonly Round[] = [...ROUNDS, [F, G, "newer" as Switch], [T, F, G, "newer" as Switch]];
const NEWEST: readonly Round[] = [...NEWER, [F, G, "newer" as Switch, "newest" as Switch], [T, F, G, "newer" as Switch, "newest" as Switch]];

/** How a round ends: refused with these codes, or as said. "stops" is the early
 * stop, where the round may. */
type End = readonly string[] | "builds" | "throws" | "stops";
interface Made {
  /** The switches a round asks for; one it has is not noted. Default: all. */
  asks?: readonly string[] | ((round: string) => readonly string[]);
  /** By round; the others are refused with their own name. */
  ends?: Record<string, End>;
  from?: number;
  rounds?: readonly Round[];
  /** Built with --dynamic. */
  noTypes?: boolean;
}

function made(how: Made): { ran: string[]; tried: Tried } {
  const ran: string[] = [];
  const run: RunRound = (on, mayStop) => {
    const name = nameOf(on);
    ran.push(name);
    const end = how.ends?.[name] ?? [name];
    if (end === "throws") throw new Error(`died in ${name}`);
    if (end === "stops" && mayStop) throw new RefusedWithoutThem();
    const asks = typeof how.asks === "function" ? how.asks(name) : (how.asks ?? [T, F, G]);
    const diagnostics = end === "builds" ? [] : (end === "stops" ? [name] : end).map((code) => ({ code }));
    return { result: { module: end === "builds" ? fibModule : null, diagnostics } as unknown as LowerResult, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]) };
  };
  return { ran, tried: tryRounds(how.rounds ?? ROUNDS, how.from ?? 1, run, how.noTypes) };
}
const ranFor = (how: Made): string[] => made(how).ran;
const codes = (r: LowerResult): string[] => r.diagnostics.map((d) => d.code);
/** What a program refused in every round says, or throws. */
function said(how: Made): string[] | string {
  const { tried } = made(how);
  expect(tried.built).toBeNull();
  try {
    return codes(tried.refusal());
  } catch (e) {
    return (e as Error).message;
  }
}

describe("which rounds run", () => {
  test("in the order of the list, until one gives a module", () => {
    const order = ["-", "F", "T", "TF", "FG", "TFG"];
    expect(ranFor({})).toEqual(order);
    for (const [i, name] of order.entries()) {
      // Every later one would give a module too.
      const { ran, tried } = made({ ends: Object.fromEntries(order.slice(i).map((n) => [n, "builds"])) });
      expect([ran, tried.built?.module]).toEqual([order.slice(0, i + 1), fibModule]);
      expect(ran.at(-1)).toBe(name);
    }
  });

  test("a round is left out where one before it, refused, was asked for nothing it adds", () => {
    expect(ranFor({ asks: [] })).toEqual(["-"]);
    expect(ranFor({ asks: [F] })).toEqual(["-", "F"]);
    expect(ranFor({ asks: [T] })).toEqual(["-", "T"]);
    expect(ranFor({ asks: [G] })).toEqual(["-", "FG"]);
    expect(ranFor({ asks: [T, F] })).toEqual(["-", "F", "T", "TF"]);
    expect(ranFor({ asks: [F, G] })).toEqual(["-", "F", "FG"]);
    expect(ranFor({ asks: [T, G] })).toEqual(["-", "T", "FG", "TFG"]);
  });

  test("what was asked for is kept for each round apart", () => {
    // Code that only the lift compiles holds the type, or the other way round.
    expect(ranFor({ asks: (r) => (r === "-" ? [F] : r === "F" ? [T] : []) })).toEqual(["-", "F", "TF"]);
    expect(ranFor({ asks: (r) => (r === "-" ? [T] : r === "T" ? [F] : []) })).toEqual(["-", "T", "TF"]);
    // Asked for without the types, and no longer with them.
    expect(ranFor({ asks: (r) => (r.includes("T") ? [] : [T, F, G]) })).toEqual(["-", "F", "T", "FG"]);
    // The getter is met only with the types, or only in code that the lift compiles.
    expect(ranFor({ asks: (r) => (r === "-" ? [T] : r === "T" ? [G] : []) })).toEqual(["-", "T", "TFG"]);
    expect(ranFor({ asks: (r) => (r === "-" ? [F] : r === "F" ? [G] : []) })).toEqual(["-", "F", "FG"]);
  });

  test("one that threw or holds an internal error has no other left out", () => {
    const first = (r: string): string[] => (r === "-" ? [F] : []);
    expect(ranFor({ asks: first })).toEqual(["-", "F"]);
    expect(ranFor({ asks: first, ends: { F: "throws" } })).toEqual(["-", "F", "TF", "FG"]);
    expect(ranFor({ asks: first, ends: { F: ["SC2001", "SC9001"] } })).toEqual(["-", "F", "TF", "FG"]);
    expect(ranFor({ asks: first, ends: { F: "throws", TF: ["SC9001"] } })).toEqual(["-", "F", "TF", "FG"]);
    expect(ranFor({ asks: first, ends: { F: "throws", TF: ["SC9001"], FG: "throws" } })).toEqual(["-", "F", "TF", "FG", "TFG"]);
    // The first proves nothing, so the types alone are tried; the lift's round settles the two last.
    expect(ranFor({ asks: [], ends: { "-": ["SC9001"] } })).toEqual(["-", "F", "T"]);
    expect(made({ asks: first, ends: { F: "throws", TF: "builds" } }).tried.built?.module).toBe(fibModule);
  });

  test("a stop of the first round settles those without the types, and nothing about the others", () => {
    expect(ranFor({ asks: [], ends: { "-": "stops" } })).toEqual(["-", "T"]);
    expect(ranFor({ ends: { "-": "stops" } })).toEqual(["-", "T", "TF", "TFG"]);
    expect(ranFor({ ends: { "-": "stops", T: "throws", TF: "builds" } })).toEqual(["-", "T", "TF"]);
  });

  test("two more rounds at the end take a further lift", () => {
    const rounds = NEWER;
    expect(ranFor({ rounds })).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
    expect(ranFor({ rounds, asks: ["newer"] })).toEqual(["-", "FGN"]);
    expect(said({ rounds, asks: ["newer"] })).toEqual(["FGN"]);
    expect(ranFor({ rounds, asks: [T, "newer"] })).toEqual(["-", "T", "FGN", "TFGN"]);
    expect(said({ rounds, asks: [T, "newer"] })).toEqual(["TFGN"]);
  });
});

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
function walked(how: Walks): { ran: string[]; sets: (readonly Switch[])[]; tried: Tried } {
  const ran: string[] = [];
  const sets: (readonly Switch[])[] = [];
  const tried = tryWalks(ROUNDS, how.later ?? LIFTS, how.from ?? 1, (on, mayStop) => {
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
    return { result: { module, diagnostics } as unknown as LowerResult, asked: new Set([...needs, ...off(typeof how.asks === "function" ? how.asks(name) : how.asks)]) };
  });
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
    const places = sets.map((on) => ROUNDS.findIndex((r) => nameOf(r) === nameOf(on.filter((s) => !LIFTS.includes(s as Lift)))));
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

describe("what a program refused in every round says", () => {
  const OLD = [T, F];
  test("without a newer switch: as before there were rounds for one", () => {
    expect(said({ asks: [] })).toEqual(["-"]);
    expect(said({ asks: [F] })).toEqual(["F"]);
    expect(said({ asks: [T] })).toEqual(["T"]);
    expect(said({ asks: OLD })).toEqual(["TF"]);
    expect(said({ asks: OLD, ends: { TF: ["SC9001"] } })).toEqual(["SC9001"]);
    // An exception with the types leaves the refusal without them.
    expect(said({ asks: OLD, ends: { TF: "throws" } })).toEqual(["F"]);
    expect(said({ asks: OLD, ends: { T: "throws" } })).toEqual(["F"]);
    expect(said({ asks: [T], ends: { T: "throws" } })).toEqual(["-"]);
    // Only the lift's round asks for the types.
    expect(said({ asks: (r) => (r === "-" ? [F] : r === "F" ? [T] : []) })).toEqual(["TF"]);
  });

  test("an exception without the types goes out: the first round's at once, the lift's once all are refused", () => {
    expect(() => made({ ends: { "-": "throws" } })).toThrow("died in -");
    expect(said({ asks: OLD, ends: { F: "throws" } })).toBe("died in F");
    // Asking for a newer lift does not hide it.
    expect(said({ ends: { F: "throws" } })).toBe("died in F");
    // It ran only because the first proved nothing.
    expect(said({ asks: [], ends: { "-": ["SC9001"], F: "throws" } })).toEqual(["SC9001"]);
  });

  test("with a newer lift asked for: as its round with the types if they were asked for too, else as the one without", () => {
    expect(said({})).toEqual(["TFG"]);
    expect(said({ ends: { "-": "stops" } })).toEqual(["TFG"]);
    expect(said({ asks: [G] })).toEqual(["FG"]);
    expect(said({ asks: [F, G] })).toEqual(["FG"]);
    // The getter is met only with the types.
    expect(said({ asks: (r) => (r === "-" ? [T] : r === "T" ? [G] : []) })).toEqual(["TFG"]);
  });

  test("one of them that broke is not heard", () => {
    expect(said({ ends: { TFG: "throws" } })).toEqual(["FG"]);
    expect(said({ ends: { TFG: ["TFG", "SC9001"] } })).toEqual(["FG"]);
    expect(said({ ends: { FG: "throws" } })).toEqual(["TFG"]);
    // The one with the types ran only because the other proved nothing.
    expect(said({ asks: [G], ends: { FG: ["SC9001"] } })).toEqual(["-"]);
    expect(said({ ends: { FG: "throws", TFG: "throws" } })).toEqual(["TF"]);
    expect(said({ asks: [], ends: { "-": ["SC9001"], F: ["SC9001"], T: ["SC9001"], TF: ["SC9001"] } })).toEqual(["SC9001"]);
  });

  test("after a stop the first round runs to its end only where no round with the types can speak", () => {
    const one = made({ asks: OLD, ends: { "-": "stops" } });
    expect([codes(one.tried.refusal()), one.ran]).toEqual([["TF"], ["-", "T", "TF"]]);
    const two = made({ asks: OLD, ends: { "-": "stops", T: "throws", TF: "throws", TFG: "throws" } });
    // Until it is asked, nothing has run again: a caller can go on from here.
    expect(two.ran).toEqual(["-", "T", "TF", "TFG"]);
    expect(codes(two.tried.refusal())).toEqual(["F"]);
    expect(two.ran.slice(4)).toEqual(["-", "F"]);
  });

  test("the last round that ran to its end is there for a caller to go on from", () => {
    const last = (how: Made): unknown => {
      const l = made(how).tried.last;
      return l && [nameOf(l.on), codes(l.result), [...l.asked]];
    };
    expect(last({})).toEqual(["TFG", ["TFG"], []]);
    expect(last({ asks: [T, F], ends: { TF: "throws", TFG: "throws" } })).toEqual(["T", ["T"], [F]]);
    // One past the last round: none runs.
    const past = made({ from: ROUNDS.length + 1 });
    expect([past.ran, past.tried.built, past.tried.last]).toEqual([[], null, null]);
  });
});

test("a module says where to go on if it fails after the lowering, and what the program is refused with", () => {
  const built = (how: Made): unknown[] => {
    const { ran, tried } = made(how);
    const b = tried.built!;
    expect(b.module).toBe(fibModule);
    return [ran.at(-1), b.nextRound, b.refusedBefore?.map((d) => d.code)];
  };
  // The failure of a module of the oldest four is the program's.
  for (const old of ["-", "F", "T", "TF"]) expect(built({ ends: { [old]: "builds" } })).toEqual([old, undefined, undefined]);
  expect(built({ ends: { "-": "stops", T: "builds" } })).toEqual(["T", undefined, undefined]);
  // Of the getter's two, the first may leave the second, which leaves none.
  expect(built({ ends: { FG: "builds" } })).toEqual(["FG", 6, ["TF"]]);
  expect(built({ ends: { FG: "builds" }, asks: [F, G] })).toEqual(["FG", 7, ["F"]]);
  expect(built({ ends: { TFG: "builds" } })).toEqual(["TFG", 7, ["FG"]]);
  expect(built({ ends: { FG: "builds" }, noTypes: true })).toEqual(["FG", 7, ["F"]]);
  // A round that would fail as this one is left out.
  expect(built({ rounds: NEWEST, ends: { FG: "builds" }, asks: [F, G, "newer"] })).toEqual(["FG", 7, ["F"]]);
  expect(built({ rounds: NEWEST, ends: { FG: "builds" }, asks: [F, G, "newest"] })).toEqual(["FG", 9, ["F"]]);
  expect(built({ rounds: NEWEST, ends: { TFG: "builds" } })).toEqual(["TFG", 11, ["FG"]]);
  // The lift's exception is no refusal.
  expect(built({ ends: { F: "throws", FG: "builds" } })).toEqual(["FG", 6, undefined]);
  // From a later round on.
  expect(built({ rounds: NEWEST, from: 7, ends: { FGN: "builds", "-": "builds" }, asks: ["newest"] })).toEqual(["FGN", 9, undefined]);
});

test("what the second round throws is never heard where a later round gives a module", () => {
  /** Through the whole of it: the module's round, or what is thrown. */
  const outcome = (ends: Record<string, End>, asks: readonly Switch[]): unknown => {
    const lower = ({ ownModules, refusalLifts }: RoundSettings): LowerResult => {
      for (const lift of [F, G] as const) if (asks.includes(lift)) refusalLifts.takes(lift);
      ownModules.found = asks.includes(T);
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G] as const).filter((l) => refusalLifts.lifted(l))] as Round);
      if (ends[name] === "throws") throw new Error(`died in ${name}`);
      return { module: ends[name] === "builds" ? fibModule : null, diagnostics: [{ code: name, loc: AT }] } as unknown as LowerResult;
    };
    try {
      const r = lowerInRounds({} as ts.Program, {}, () => false, lower);
      return [r.module === null ? "refused" : "built", ...codes(r), r.refusedBefore];
    } catch (e) {
      return (e as Error).message;
    }
  };
  // Both of the getter's, with a refusal by the other or not; should the
  // module fail later, it says so itself (refusedBefore).
  expect(outcome({ F: "throws", FG: "builds" }, [T, F, G])).toEqual(["built", "FG", undefined]);
  expect(outcome({ F: "throws", TFG: "builds" }, [T, F, G])).toEqual(["built", "TFG", undefined]);
  expect(outcome({ F: "throws", FG: "throws", TFG: "builds" }, [T, F, G])).toEqual(["built", "TFG", undefined]);
  expect(outcome({ F: "throws", T: "builds" }, [T, F, G])).toEqual(["built", "T", undefined]);
  // Every round refused: as before there were rounds for the getter, the types asked for or not.
  for (const asks of [[F], [T, F], [F, G], [T, F, G]]) expect(outcome({ F: "throws" }, asks as Switch[])).toBe("died in F");
});

describe("with --dynamic no round has the types", () => {
  test("whatever the others came to", () => {
    const broken: End = ["SC9001"];
    const dyn = (how: Made): unknown[] => [ranFor({ ...how, noTypes: true }), said({ ...how, noTypes: true })];
    expect(dyn({})).toEqual([["-", "F", "FG"], ["FG"]]);
    expect(dyn({ asks: [] })).toEqual([["-"], ["-"]]);
    expect(dyn({ asks: [T] })).toEqual([["-"], ["-"]]);
    expect(dyn({ asks: [], ends: { "-": broken } })).toEqual([["-", "F"], ["SC9001"]]);
    expect(dyn({ ends: { "-": broken, F: broken, FG: broken } })).toEqual([["-", "F", "FG"], ["SC9001"]]);
    expect(dyn({ ends: { F: broken } })).toEqual([["-", "F", "FG"], ["FG"]]);
    expect(dyn({ ends: { F: "throws" } })).toEqual([["-", "F", "FG"], "died in F"]);
    expect(dyn({ ends: { FG: "throws" } })).toEqual([["-", "F", "FG"], ["F"]]);
    expect(made({ ends: { F: "throws", FG: "builds" }, noTypes: true }).tried.built?.module).toBe(fibModule);
  });

  /** The rounds of a program whose lowerings ask for all but the newest lift and end as said. */
  const lowerings = (dynamic: boolean, ends: Record<string, "throws" | "SC9001">): string[] => {
    const ran: string[] = [];
    const lower = ({ ownModules, refusalLifts }: RoundSettings): LowerResult => {
      const has = (lift: Lift): boolean => refusalLifts.takes(lift);
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G, S] as const).filter(has)] as Round);
      ran.push(name);
      if (ends[name] === "throws") throw new Error("a test's");
      return { module: null, diagnostics: [{ code: ends[name] ?? "SC1090", loc: AT }] } as unknown as LowerResult;
    };
    try {
      lowerInRounds({} as ts.Program, { dynamic }, () => false, lower);
    } catch {
      // What it says is not asked here.
    }
    return ran;
  };
  test("as the lowering of a program is given them", () => {
    expect(lowerings(true, {})).toEqual(["-", "F", "FG", "S", "FS", "FGS"]);
    for (const end of ["throws", "SC9001"] as const) {
      expect(lowerings(true, { F: end })).toEqual(["-", "F", "FG", "S", "FS", "FGS"]);
      expect(lowerings(true, { F: end, FG: end })).toEqual(["-", "F", "FG", "S", "FS", "FGS"]);
      // Without --dynamic they come on after it.
      expect(lowerings(false, { F: end })).toEqual(["-", "F", "TF", "FG", "S", "FS", "FGS"]);
    }
    expect(lowerings(true, { "-": "SC9001" })).toEqual(["-", "F", "FG", "S", "FS", "FGS"]);
  });
});

test("the host functions are those of the round that is kept, and each starts without any", () => {
  const names = (ends: Record<string, End>): string[] => {
    const used = new Map<string, { module: string; name: string }>();
    setLibHost({ used } as unknown as LibHostState);
    try {
      const tried = tryRounds(ROUNDS, 1, (on, mayStop) => {
        const name = nameOf(on);
        expect([...used.keys()]).toEqual([]);
        used.set(name, { module: "m", name });
        const end = ends[name];
        if (end === "throws") throw new Error("died");
        if (end === "stops" && mayStop) throw new RefusedWithoutThem();
        return { result: { module: end === "builds" ? fibModule : null, diagnostics: [] } as unknown as LowerResult, asked: new Set<Switch>([T, F, G]) };
      });
      expect(tried.built).not.toBeNull();
      return [...used.keys()];
    } finally {
      setLibHost(null);
    }
  };
  expect(names({ "-": "builds" })).toEqual(["-"]);
  expect(names({ F: "throws", TF: "builds" })).toEqual(["TF"]);
  expect(names({ FG: "builds" })).toEqual(["FG"]);
  expect(names({ TFG: "builds" })).toEqual(["TFG"]);
  // What it is refused with without the module takes rounds of its own here.
  expect(names({ "-": "stops", T: "throws", TF: "throws", TFG: "builds" })).toEqual(["TFG"]);
});

test("asking whether a refusal is lifted does not say its use was met", () => {
  const lifts = new RefusalLifts([F]);
  expect([lifts.lifted(F), lifts.takes(F), lifts.lifted(G), [...lifts.asked]]).toEqual([true, true, false, []]);
  expect([lifts.takes(G), [...lifts.asked]]).toEqual([false, [G]]);
});

describe("a build that fails after the lowering", () => {
  const says = (ok: boolean, what: string): CompileResult => ({ ok, what, diagnostics: [] }) as unknown as CompileResult;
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
    const crossing = building(2, 9, { crossed: true });
    expect((await crossing.result).ok).toBe(false);
    expect(crossing.tried).toEqual([undefined, undefined, 3, 3, 4, 4, 5, 5, 6, 6]);
  });

  test("not where the module names no round", async () => {
    const one = building(1, 5);
    expect(await one.result).toEqual(says(false, "1"));
    expect(one.tried).toEqual([undefined]);
    await expect(building(1, 5, { throws: true }).result).rejects.toThrow("failed 1");
  });

  test("none builds: the first failure, or for a newer round's the refusal without it", async () => {
    expect(await building(2, 9).result).toEqual(says(false, "2"));
    await expect(building(3, 9, { throws: true }).result).rejects.toThrow("failed 3");
    const refused = { ok: false, diagnostics: REFUSED, sourceTexts: new Map() };
    expect(await building(5, 9).result).toEqual(refused);
    expect(await building(5, 9, { throws: true }).result).toEqual(refused);
  });

  test("lists under a tuple type: one more build with them, only where one was met and nothing else builds", async () => {
    /** The first round has a module; with the lists off the one of round 2
     * builds if `off`, with them on the one of round 3 if `on`. */
    const run = async (how: { met: boolean; off?: boolean; on?: boolean; throws?: boolean }) => {
      const tried: string[] = [];
      const result = await buildProgram(async (added) => {
        const { fromRound, tupleLists } = addedOptions(added);
        const round = fromRound ?? 1;
        tried.push(`${tupleLists.on ? "on" : "off"} ${round}`);
        if (how.met && !tupleLists.on && round === 1) tupleLists.asked = true;
        if (how.throws === true && !tupleLists.on) throw new Error("failed off");
        noteAdded(added, { nextRound: round < 3 ? round + 1 : ROUNDS.length + 1 } as unknown as LowerResult, () => new Map());
        return says(tupleLists.on ? how.on === true && round === 3 : how.off === true && round === 2, tried.at(-1)!);
      }).catch((e: unknown) => (e as Error).message);
      return { tried, result };
    };
    const off = ["off 1", "off 2", "off 3"];
    const on = ["on 1", "on 2", "on 3"];
    expect(await run({ met: true, off: true, on: true })).toEqual({ tried: ["off 1", "off 2"], result: says(true, "off 2") });
    expect(await run({ met: false, on: true })).toEqual({ tried: off, result: says(false, "off 1") });
    expect(await run({ met: true, on: true })).toEqual({ tried: [...off, ...on], result: says(true, "on 3") });
    expect(await run({ met: true, on: true, throws: true })).toEqual({ tried: ["off 1", ...on], result: says(true, "on 3") });
    // Neither builds: what the first said.
    expect(await run({ met: true })).toEqual({ tried: [...off, ...on], result: says(false, "off 1") });
    expect(await run({ met: true, throws: true })).toEqual({ tried: ["off 1", ...on], result: "failed off" });
  });

  test("the build with the lists: what it gives must load, and it comes after the one without the newest lift", async () => {
    const loads = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);
    /** Without the lists a later lift gives a module that no engine takes, and
     * without that lift the program is refused; with them the module is `bytes`. */
    const run = async (bytes: Uint8Array) => {
      const tried: string[] = [];
      const result = await buildProgram(async (added) => {
        const { laterLifts, tupleLists } = addedOptions(added);
        tried.push(`${tupleLists.on ? "on" : "off"} ${laterLifts ?? "all"}`);
        if (!tupleLists.on) tupleLists.asked = true;
        const lifted = !tupleLists.on && laterLifts === undefined;
        noteAdded(added, (lifted ? { lift: { older: 1, driverSays: false } } : {}) as unknown as LowerResult, () => new Map());
        if (!tupleLists.on && !lifted) return says(false, "refused");
        return says(addedModuleRuns(added, tupleLists.on ? bytes : Uint8Array.of(1)), tried.at(-1)!);
      });
      return { tried, result };
    };
    const tried = ["off all", "off 1", "on all"];
    expect(await run(loads)).toEqual({ tried, result: says(true, "on all") });
    expect(await run(Uint8Array.of(1))).toEqual({ tried, result: says(false, "refused") });
  });
});
