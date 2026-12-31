/* The rounds a refused program is lowered in (frontend/lowering/
 * lowering-rounds.ts), over lowerings made up here. What they do to real
 * programs: wasm-lowering-rounds.test.ts; a build that fails after the
 * lowering: lowering-rounds-failed-builds.test.ts; the walks over the rounds:
 * lowering-walks.test.ts. */
import { describe, expect, test } from "vitest";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import type { FamilyChoice } from "../src/frontend/lowering/record-family-choice.js";
import { lowerInRounds, type Round, ROUNDS, roundsWith, type RunRound, type Switch, type RoundSettings, type Tried, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { stepAfter, toldOf } from "../src/frontend/lowering/round-steps.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { type Lift, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";
import { T, F, G, N, M, S, I, B, L, C, R, X, nameOf, NO_FILES, DEVELOPS, ONE, TWO, WITH_FILES } from "./made-up-rounds.js";

test("the rounds: six, a pair that all new forms share, one with the types of files' modules too, and one with those and no form", () => {
  const six = [[], [F], [T], [T, F], [F, G], [T, F, G]];
  const forms = [F, G, S, I, B, L, C, R];
  expect(ROUNDS).toEqual([...six, forms, [T, ...forms], [...forms, X], [T, ...forms, X], [F, G, X], [T, F, G, X]]);
  expect(DEVELOPS).toEqual(six);
  expect(ONE).toEqual([...six, [F, G, N], [T, F, G, N]]);
  expect(TWO).toEqual([...six, [F, G, N, M], [T, F, G, N, M]]);
  expect(WITH_FILES).toEqual([...six, [F, G, X], [T, F, G, X]]);
});

/** How a round ends: refused with these codes, or as said. "stops" is the early
 * stop, where the round may. */
type End = readonly string[] | "builds" | "throws" | "stops";
interface Made {
  /** The switches a round asks for; one it has is not noted. Default: all. */
  asks?: readonly string[] | ((round: string) => readonly string[]);
  /** The new forms on in a round that changed nothing in it. */
  idle?: (round: string) => readonly string[];
  /** By round; the others are refused with their own name. */
  ends?: Record<string, End>;
  from?: number;
  rounds?: readonly Round[];
  /** Built with --dynamic. */
  noTypes?: boolean;
  /** Without the rounds that have a new form. */
  noForms?: boolean;
  /** The program has no module that a file of its own implements. */
  noFiles?: boolean;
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
    return { result: { module: end === "builds" ? fibModule : null, diagnostics } as unknown as LowerResult, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]), idle: new Set((how.idle?.(name) ?? []) as Switch[]) };
  };
  return { ran, tried: tryRounds(how.rounds ?? DEVELOPS, how.from ?? 1, run, how.noTypes, how.noForms, () => how.noFiles === true) };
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

  test("the types of a module that a file implements come in rounds of their own", () => {
    expect(ranFor({ rounds: WITH_FILES, asks: [X] })).toEqual(["-", "FGX"]);
    expect(ranFor({ rounds: WITH_FILES, asks: [T, X] })).toEqual(["-", "T", "FGX", "TFGX"]);
    expect(ranFor({ rounds: WITH_FILES, asks: [T, F, G, X] })).toEqual(["-", "F", "T", "TF", "FG", "TFG", "FGX", "TFGX"]);
    // Whatever builds without them is the answer.
    expect(ranFor({ rounds: WITH_FILES, asks: [T, X], ends: { T: "builds", FGX: "builds", TFGX: "builds" } })).toEqual(["-", "T"]);
    // The first round's stop is for a type of the other kind.
    expect(ranFor({ rounds: WITH_FILES, asks: [T, X], ends: { "-": "stops" } })).toEqual(["-", "T", "TFGX"]);
    // With --dynamic neither.
    expect(ranFor({ rounds: WITH_FILES, asks: [T, X], noTypes: true })).toEqual(["-"]);
    expect(ranFor({ rounds: WITH_FILES, asks: [], noTypes: true, ends: { "-": ["SC9001"], F: "throws", FG: "throws" } })).toEqual(["-", "F", "FG"]);
    // A program without such a module has none, whatever threw.
    const none = made({ rounds: WITH_FILES, asks: [T, F, G], ends: { F: "throws", T: "throws", TF: "throws", FG: "throws", TFG: "throws" }, noFiles: true });
    expect(none.ran).toEqual(["-", "F", "T", "TF", "FG", "TFG"]);
  });

  test("they come after the new forms, and only where a lowering with those on still asks for them", () => {
    const asked = (after: readonly string[]) => (r: string): readonly string[] => (r.includes("L") ? after : [T, L, X]);
    // A link takes the place of the switch, but in the last pair, which has none.
    expect(ranFor({ rounds: ROUNDS, asks: asked([T]) })).toEqual(["-", "T", "FGSIBLCR", "TFGSIBLCR", "FGX", "TFGX"]);
    expect(ranFor({ rounds: ROUNDS, asks: asked([T, X]) })).toEqual(["-", "T", "FGSIBLCR", "TFGSIBLCR", "FGSIBLCRX", "TFGSIBLCRX", "FGX", "TFGX"]);
    const late = made({ rounds: ROUNDS, asks: asked([T, X]), ends: { TFGSIBLCRX: "builds" } }).tried.built!;
    expect([late.nextRound, late.refusedBefore?.map((d) => d.code), late.newForms]).toEqual([ROUNDS.length + 1, ["TFGSIBLCR"], true]);
    // The build after a failed module of the six has those without a form.
    expect(ranFor({ rounds: ROUNDS, asks: asked([T, X]), noForms: true })).toEqual(["-", "T", "FGX", "TFGX"]);
  });

  test("last they come without the forms, where a form or a link had a part in every refusal", () => {
    const rounds = ROUNDS;
    const asks = (r: string): readonly string[] => (r.includes("L") ? [T] : [T, L, X]);
    const older = ["-", "T", "FGSIBLCR", "TFGSIBLCR"];
    const forms = [S, I, B, L, C, R];
    expect(ranFor({ rounds, asks })).toEqual([...older, "FGX", "TFGX"]);
    expect(ranFor({ rounds, asks, idle: () => forms.filter((s) => s !== L) })).toEqual([...older, "FGX", "TFGX"]);
    // Without a link and a use of a form they would repeat the rounds with them.
    expect(ranFor({ rounds, asks: [T, S, X], idle: () => forms })).toEqual([...older, "FGSIBLCRX", "TFGSIBLCRX"]);
    // Each by what its own lowerings did.
    expect(ranFor({ rounds, asks: [T, S, X], idle: (r) => (r.startsWith("T") ? [] : forms) })).toEqual([...older, "FGSIBLCRX", "TFGSIBLCRX", "TFGX"]);
    // Where nothing asked for the types of files' modules, there is nothing to try.
    expect(ranFor({ rounds, asks: [T, L] })).toEqual(older);
    expect(ranFor({ rounds, asks, noFiles: true })).toEqual(older);
    expect(ranFor({ rounds, asks, noTypes: true })).toEqual(["-", "FGSIBLCR"]);
    // The program says what it said without them; without the forms they are the newest.
    expect(said({ rounds, asks })).toEqual(["TFGSIBLCR"]);
    expect(said({ rounds, asks, noForms: true })).toEqual(["TFGX"]);
    const first = made({ rounds, asks, ends: { FGX: "builds" } }).tried.built!;
    expect([first.nextRound, first.refusedBefore?.map((d) => d.code)]).toEqual([ROUNDS.length, ["TFGSIBLCR"]]);
    // The driver counts all rounds, also where some are left out: none is left here.
    expect(made({ rounds, asks, noForms: true, ends: { TFGX: "builds" } }).tried.built!.nextRound).toBe(ROUNDS.length + 1);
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

  test("the same with the types of a module that a file implements", () => {
    expect(said({ rounds: WITH_FILES, asks: [X] })).toEqual(["FGX"]);
    expect(said({ rounds: WITH_FILES, asks: [T, X] })).toEqual(["TFGX"]);
    expect(said({ rounds: WITH_FILES, asks: [T, X], ends: { TFGX: "throws" } })).toEqual(["FGX"]);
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
      const r = lowerInRounds(NO_FILES, {}, () => false, lower, undefined, DEVELOPS);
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
    const { built } = stepAfter(how.rounds ?? DEVELOPS, tried.ended, (on, as) => {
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
  test("the step has no round without the forms where they changed nothing, in the round or in the step", () => {
    const forms = [S, I, B, L, C, R] as Switch[];
    const steps = (inStep: readonly Switch[]): string[] => {
      const { tried } = made({ rounds: ROUNDS, asks: [S, X], idle: () => forms });
      const ran: string[] = [];
      stepAfter(ROUNDS, tried.ended, (on) => {
        ran.push(nameOf(on));
        return { built: null, hint: null, lost: false, later: null, asked: new Set(), idle: new Set(inStep) };
      }, () => ({ built: null, asked: new Set() }));
      return ran;
    };
    expect(steps(forms)).toEqual(["-", "FGSIBLCR", "FGSIBLCRX"]);
    expect(steps(forms.slice(1))).toEqual(["-", "FGSIBLCR", "FGSIBLCRX", "FGX"]);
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
      const { hints } = stepAfter(DEVELOPS, tried.ended, (on) => ({ built: null, hint: null, lost: false, later: { loss: losses[nameOf(on)] ?? null } as unknown as FamilyChoice, asked: new Set(asks.filter((s) => !on.includes(s))) }), () => ({ built: null, asked: new Set() }));
      return tried.ended.slice(0, 4).map((e) => (e === undefined ? undefined : hints.get(e.result)));
    };
    const of = (...names: (string | undefined)[]): unknown => names;
    const at = (name: string): number => DEVELOPS.slice(0, 4).findIndex((r) => nameOf(r) === name);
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
      const r = lowerInRounds(NO_FILES, options, () => false, ({ refusalLifts }) => {
        used.set("round", { module: "m", name: "round" });
        return { module: null, diagnostics: [{ code: refusalLifts.takes(F) ? "F" : "-", hint: "why" }] } as unknown as LowerResult;
      }, {
        first: (settings, as) => {
          expect(settings).toBe(as);
          expect([...used.keys()]).toEqual([]);
          used.set("step", { module: "m", name: "step" });
          const { later, loss } = answer;
          return steps++ === 0 ? { built: null, hint: null, lost: false, later: null } : { ...answer, lost: answer.lost ?? false, later: later === undefined ? null : ({ gives: later, loss: loss ?? null } as unknown as FamilyChoice) };
        },
        later: (left, settings, as) => {
          expect(settings).toBe(as);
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
  /** Through lowerInRounds, in `rounds`: each step made, and each lowering of
   * what it left, by the switches it has; all is refused. */
  const stepsIn = (rounds: readonly Round[] | undefined, options = {}): string[] => {
    const ran: string[] = [];
    const lifts = [F, G, S, I, B, L, C, R, N, M] as Lift[];
    const has = ({ ownModules, refusalLifts }: RoundSettings): string =>
      nameOf([...(ownModules.on ? [T] : []), ...lifts.filter((l) => refusalLifts.lifted(l)), ...(ownModules.files ? [X] : [])] as Round);
    lowerInRounds(NO_FILES, options, () => false, ({ ownModules, refusalLifts }) => {
      for (const l of lifts) refusalLifts.takes(l);
      ownModules.found = true;
      return { module: null, diagnostics: [{ code: "refused" }] } as unknown as LowerResult;
    }, {
      first: (settings, as) => {
        expect(settings).toBe(as);
        ran.push(has(settings));
        return { built: null, hint: null, lost: false, later: {} as unknown as FamilyChoice };
      },
      later: (_left, settings) => {
        ran.push(`later ${has(settings)}`);
        return null;
      },
    }, rounds);
    return ran;
  };
  test("it goes through the very rounds the program was refused in, the new forms' last", () => {
    const six = ["-", "F", "T", "TF", "FG", "TFG"];
    const twice = (names: string[]): string[] => [...names, ...names.map((n) => `later ${n}`)];
    expect(stepsIn(TWO)).toEqual(twice([...six, "FGNM", "TFGNM"]));
    expect(stepsIn(DEVELOPS)).toEqual(twice(six));
    expect(stepsIn(undefined)).toEqual(twice([...six, "FGSIBLCR", "TFGSIBLCR"]));
    // Without that pair the step has none of its switches either.
    expect(stepsIn(undefined, { newForms: false })).toEqual(twice(six));
    // Nor with an error at startup.
    const startupCrash = { className: "%SyntaxError", message: "m", loc: { file: "main.ts", start: 0, end: 0 } };
    expect(stepsIn(undefined, { startupCrash })).toEqual(twice(six));
  });
  test("it is not made where a failed module is followed by the next round", () => {
    // (The number after the last names no round, and the driver goes on from none:
    // lowering-walks.ts leavesRound.)
    for (const fromRound of [2, ROUNDS.length]) {
      const { r, steps } = whole({ built: MODULE, hint: null }, { fromRound });
      expect([r.module, steps]).toEqual([null, 0]);
    }
    const { r, steps } = whole({ built: MODULE, hint: null }, { lastStep: false });
    expect([r.module, steps]).toEqual([null, 0]);
  });
});

test("asking whether a refusal is lifted does not say its use was met", () => {
  const lifts = new RefusalLifts([F]);
  expect([lifts.lifted(F), lifts.takes(F), lifts.lifted(G), [...lifts.asked]]).toEqual([true, true, false, []]);
  // Nor that a use of one that is on was met, where `offers` asks.
  const form = new RefusalLifts([S, C]);
  expect([form.offers(S), form.offers(G), [...form.used], form.lifted(S), form.takes(C), form.lifted(G), [...form.used]]).toEqual([true, false, [], true, true, false, [S, C]]);
  expect([lifts.takes(G), [...lifts.asked]]).toEqual([false, [G]]);
});

test("what the two goes of the step add to a refusal: the first hint stays, a value lost stands for the later refusal", () => {
  const r = { module: null, diagnostics: [] } as unknown as LowerResult;
  const of = (hint: string | null, lost: boolean, refusal: string | null) => ({ built: null, hints: new Map(hint === null ? [] : [[r, hint]]), refusals: new Map(refusal === null ? [] : [[r, refusal]]), lost: new Set(lost ? [r] : []) });
  expect([toldOf([of("a", false, "b")], r), toldOf([of("a", false, "b"), of("a", false, "c")], r), toldOf([of("a", false, "b"), of("c", true, "d")], r), toldOf([of("a", true, "b"), of(null, false, "c")], r), toldOf([of(null, false, null)], r)])
    .toEqual(["a; b", "a; c", "a; c", "a", null]);
});
