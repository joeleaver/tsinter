/* The rounds a refused program is lowered in (frontend/lowering/
 * lowering-rounds.ts), over lowerings made up here. What they do to real
 * programs: wasm-lowering-rounds.test.ts. */
import { describe, expect, test, vi } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { NotFinal, RefusedForSure, type SkipRefused } from "../src/frontend/lowering/final-refusal.js";
import type { FamilyChoice } from "../src/frontend/lowering/record-family-choice.js";
import { lowerInRounds, type Round, ROUNDS, type RunRound, type Switch, type RoundSettings, stepAfter, type Tried, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { type Lift, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

const T = "types of own modules";
const F = "field of the records left";
const G = "getter for a method";
const X = "types of modules that a file implements";
const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [X]: "X", newer: "N", newest: "M" };
const nameOf = (on: Round): string => on.map((s) => LETTER[s]).join("") || "-";

test("the rounds: a new lift appends two, without the types and with them, and none moves", () => {
  expect(ROUNDS).toEqual([[], [F], [T], [T, F], [F, G], [T, F, G], [F, G, X], [T, F, G, X]]);
});
/** The list with a further lift, or two. */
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
  /** The rounds that come to a constant they never compile
   * (lowering/final-refusal.ts): all, or these. */
  final?: "all" | readonly string[];
  skip?: SkipRefused;
  /** The program has no module that a file of its own implements. */
  noFiles?: boolean | ((ran: readonly string[]) => boolean);
}

function made(how: Made, ran: string[] = []): { ran: string[]; tried: Tried } {
  const run: RunRound = (on, mayStop) => {
    const name = nameOf(on);
    ran.push(name);
    const end = how.ends?.[name] ?? [name];
    const final = how.final === "all" || how.final?.includes(name) === true;
    if (final && mayStop === "for sure") {
      ran[ran.length - 1] = `(${name})`;
      throw new RefusedForSure();
    }
    if (end === "throws") throw new Error(`died in ${name}`);
    if (end === "stops" && mayStop === "without the types") throw new RefusedWithoutThem();
    const asks = typeof how.asks === "function" ? how.asks(name) : (how.asks ?? [T, F, G]);
    const diagnostics = end === "builds" ? [] : (end === "stops" ? [name] : end).map((code) => ({ code }));
    return { result: { module: end === "builds" ? fibModule : null, diagnostics } as unknown as LowerResult, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]), final };
  };
  return { ran, tried: tryRounds(how.rounds ?? ROUNDS, how.from ?? 1, run, how.noTypes, () => (typeof how.noFiles === "function" ? how.noFiles(ran) : how.noFiles === true), how.skip ?? "on") };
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
    expect(ranFor({ asks: first, ends: { F: "throws", TF: ["SC9001"], FG: "throws" } })).toEqual(["-", "F", "TF", "FG", "TFG", "FGX"]);
    // The first proves nothing, so the types alone are tried; the lift's round settles the two last.
    expect(ranFor({ asks: [], ends: { "-": ["SC9001"] } })).toEqual(["-", "F", "T"]);
    expect(made({ asks: first, ends: { F: "throws", TF: "builds" } }).tried.built?.module).toBe(fibModule);
  });

  test("a stop of the first round settles those without the types, and nothing about the others", () => {
    expect(ranFor({ asks: [], ends: { "-": "stops" } })).toEqual(["-", "T"]);
    expect(ranFor({ ends: { "-": "stops" } })).toEqual(["-", "T", "TF", "TFG"]);
    expect(ranFor({ ends: { "-": "stops", T: "throws", TF: "builds" } })).toEqual(["-", "T", "TF"]);
  });

  test("the types of a module that a file implements come last, in rounds of their own", () => {
    expect(ranFor({ asks: [X] })).toEqual(["-", "FGX"]);
    expect(ranFor({ asks: [T, X] })).toEqual(["-", "T", "FGX", "TFGX"]);
    expect(ranFor({ asks: [T, F, G, X] })).toEqual(["-", "F", "T", "TF", "FG", "TFG", "FGX", "TFGX"]);
    // Whatever builds without them is the answer.
    expect(ranFor({ asks: [T, X], ends: { T: "builds", FGX: "builds", TFGX: "builds" } })).toEqual(["-", "T"]);
    // The first round's stop is for a type of the other kind.
    expect(ranFor({ asks: [T, X], ends: { "-": "stops" } })).toEqual(["-", "T", "TFGX"]);
    // With --dynamic neither.
    expect(ranFor({ asks: [T, X], noTypes: true })).toEqual(["-"]);
    expect(ranFor({ asks: [], noTypes: true, ends: { "-": ["SC9001"], F: "throws", FG: "throws" } })).toEqual(["-", "F", "FG"]);
    // A program without such a module has none, whatever threw.
    const none = made({ asks: [T, F, G], ends: { F: "throws", T: "throws", TF: "throws", FG: "throws", TFG: "throws" }, noFiles: true });
    expect(none.ran).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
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

  test("the same with the types of a module that a file implements", () => {
    expect(said({ asks: [X] })).toEqual(["FGX"]);
    expect(said({ asks: [T, X] })).toEqual(["TFGX"]);
    expect(said({ asks: [T, X], ends: { TFGX: "throws" } })).toEqual(["FGX"]);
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
    expect(two.ran).toEqual(["-", "T", "TF", "TFG", "TFGX"]);
    expect(codes(two.tried.refusal())).toEqual(["F"]);
    expect(two.ran.slice(5)).toEqual(["-", "F"]);
  });

  test("the last round that ran to its end is there for a caller to go on from", () => {
    const last = (how: Made): unknown => {
      const l = made(how).tried.last;
      return l && [nameOf(l.on), codes(l.result), [...l.asked]];
    };
    expect(last({})).toEqual(["TFG", ["TFG"], []]);
    expect(last({ asks: [T, F], ends: { TF: "throws", TFG: "throws", TFGX: "throws" } })).toEqual(["T", ["T"], [F]]);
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
  expect(built({ ends: { FG: "builds" }, asks: [F, G] })).toEqual(["FG", 9, ["F"]]);
  expect(built({ ends: { TFG: "builds" } })).toEqual(["TFG", 9, ["FG"]]);
  expect(built({ ends: { FG: "builds" }, noTypes: true })).toEqual(["FG", 9, ["F"]]);
  // A round that would fail as this one is left out.
  expect(built({ rounds: NEWEST, ends: { FG: "builds" }, asks: [F, G, "newer"] })).toEqual(["FG", 9, ["F"]]);
  expect(built({ rounds: NEWEST, ends: { FG: "builds" }, asks: [F, G, "newest"] })).toEqual(["FG", 11, ["F"]]);
  expect(built({ rounds: NEWEST, ends: { TFG: "builds" } })).toEqual(["TFG", 13, ["FG"]]);
  // The lift's exception is no refusal.
  expect(built({ ends: { F: "throws", FG: "builds" } })).toEqual(["FG", 6, undefined]);
  // From a later round on.
  expect(built({ rounds: NEWEST, from: 9, ends: { FGN: "builds", "-": "builds" }, asks: ["newest"] })).toEqual(["FGN", 11, undefined]);
});

test("what the second round throws is never heard where a later round gives a module", () => {
  /** Through the whole of it: the module's round, or what is thrown. */
  const outcome = (ends: Record<string, End>, asks: readonly Switch[]): unknown => {
    const lower = ({ ownModules, refusalLifts }: RoundSettings): LowerResult => {
      for (const lift of [F, G] as const) if (asks.includes(lift)) refusalLifts.takes(lift);
      ownModules.found = asks.includes(T);
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G] as const).filter((l) => refusalLifts.lifted(l))] as Round);
      if (ends[name] === "throws") throw new Error(`died in ${name}`);
      return { module: ends[name] === "builds" ? fibModule : null, diagnostics: [{ code: name }] } as unknown as LowerResult;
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

  /** The rounds of a program whose lowerings ask for both lifts and end as said. */
  const lowerings = (dynamic: boolean, ends: Record<string, "throws" | "SC9001">): string[] => {
    const ran: string[] = [];
    const lower = ({ ownModules, refusalLifts }: RoundSettings): LowerResult => {
      const has = (lift: Lift): boolean => refusalLifts.takes(lift);
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G] as const).filter(has)] as Round);
      ran.push(name);
      if (ends[name] === "throws") throw new Error("a test's");
      return { module: null, diagnostics: [{ code: ends[name] ?? "SC1090" }] } as unknown as LowerResult;
    };
    try {
      lowerInRounds({} as ts.Program, { dynamic }, () => false, lower);
    } catch {
      // What it says is not asked here.
    }
    return ran;
  };
  test("as the lowering of a program is given them", () => {
    expect(lowerings(true, {})).toEqual(["-", "F", "FG"]);
    for (const end of ["throws", "SC9001"] as const) {
      expect(lowerings(true, { F: end })).toEqual(["-", "F", "FG"]);
      expect(lowerings(true, { F: end, FG: end })).toEqual(["-", "F", "FG"]);
      // Without --dynamic they come on after it.
      expect(lowerings(false, { F: end })).toEqual(["-", "F", "TF", "FG"]);
    }
    expect(lowerings(true, { "-": "SC9001" })).toEqual(["-", "F", "FG"]);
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

describe("the step after the last round", () => {
  /** What the steps leave for later, by their round: it builds, throws, or is
   * refused. `asks`: what those lowerings ask for; `losses`: the values they lose. */
  interface Later { left?: Record<string, "builds" | "throws" | "refused">; asks?: readonly Switch[]; losses?: Record<string, string> }
  /** The rounds, then the steps, by the round each is made for and the one
   * whose refusal it goes by. `steps`: what a step does; else it is refused.
   * `asks`: what a step's own lowerings ask for. */
  const stepped = (how: Made, steps: Record<string, "builds" | "throws"> = {}, asks: readonly string[] = [], later: Later = {}): [string[], string | null] => {
    const { tried } = made(how);
    expect(tried.built).toBeNull();
    const ran: string[] = [];
    const { built } = stepAfter(ROUNDS, tried.ended, (on, as) => {
      const name = nameOf(on);
      ran.push(on === as.on ? name : `${name} by ${nameOf(as.on)}`);
      if (steps[name] === "throws") throw new Error(name);
      const module = { module: fibModule, diagnostics: [{ code: name }] } as unknown as LowerResult;
      const left = later.left?.[name] === undefined ? null : ({ of: name, loss: later.losses?.[name] ?? null } as unknown as FamilyChoice);
      return { built: steps[name] === "builds" ? module : null, hint: null, lost: false, later: left, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]) };
    }, (left, on, as) => {
      const name = nameOf(on);
      const { of } = left as unknown as { of: string };
      ran.push(`later ${name}${of === name ? "" : ` of ${of}`}${on === as.on ? "" : ` by ${nameOf(as.on)}`}`);
      if (later.left![name] === "throws") throw new Error(name);
      const module = { module: fibModule, diagnostics: [{ code: `later ${name}` }] } as unknown as LowerResult;
      return { built: later.left![name] === "builds" ? module : null, asked: new Set((later.asks ?? []).filter((s) => !on.includes(s))) };
    });
    return [ran, built === null ? null : codes(built)[0]!];
  };

  test("the rounds that ran, in their order, and the first module is the answer", () => {
    expect(stepped({})).toEqual([["-", "F", "T", "TF", "FG", "TFG"], null]);
    expect(stepped({ asks: [] })).toEqual([["-"], null]);
    expect(stepped({ asks: [F] })).toEqual([["-", "F"], null]);
    expect(stepped({}, { F: "builds", TFG: "builds" })).toEqual([["-", "F"], "F"]);
    expect(stepped({}, { "-": "throws", F: "builds" })).toEqual([["-", "F"], "F"]);
  });
  test("none for a round that was left out or threw", () => {
    expect(stepped({ ends: { "-": "stops" } })).toEqual([["T", "TF", "TFG"], null]);
    expect(stepped({ noTypes: true })).toEqual([["-", "F", "FG"], null]);
    expect(stepped({ ends: { F: "throws" } })).toEqual([["-", "T", "TF", "FG", "TFG"], null]);
  });
  test("a switch only its own lowerings ask for is tried, by the refusal there is", () => {
    expect(stepped({ asks: [] }, {}, [F])).toEqual([["-", "F by -"], null]);
    expect(stepped({ asks: [] }, { TF: "builds" }, [T, F])).toEqual([["-", "F by -", "T by -", "TF by -"], "TF"]);
  });

  test("what a step leaves for later comes after the steps of every round", () => {
    const left = { "-": "builds", F: "builds" } as const;
    expect(stepped({ asks: [F] }, {}, [], { left })).toEqual([["-", "F", "later -"], "later -"]);
    // A later round's step is the answer, though an earlier round's later one would build too.
    expect(stepped({ asks: [F] }, { F: "builds" }, [], { left })).toEqual([["-", "F"], "F"]);
    expect(stepped({ asks: [F] }, {}, [], { left: { "-": "refused", F: "builds" } })).toEqual([["-", "F", "later -", "later F"], "later F"]);
    expect(stepped({ asks: [F] }, {}, [], { left: { "-": "throws", F: "builds" } })).toEqual([["-", "F", "later -", "later F"], "later F"]);
    expect(stepped({ asks: [F] }, {}, [], { left: { F: "refused" } })).toEqual([["-", "F", "later F"], null]);
  });
  test("a round no step was made for is taken there if those lowerings ask for its switch", () => {
    expect(stepped({ asks: [] }, {}, [], { left: { "-": "refused", F: "builds" } })).toEqual([["-", "later -"], null]);
    expect(stepped({ asks: [] }, {}, [], { left: { "-": "refused", F: "builds" }, asks: [F] })).toEqual([["-", "later -", "later F of - by -"], "later F"]);
    // None is made for what threw in its own step.
    expect(stepped({ asks: [F] }, { "-": "throws" }, [], { left: { "-": "builds", F: "refused" } })).toEqual([["-", "F", "T by -", "later F"], null]);
  });

  test("of several values lost later, the first round's is told, each at its refusal", () => {
    const told = (losses: Record<string, string>, asks: readonly Switch[] = []): (string | undefined)[] => {
      const { tried } = made({ asks: [F] });
      const { hints } = stepAfter(ROUNDS, tried.ended, (on) => ({ built: null, hint: null, lost: false, later: { loss: losses[nameOf(on)] ?? null } as unknown as FamilyChoice, asked: new Set(asks.filter((s) => !on.includes(s))) }), () => ({ built: null, asked: new Set() }));
      return ROUNDS.slice(0, 4).map((_, i) => {
        const e = tried.ended(i);
        return e === undefined ? undefined : hints.get(e.result);
      });
    };
    const of = (...names: (string | undefined)[]): unknown => names;
    const at = (name: string): number => ROUNDS.slice(0, 4).findIndex((r) => nameOf(r) === name);
    const plain = told({ "-": "one", F: "two" });
    expect([plain[at("-")], plain[at("F")]]).toEqual(of("one", "two"));
    // "T" goes by the refusal of the first round: the first round's loss stays.
    expect(told({ "-": "one", T: "three" }, [T])[at("-")]).toBe("one");
    expect(told({ T: "three" }, [T])[at("-")]).toBe("three");
  });

  /** Through lowerInRounds: every round refused, and a step that answers. */
  const whole = (answer: { built: LowerResult | null; hint: string | null; lost?: boolean; later?: LowerResult | null; loss?: string }, options = {}): { r: LowerResult; steps: number; imports: string[] } => {
    const used = new Map<string, { module: string; name: string }>();
    setLibHost({ used } as unknown as LibHostState);
    let steps = 0;
    try {
      const r = lowerInRounds({} as ts.Program, options, () => false, ({ refusalLifts }) => {
        used.set("round", { module: "m", name: "round" });
        return { module: null, diagnostics: [{ code: refusalLifts.takes(F) ? "F" : "-", hint: "why" }] } as unknown as LowerResult;
      }, {
        first: (settings, as) => {
          // What the step asks for is not what the round asked for.
          expect([settings.refusalLifts.takes(G), as.refusalLifts.asked.has(G)]).toEqual([false, false]);
          expect([...used.keys()]).toEqual([]);
          used.set("step", { module: "m", name: "step" });
          const { later, loss } = answer;
          return steps++ === 0 ? { built: null, hint: null, lost: false, later: null } : { ...answer, lost: answer.lost ?? false, later: later === undefined ? null : ({ gives: later, loss: loss ?? null } as unknown as FamilyChoice) };
        },
        later: (left, settings, as) => {
          // What the step asks for is not what the round asked for.
          expect([settings.refusalLifts.takes(G), as.refusalLifts.asked.has(G)]).toEqual([false, false]);
          expect([...used.keys()]).toEqual([]);
          used.set("later", { module: "m", name: "later" });
          return (left as unknown as { gives: LowerResult | null }).gives;
        },
      });
      return { r, steps, imports: [...used.keys()] };
    } finally {
      setLibHost(null);
    }
  };
  const MODULE = { module: fibModule, diagnostics: [], refusedAs: [{ code: "own" }] } as unknown as LowerResult;
  test("its module says what the program is refused with, and leaves its own host functions", () => {
    const { r, steps, imports } = whole({ built: MODULE, hint: null });
    expect([r.module, r.refusedAs?.map((d) => d.code), r.nextRound, steps, imports]).toEqual([fibModule, ["F"], undefined, 2, ["step"]]);
    const last = whole({ built: null, hint: "lost", later: MODULE });
    expect([last.r.module, last.r.refusedAs?.map((d) => d.code), last.imports]).toEqual([fibModule, ["F"], ["later"]]);
  });
  test("refused there too, the program says what it says without the step, and its hint", () => {
    expect(whole({ built: null, hint: null }).r.diagnostics).toEqual([{ code: "F", hint: "why" }]);
    expect(whole({ built: null, hint: "lost" }).r.diagnostics).toEqual([{ code: "F", hint: "why; lost" }]);
    expect(whole({ built: null, hint: "lost", later: null }).r.diagnostics).toEqual([{ code: "F", hint: "why; lost" }]);
  });
  test("a value that only what is left for later loses is told, but no hint where that builds", () => {
    const hint = (answer: { hint: string | null; lost?: boolean; later: LowerResult | null }): unknown => {
      const { r } = whole({ built: null, loss: "later", ...answer });
      return r.module === null ? (r.diagnostics[0] as { hint?: string }).hint : r.refusedAs!.map((d) => d.hint);
    };
    expect(hint({ hint: null, later: null })).toBe("why; later");
    expect(hint({ hint: "a literal", later: null })).toBe("why; later");
    expect(hint({ hint: "first", lost: true, later: null })).toBe("why; first");
    expect(hint({ hint: "first", lost: true, later: MODULE })).toEqual(["why"]);
    expect(hint({ hint: null, later: MODULE })).toEqual(["why"]);
  });
  test("it is not made where a failed module is followed by the next round", () => {
    for (const fromRound of [2, ROUNDS.length, ROUNDS.length + 1]) {
      const { r, steps } = whole({ built: MODULE, hint: null }, { fromRound });
      expect([r.module, steps]).toEqual([null, 0]);
    }
    const { r, steps } = whole({ built: MODULE, hint: null }, { lastStep: false });
    expect([r.module, steps]).toEqual([null, 0]);
  });
});

describe("rounds put off at a constant they never compile", () => {
  /** The rounds and the steps in the order they are made, the step's answer,
   * and what the program refused in every round says. */
  const all = (how: Made, steps: Record<string, "builds" | "throws"> = {}, asks: readonly string[] = [], later: Record<string, "builds" | "refused"> = {}): { log: string[]; built: string | null; says: string[] | string } => {
    const log: string[] = [];
    const { tried } = made(how, log);
    let built = tried.built;
    if (built === null) {
      built = stepAfter(ROUNDS, tried.ended, (on, as) => {
        const name = nameOf(on);
        log.push(`step ${on === as.on ? name : `${name} by ${nameOf(as.on)}`}`);
        if (steps[name] === "throws") throw new Error(name);
        return { built: steps[name] === "builds" ? { module: fibModule, diagnostics: [{ code: name }] } as unknown as LowerResult : null, hint: null, lost: false, later: later[name] === undefined ? null : ({ loss: null } as unknown as FamilyChoice), asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]) };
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
    tryRounds(ROUNDS, 1, (on, mayStop) => {
      ran.push(`${nameOf(on)} ${mayStop}`);
      return { result: { module: null, diagnostics: [] } as unknown as LowerResult, asked: new Set([F]), final: true };
    });
    expect(ran).toEqual(["- without the types", "F null"]);
  });
  test("nor in a build that goes on from a later round", () => {
    expect(ranFor({ from: 2, final: "all", asks: [F, G] })).toEqual(["F", "T", "FG"]);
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
    expect(() => tryRounds(ROUNDS, 1, (on) => {
      if (nameOf(on) === "F") throw new NotFinal("a lowering");
      return { result: { module: null, diagnostics: [] } as unknown as LowerResult, asked: new Set([F]), final: false };
    }, false, () => false, "check")).toThrow(NotFinal);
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
    const names = ROUNDS.map(nameOf);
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
});

test("asking whether a refusal is lifted does not say its use was met", () => {
  const lifts = new RefusalLifts([F]);
  expect([lifts.lifted(F), lifts.takes(F), lifts.lifted(G), [...lifts.asked]]).toEqual([true, true, false, []]);
  expect([lifts.takes(G), [...lifts.asked]]).toEqual([false, [G]]);
});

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
    const crossing = building(2, 9, { crossed: true });
    expect((await crossing.result).ok).toBe(false);
    expect(crossing.tried).toEqual([undefined, undefined, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8]);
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
      const lowered = lowerInRounds({} as ts.Program, o, () => false, ({ ownModules, refusalLifts }) => {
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

  /** The real rounds of a program that the first refuses for good: "step" is
   * the module of its step. What each build lowered, and what came out. */
  const putOff = async (setting: SkipRefused, how: { module: "builds" | "fails" | "throws"; second?: "builds" }): Promise<{ log: string[]; result: CompileResult | string }> => {
    vi.stubEnv("TSINTER_SKIP_REFUSED", setting);
    const log: string[] = [];
    try {
      const result = await buildProgram(async (added) => {
        const lowered = lowerInRounds({} as ts.Program, addedOptions(added), () => true, ({ refusalLifts }) => {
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

  /** The four rounds with F, each started and left. */
  const left = Array.from({ length: 4 }, () => ["F", "left"]).flat();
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

  test("none builds: the first failure, or for a newer round's the refusal without it", async () => {
    expect(await building(2, 9).result).toEqual(says(false, "2"));
    await expect(building(3, 9, { throws: true }).result).rejects.toThrow("failed 3");
    const refused = { ok: false, diagnostics: REFUSED, sourceTexts: new Map() };
    expect(await building(5, 9).result).toEqual(refused);
    expect(await building(5, 9, { throws: true }).result).toEqual(refused);
  });
});
