/* The rounds a refused program is lowered in (frontend/lowering/
 * lowering-rounds.ts), over lowerings made up here. What they do to real
 * programs: wasm-lowering-rounds.test.ts. */
import { describe, expect, test } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { lowerInRounds, type Round, ROUNDS, roundsWith, type RunRound, type Switch, type RoundSettings, type Tried, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { PhantomsRuledOut } from "../src/frontend/lowering/phantom-lift.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { type Lift, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

const T = "types of own modules";
const F = "field of the records left";
const G = "getter for a method";
/** New forms, made up. */
const N = "newer" as Lift;
const M = "newest" as Lift;
/** Those there are. */
const S = "spread of a converted list";
const I = "index record as fixed fields";
const B = "in beside a primitive";
const L = "module implemented by a file";
const C = "class instance as its structure";
const R = "read of a tested list";
const P = "phantom field";
const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [S]: "S", [I]: "I", [B]: "B", [L]: "L", [C]: "C", [R]: "R", [P]: "P", [N]: "N", [M]: "M" };
const nameOf = (on: Round): string => on.map((s) => LETTER[s]).join("") || "-";

/** A program without a file, so none that implements a module. */
const NO_FILES = { getSourceFiles: () => [] } as unknown as ts.Program;

/** The rounds before the new forms' pair. */
const DEVELOPS = roundsWith([]);
/** The list with one new form, and with two. */
const ONE = roundsWith([N]);
const TWO = roundsWith([N, M]);
/** With the phantom fields beside a form. */
const PHANTOMS = roundsWith([N, P]);

test("the rounds: six, and one more pair that all new forms share", () => {
  const six = [[], [F], [T], [T, F], [F, G], [T, F, G]];
  expect(ROUNDS).toEqual([...six, [F, G, S, I, B, L, C, R, P], [T, F, G, S, I, B, L, C, R, P]]);
  expect(DEVELOPS).toEqual(six);
  expect(ONE).toEqual([...six, [F, G, N], [T, F, G, N]]);
  expect(TWO).toEqual([...six, [F, G, N, M], [T, F, G, N, M]]);
});

/** How a round ends: refused with these codes, or as said. "stops" is the early
 * stop, where the round may. */
type End = readonly string[] | "builds" | "throws" | "stops" | "ruled out";
interface Made {
  /** The switches a round asks for; one it has is not noted. Default: all. */
  asks?: readonly string[] | ((round: string) => readonly string[]);
  /** By round; the others are refused with their own name. */
  ends?: Record<string, End>;
  from?: number;
  rounds?: readonly Round[];
  /** Built with --dynamic. */
  noTypes?: boolean;
  /** Without the new forms' pair. */
  noForms?: boolean;
  phantomsAsked?: boolean;
}

function made(how: Made): { ran: string[]; tried: Tried } {
  const ran: string[] = [];
  const run: RunRound = (on, mayStop) => {
    const name = nameOf(on);
    ran.push(name);
    const end = how.ends?.[name] ?? [name];
    if (end === "throws") throw new Error(`died in ${name}`);
    if (end === "ruled out") throw new PhantomsRuledOut();
    if (end === "stops" && mayStop) throw new RefusedWithoutThem();
    const asks = typeof how.asks === "function" ? how.asks(name) : (how.asks ?? [T, F, G]);
    const diagnostics = end === "builds" ? [] : (end === "stops" ? [name] : end).map((code) => ({ code }));
    return { result: { module: end === "builds" ? fibModule : null, diagnostics } as unknown as LowerResult, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]) };
  };
  return { ran, tried: tryRounds(how.rounds ?? DEVELOPS, how.from ?? 1, run, how.noTypes, how.noForms, how.phantomsAsked) };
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

  test("the spread, the index record, the `in`, the implemented module and the class at a structure have the last two", () => {
    const rounds = ROUNDS;
    expect(ranFor({ rounds })).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
    expect(ranFor({ rounds, asks: [S] })).toEqual(["-", "FGSIBLCR"]);
    expect(said({ rounds, asks: [S] })).toEqual(["FGSIBLCR"]);
    expect(ranFor({ rounds, asks: [T, S] })).toEqual(["-", "T", "FGSIBLCR", "TFGSIBLCR"]);
    expect(said({ rounds, asks: [T, S] })).toEqual(["TFGSIBLCR"]);
    expect(ranFor({ rounds, asks: [T, S], noTypes: true })).toEqual(["-", "FGSIBLCR"]);
    for (const form of [I, B, L, C]) {
      expect(ranFor({ rounds, asks: [form] })).toEqual(["-", "FGSIBLCR"]);
      expect(ranFor({ rounds, asks: [T, form] })).toEqual(["-", "T", "FGSIBLCR", "TFGSIBLCR"]);
    }
    // What an older round builds never meets it.
    const all = ["-", "F", "T", "TF", "FG", "TFG"];
    for (const name of all) expect(ranFor({ rounds, asks: [T, F, G, S, I, B, L, C, R], ends: { [name]: "builds" } }).at(-1)).toBe(name);
  });

  test("the new forms' pair comes last, for a program that asks for one of them", () => {
    const all = [T, F, G, N, M];
    for (const [rounds, pair] of [[ONE, "FGN"], [TWO, "FGNM"]] as const) {
      expect(ranFor({ rounds })).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
      expect(ranFor({ rounds, asks: all })).toEqual(["-", "F", "T", "TF", "FG", "TFG", pair, `T${pair}`]);
      expect(ranFor({ rounds, asks: all, noForms: true })).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
      expect(ranFor({ rounds, asks: all, noTypes: true })).toEqual(["-", "F", "FG", pair]);
      expect(ranFor({ rounds, asks: [N] })).toEqual(["-", pair]);
      expect(ranFor({ rounds, asks: [T, N] })).toEqual(["-", "T", pair, `T${pair}`]);
      expect(ranFor({ rounds, asks: [N], ends: { "-": "stops" } })).toEqual(["-", "T", `T${pair}`]);
    }
    // Either of two.
    expect(ranFor({ rounds: TWO, asks: [M] })).toEqual(["-", "FGNM"]);
  });

  test("from a later round on, no other pair than its own", () => {
    const from = (n: number, how: Made = {}): string[] => ranFor({ rounds: TWO, asks: [T, F, G, N, M], from: n, ...how });
    expect(from(5)).toEqual(["FG", "TFG"]);
    expect(from(6)).toEqual(["TFG"]);
    expect(from(6, { ends: { TFG: "throws" } })).toEqual(["TFG"]);
    expect(from(6, { ends: { TFG: ["SC9001"] } })).toEqual(["TFG"]);
    expect(from(7)).toEqual(["FGNM", "TFGNM"]);
    expect(from(8)).toEqual(["TFGNM"]);
    expect(from(9)).toEqual([]);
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

  test("with new forms that it did not ask for: as without them", () => {
    const asked = [[], [F], [T], [T, F], [G], [T, G], [F, G], [T, F, G]];
    const broken = [{}, { "-": "stops" }, { F: "throws" }, { FG: "throws" }, { TFG: "throws" }, { FG: ["SC9001"], TFG: ["SC9001"] }] as Record<string, End>[];
    for (const asks of asked) {
      for (const ends of broken) {
        for (const noTypes of [false, true]) {
          for (const rounds of [ONE, TWO]) expect(said({ rounds, asks, ends, noTypes })).toEqual(said({ asks, ends, noTypes }));
        }
      }
    }
    // What only the pair's rounds ask for is no word of the getter's.
    const late = (r: string): readonly string[] => (r === "-" ? [G] : r.includes("N") ? [T] : []);
    const ends: Record<string, End> = { "-": ["SC9001"], F: ["SC9001"], T: ["SC9001"], TF: ["SC9001"], FG: ["FG", "SC9001"] };
    expect(ranFor({ rounds: ONE, asks: late, ends })).toEqual(["-", "F", "T", "TF", "FG", "TFG", "FGN"]);
    expect(said({ asks: late, ends })).toEqual(["SC9001"]);
    expect(said({ rounds: ONE, asks: late, ends })).toEqual(["SC9001"]);
  });

  test("with a new form asked for: as the pair's round with the types if they were asked for too, else as the one without", () => {
    for (const [rounds, pair, forms] of [[ONE, "FGN", [[N]]], [TWO, "FGNM", [[N], [M], [N, M]]]] as const) {
      for (const form of forms) {
        const says = (more: readonly string[], how: Made = {}): string[] | string => said({ rounds, asks: [...more, ...form], ...how });
        for (const more of [[], [F], [G], [F, G]]) {
          expect(says(more)).toEqual([pair]);
          expect(says([T, ...more])).toEqual([`T${pair}`]);
          expect(says([T, ...more], { noTypes: true })).toEqual([pair]);
          // The stop asks for the types.
          expect(says(more, { ends: { "-": "stops" } })).toEqual([`T${pair}`]);
        }
        // One that broke is not heard, and then the getter's are.
        expect(says([T], { ends: { [`T${pair}`]: "throws" } })).toEqual([pair]);
        expect(says([T], { ends: { [pair]: "throws" } })).toEqual([`T${pair}`]);
        expect(says([T, G], { ends: { [pair]: "throws", [`T${pair}`]: ["SC9001"] } })).toEqual(["TFG"]);
        expect(says([], { ends: { [pair]: "throws" } })).toEqual(["-"]);
        // The lift's exception is heard as ever.
        expect(says([F], { ends: { F: "throws" } })).toBe("died in F");
      }
    }
    // Only another round's code meets it.
    expect(said({ rounds: TWO, asks: (r) => (r === "-" ? [G] : r === "FG" ? [M] : []) })).toEqual(["FGNM"]);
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
    const past = made({ from: DEVELOPS.length + 1 });
    expect([past.ran, past.tried.built, past.tried.last]).toEqual([[], null, null]);
  });
});

test("a module says where to go on if it fails after the lowering, and what the program is refused with", () => {
  const built = (how: Made): unknown[] => {
    const { ran, tried } = made(how);
    const b = tried.built!;
    expect(b.module).toBe(fibModule);
    return [ran.at(-1), b.nextRound, b.refusedBefore?.map((d) => d.code), ...(b.newForms === true ? ["new forms"] : [])];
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
  expect(built({ ends: { FG: "builds" }, asks: (r) => (r === "FG" ? [T] : [F, G]) })).toEqual(["FG", 6, ["F"]]);
  // The lift's exception is no refusal.
  expect(built({ ends: { F: "throws", FG: "builds" } })).toEqual(["FG", 6, undefined]);

  // With new forms asked for: no module of the six leads to their pair.
  const all = [T, F, G, N, M];
  const two = (ends: Record<string, End>, how: Made = {}): unknown[] => built({ rounds: TWO, asks: all, ends, ...how });
  for (const old of ["-", "F", "T", "TF"]) expect(two({ [old]: "builds" })).toEqual([old, undefined, undefined]);
  expect(two({ FG: "builds" })).toEqual(["FG", 6, ["TF"]]);
  expect(two({ FG: "builds" }, { asks: [F, G, N, M] })).toEqual(["FG", 9, ["F"]]);
  expect(two({ FG: "builds" }, { noTypes: true })).toEqual(["FG", 9, ["F"]]);
  expect(two({ TFG: "builds" })).toEqual(["TFG", 9, ["FG"]]);
  expect(two({ TFG: "builds" }, { from: 6 })).toEqual(["TFG", 9, undefined]);
  // Of their own, the first leads to the second, and that nowhere. Both say
  // what the six say.
  expect(two({ FGNM: "builds" })).toEqual(["FGNM", 8, ["TFG"], "new forms"]);
  expect(two({ TFGNM: "builds" })).toEqual(["TFGNM", 9, ["TFG"], "new forms"]);
  expect(two({ TFGNM: "builds" }, { from: 8 })).toEqual(["TFGNM", 9, undefined, "new forms"]);
  expect(two({ FGNM: "builds" }, { noTypes: true })).toEqual(["FGNM", 9, ["FG"], "new forms"]);
  expect(two({ FGNM: "builds" }, { asks: [N] })).toEqual(["FGNM", 9, ["-"], "new forms"]);
  expect(two({ "-": "stops", TFGNM: "builds" })).toEqual(["TFGNM", 9, ["TFG"], "new forms"]);
});

test("what the second round throws is never heard where a later round gives a module", () => {
  /** Through the whole of it: the module's round, or what is thrown. */
  const outcome = (ends: Record<string, End>, asks: readonly Switch[]): unknown => {
    const lower = ({ ownModules, refusalLifts }: RoundSettings): LowerResult => {
      for (const lift of [F, G] as const) if (asks.includes(lift)) refusalLifts.takes(lift);
      ownModules.found = asks.includes(T);
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G, S] as const).filter((l) => refusalLifts.lifted(l))] as Round);
      if (ends[name] === "throws") throw new Error(`died in ${name}`);
      return { module: ends[name] === "builds" ? fibModule : null, diagnostics: [{ code: name }] } as unknown as LowerResult;
    };
    try {
      const r = lowerInRounds(NO_FILES, {}, () => false, lower, DEVELOPS);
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
      const name = nameOf([...(ownModules.on ? [T] : []), ...([F, G] as const).filter(has), ...(refusalLifts.lifted(S) ? [S] : [])] as Round);
      ran.push(name);
      if (ends[name] === "throws") throw new Error("a test's");
      return { module: null, diagnostics: [{ code: ends[name] ?? "SC1090" }] } as unknown as LowerResult;
    };
    try {
      lowerInRounds(NO_FILES, { dynamic }, () => false, lower);
    } catch {
      // What it says is not asked here.
    }
    return ran;
  };
  test("as the lowering of a program is given them", () => {
    expect(lowerings(true, {})).toEqual(["-", "F", "FG"]);
    for (const end of ["throws", "SC9001"] as const) {
      expect(lowerings(true, { F: end })).toEqual(["-", "F", "FG"]);
      // One that proves nothing leaves the next lift's to try.
      expect(lowerings(true, { F: end, FG: end })).toEqual(["-", "F", "FG", "FGS"]);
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
      const tried = tryRounds(DEVELOPS, 1, (on, mayStop) => {
        const name = nameOf(on);
        expect([...used.keys()]).toEqual([]);
        used.set(name, { module: "m", name });
        const end = ends[name];
        if (end === "throws") throw new Error("died");
        if (end === "ruled out") throw new PhantomsRuledOut();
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
  test("with the engine are tried first without a getter lift that nothing asked for", () => {
    expect(all({ asks: [N, P], noTypes: true, ends: { FNP: "builds", FGNP: "builds" } })).toEqual({ ran: ["FNP"], built: true, says: [] });
    // Not enough: the round as listed, and its words.
    expect(all({ asks: [N, P], noTypes: true, ends: { FGNP: "builds" } })).toEqual({ ran: ["FNP", "FGNP"], built: true, says: [] });
    expect(all({ asks: [P], noTypes: true })).toEqual({ ran: ["FNP", "FGNP"], built: false, says: ["FGNP"] });
    expect(all({ asks: (on) => (on === "FNP" ? [G] : [N, P]), noTypes: true, ends: { FNP: "builds", FGNP: "builds" } }).ran).toEqual(["FNP", "FGNP"]);
    expect(all({ asks: [G, P], noTypes: true, ends: { FGNP: "builds" } }).ran).toEqual(["FGNP"]);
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
      }, TWO);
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

  test("none builds: the first failure, or for a newer round's the refusal without it", async () => {
    expect(await building(2, 9).result).toEqual(says(false, "2"));
    await expect(building(3, 9, { throws: true }).result).rejects.toThrow("failed 3");
    const refused = { ok: false, diagnostics: REFUSED, sourceTexts: new Map() };
    expect(await building(5, 9).result).toEqual(refused);
    expect(await building(5, 9, { throws: true }).result).toEqual(refused);
  });
});
