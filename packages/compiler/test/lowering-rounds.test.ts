/* The rounds a refused program is lowered in (frontend/lowering/
 * lowering-rounds.ts), over lowerings made up here. What they do to real
 * programs: wasm-lowering-rounds.test.ts. */
import { describe, expect, test } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { type Round, ROUNDS, type RunRound, type Switch, type Tried, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

const T = "types of own modules";
const F = "field of the records left";
const G = "getter for a method";
const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", newer: "N" };
const nameOf = (on: Round): string => on.map((s) => LETTER[s]).join("") || "-";

test("the rounds: a new switch appends one, and none moves", () => {
  expect(ROUNDS).toEqual([[], [F], [T], [T, F], [T, F, G]]);
});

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
  return { ran, tried: tryRounds(how.rounds ?? ROUNDS, how.from ?? 1, run) };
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
    expect(ranFor({})).toEqual(["-", "F", "T", "TF", "TFG"]);
    const order = ["-", "F", "T", "TF", "TFG"];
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
    expect(ranFor({ asks: [G] })).toEqual(["-", "TFG"]);
    expect(ranFor({ asks: [T, F] })).toEqual(["-", "F", "T", "TF"]);
    expect(ranFor({ asks: [F, G] })).toEqual(["-", "F", "TFG"]);
  });

  test("what was asked for is kept for each round apart", () => {
    // Code that only the lift compiles holds the type, or the other way round.
    expect(ranFor({ asks: (r) => (r === "-" ? [F] : r === "F" ? [T] : []) })).toEqual(["-", "F", "TF"]);
    expect(ranFor({ asks: (r) => (r === "-" ? [T] : r === "T" ? [F] : []) })).toEqual(["-", "T", "TF"]);
    // Asked for without the types, and no longer with them.
    expect(ranFor({ asks: (r) => (r.includes("T") ? [] : [T, F, G]) })).toEqual(["-", "F", "T"]);
  });

  test("one that threw or holds an internal error has no other left out", () => {
    const first = (r: string): string[] => (r === "-" ? [F] : []);
    expect(ranFor({ asks: first })).toEqual(["-", "F"]);
    expect(ranFor({ asks: first, ends: { F: "throws" } })).toEqual(["-", "F", "TF"]);
    expect(ranFor({ asks: first, ends: { F: ["SC2001", "SC9001"] } })).toEqual(["-", "F", "TF"]);
    expect(ranFor({ asks: first, ends: { F: "throws", TF: ["SC9001"] } })).toEqual(["-", "F", "TF", "TFG"]);
    // The first proves nothing, so the types alone are tried; the lift's round settles the two last.
    expect(ranFor({ asks: [], ends: { "-": ["SC9001"] } })).toEqual(["-", "F", "T"]);
    expect(made({ asks: first, ends: { F: "throws", TF: "builds" } }).tried.built?.module).toBe(fibModule);
  });

  test("a stop of the first round settles those without the types, and nothing about the others", () => {
    expect(ranFor({ asks: [], ends: { "-": "stops" } })).toEqual(["-", "T"]);
    expect(ranFor({ ends: { "-": "stops" } })).toEqual(["-", "T", "TF", "TFG"]);
    expect(ranFor({ ends: { "-": "stops", T: "throws", TF: "builds" } })).toEqual(["-", "T", "TF"]);
  });

  test("one more round at the end takes a switch of another kind", () => {
    const rounds = [...ROUNDS, [T, F, G, "newer" as Switch]] as const;
    expect(ranFor({ rounds })).toEqual(["-", "F", "T", "TF", "TFG"]);
    expect(ranFor({ rounds, asks: ["newer"] })).toEqual(["-", "TFGN"]);
    expect(said({ rounds, asks: ["newer"] })).toEqual(["TFGN"]);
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
  });

  test("with a newer switch asked for: as its round, unless that broke", () => {
    expect(said({})).toEqual(["TFG"]);
    expect(said({ asks: [G] })).toEqual(["TFG"]);
    expect(said({ ends: { TFG: "throws" } })).toEqual(["TF"]);
    expect(said({ ends: { TFG: ["TFG", "SC9001"] } })).toEqual(["TF"]);
    // It ran only because the others proved nothing.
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
  expect(built({ ends: { TFG: "builds" } })).toEqual(["TFG", 6, ["TF"]]);
  // A round that would fail as this one is left out.
  const two = [...ROUNDS, [T, F, G, "newer" as Switch], [T, F, G, "newer" as Switch, "newest" as Switch]];
  expect(built({ rounds: two, ends: { TFG: "builds" }, asks: [T, F, G, "newer"] })).toEqual(["TFG", 6, ["TF"]]);
  expect(built({ rounds: two, ends: { TFG: "builds" }, asks: [T, F, G, "newest"] })).toEqual(["TFG", 7, ["TF"]]);
  expect(built({ rounds: two, ends: { TFG: "builds" } })).toEqual(["TFG", 8, ["TF"]]);
  // The lift's exception is no refusal.
  expect(built({ ends: { F: "throws", TFG: "builds" } })).toEqual(["TFG", 6, undefined]);
  // From a later round on.
  expect(built({ rounds: two, from: 6, ends: { TFGN: "builds", "-": "builds" }, asks: ["newest"] })).toEqual(["TFGN", 7, undefined]);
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
    expect(crossing.tried).toEqual([undefined, undefined, 3, 3, 4, 4, 5, 5]);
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
