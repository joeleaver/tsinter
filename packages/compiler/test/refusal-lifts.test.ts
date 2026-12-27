/* Which lowering a program with lifted refusals ends in
 * (frontend/lowering/refusal-lifts.ts), over lowerings made up here. What the
 * rule does to real programs: wasm-union-field-after-typeof.test.ts and
 * getter-methods.test.ts. */
import { expect, test } from "vitest";
import { addedOptions, buildProgram, noteAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { liftingRefusals, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

const ORDER = ["a", "b", "c"] as const;
type Name = (typeof ORDER)[number];

/** Lowers a program that meets the uses of `asks` in turn, each in every
 * lowering, and is refused by one that is not lifted, or by `other`. Answers
 * what each lowering lifted, and whether the last built. */
function lowered(asks: readonly Name[], how: { other?: boolean; dropped?: boolean } = {}): { ways: string[]; builds: boolean } {
  const ways: string[] = [];
  const result = liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
    const refused = asks.filter((name) => !lifts.takes(name));
    ways.push(asks.filter((name) => !refused.includes(name)).join(""));
    const builds = how.dropped === true || (refused.length === 0 && how.other !== true);
    return { module: builds ? fibModule : null, diagnostics: refused } as unknown as LowerResult;
  });
  return { ways, builds: result.module !== null };
}

test("a program that meets no lifted refusal is lowered once", () => {
  expect(lowered([])).toEqual({ ways: [""], builds: true });
  expect(lowered([], { other: true })).toEqual({ ways: [""], builds: false });
});

test("one that builds without the use, which a dropped lowering met, is lowered once", () => {
  expect(lowered(["a"], { dropped: true })).toEqual({ ways: [""], builds: true });
});

test("one that is refused is lowered with one more of its lifts at a time, the oldest first", () => {
  expect(lowered(["c"])).toEqual({ ways: ["", "c"], builds: true });
  expect(lowered(["c", "a"])).toEqual({ ways: ["", "a", "ca"], builds: true });
  expect(lowered(["c", "b", "a"])).toEqual({ ways: ["", "a", "ba", "cba"], builds: true });
});

/** How a lowering ends: refused with these codes, or as said. */
type End = readonly string[] | "builds" | "is invalid" | "throws";

/** The lifts on in each lowering of a program that meets `asks`, and what
 * became of it. `ends` lowers it with those lifts; `least`: LowerOptions.leastLifts. */
function rounds(asks: readonly Name[], ends: (on: string) => End, least?: number): { sets: string[]; result: LowerResult } {
  const sets: string[] = [];
  const result = liftingRefusals(new RefusalLifts<Name>(ORDER), least, (lifts) => {
    for (const name of asks) lifts.takes(name);
    const on = ORDER.filter((name) => lifts.lifted(name)).join("");
    sets.push(on);
    const end = ends(on);
    if (end === "throws") throw new Error(`died with ${on}`);
    // Two functions of one name are no valid module.
    const module = end === "builds" ? fibModule : end === "is invalid" ? { ...fibModule, functions: [...fibModule.functions, ...fibModule.functions] } : null;
    return { module, diagnostics: typeof end === "string" ? [] : end.map((code) => ({ code })) } as unknown as LowerResult;
  });
  return { sets, result };
}
const codes = (r: LowerResult): string[] => r.diagnostics.map((d) => d.code);

test("the first set that gives a module wins, though newer ones would too", () => {
  const one = rounds(["a", "b", "c"], (on) => (on === "" ? ["SC1090"] : "builds"));
  expect([one.sets, one.result.module]).toEqual([["", "a"], fibModule]);
  const two = rounds(["a", "b", "c"], (on) => (on.length < 2 ? ["SC1090"] : "builds"));
  expect([two.sets, two.result.module]).toEqual([["", "a", "ab"], fibModule]);
});

test("a set is left out where the lowering before it did not ask for its new lift", () => {
  expect(rounds(["a"], () => ["SC1090"]).sets).toEqual(["", "a"]);
  expect(rounds(["b"], () => ["SC1090"]).sets).toEqual(["", "ab"]);
  expect(rounds(["c"], () => ["SC1090"]).sets).toEqual(["", "abc"]);
  expect(rounds(["a", "c"], () => ["SC1090"]).sets).toEqual(["", "a", "abc"]);
});

test("after a lowering that ended early no set is left out", () => {
  // Which lifts it would have asked for is not known.
  expect(rounds(["a"], (on) => (on === "" ? ["SC1090"] : "throws")).sets).toEqual(["", "a", "ab", "abc"]);
  expect(rounds(["a"], (on) => (on === "" ? ["SC1090"] : ["SC9001"])).sets).toEqual(["", "a", "ab", "abc"]);
  expect(rounds([], () => ["SC2001", "SC9001"]).sets).toEqual(["", "a", "ab", "abc"]);
  const built = rounds(["a"], (on) => (on === "" ? ["SC1090"] : on === "a" ? "throws" : "builds"));
  expect([built.sets, built.result.module]).toEqual([["", "a", "ab"], fibModule]);
});

test("a module says which set to try next, and a build goes on from there", () => {
  const next = (asks: readonly Name[], least?: number): unknown[] => {
    const { sets, result } = rounds(asks, (on) => (on === "" ? ["SC1090"] : "builds"), least);
    expect(codes({ diagnostics: result.refusedAs } as unknown as LowerResult)).toEqual(["SC1090"]);
    return [sets, result.nextLifts];
  };
  expect(next(["a", "b", "c"])).toEqual([["", "a"], 2]);
  expect(next(["a", "b", "c"], 2)).toEqual([["", "ab"], 3]);
  expect(next(["a", "b", "c"], 3)).toEqual([["", "abc"], 0]);
  expect(next(["a", "c"])).toEqual([["", "a"], 3]);
  expect(next(["a"])).toEqual([["", "a"], 0]);
  expect(rounds(["a"], () => "builds").result.nextLifts).toBeUndefined();
});

test("a module that is not valid is the driver's to turn down, as ever", () => {
  // It may hold what the driver goes back to (LowerResult.withoutGenericValues).
  const { sets, result } = rounds(["a", "b"], (on) => (on === "" ? ["SC1090"] : on === "a" ? "is invalid" : "builds"));
  expect([sets, result.module === null, result.nextLifts]).toEqual([["", "a"], false, 2]);
});

test("refused every way, it says what the last of them says, and no internal error", () => {
  const said = (ends: Record<string, string[] | "throws">) => codes(rounds(["a", "b"], (on) => ends[on]!).result);
  expect(said({ "": ["SC1090"], a: ["SC2001"], ab: ["SC2002"] })).toEqual(["SC2002"]);
  expect(said({ "": ["SC1090"], a: ["SC2001"], ab: ["SC2002", "SC9001"], abc: ["SC9001"] })).toEqual(["SC2001"]);
  expect(said({ "": ["SC1090"], a: "throws", ab: ["SC2002"] })).toEqual(["SC2002"]);
  expect(said({ "": ["SC1090"], a: "throws", ab: ["SC9001"], abc: "throws" })).toEqual(["SC1090"]);
});

test("what the lowering without lifts throws goes out", () => {
  expect(() => rounds(["a"], () => "throws")).toThrow("died with ");
});

test("a use that only lifted code holds is met in the lowering that lifts it", () => {
  /** `inner` is met only in the code `outer` compiles. */
  const nested = (outer: Name, inner: Name): string[] => {
    const ways: string[] = [];
    const result = liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
      const out = lifts.takes(outer);
      const both = out && lifts.takes(inner);
      ways.push(`${out} ${both}`);
      return { module: both ? fibModule : null, diagnostics: [] } as unknown as LowerResult;
    });
    expect(result.module).not.toBeNull();
    return ways;
  };
  // An older one is on by then; a newer one comes next.
  expect(nested("b", "a")).toEqual(["false false", "true true"]);
  expect(nested("a", "c")).toEqual(["false false", "true false", "true true"]);
});

test("asking whether a refusal is lifted does not say its use was met", () => {
  const asked: boolean[] = [];
  const lower = (meets: boolean): LowerResult => liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
    asked.push(lifts.lifted("b"));
    const taken = meets && lifts.takes("b");
    return { module: taken ? fibModule : null, diagnostics: [] } as unknown as LowerResult;
  });
  expect(lower(false).module).toBeNull();
  expect(asked.splice(0)).toEqual([false]);
  expect(lower(true).module).not.toBeNull();
  expect(asked).toEqual([false, true]);
});

test("the host functions are those of the lowering that is kept", () => {
  const names = (after: "builds" | "throws" | "refuses"): string[] => {
    const used = new Map<string, { module: string; name: string }>();
    setLibHost({ used, imports: () => [...used.values()].map((i) => ({ ...i, params: [], result: null })) } as unknown as LibHostState);
    try {
      let n = 0;
      liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
        const taken = lifts.takes("c");
        used.set(`f${++n}`, { module: "m", name: `f${n}` });
        if (taken && after === "throws") throw new Error("died");
        return { module: taken && after === "builds" ? fibModule : null, diagnostics: [] } as unknown as LowerResult;
      });
      return [...used.keys()];
    } finally {
      setLibHost(null);
    }
  };
  expect(names("builds")).toEqual(["f2"]);
  expect(names("throws")).toEqual(["f1"]);
  expect(names("refuses")).toEqual(["f1"]);
});

test("the host functions of a set that was refused are gone from the next one's", () => {
  const used = new Map<string, { module: string; name: string }>();
  setLibHost({ used } as unknown as LibHostState);
  try {
    liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
      for (const name of ORDER) lifts.takes(name);
      expect([...used.keys()]).toEqual([]);
      used.set(`f${lifts.count}`, { module: "m", name: "f" });
      return { module: lifts.count === 2 ? fibModule : null, diagnostics: [] } as unknown as LowerResult;
    });
    expect([...used.keys()]).toEqual(["f2"]);
  } finally {
    setLibHost(null);
  }
});

test("a build that fails after the lowering is made again with the newer sets", async () => {
  const says = (ok: boolean, what: string): CompileResult => ({ ok, what }) as unknown as CompileResult;
  const REFUSED = [{ code: "SC1090" }] as unknown as LowerResult["diagnostics"];
  /** Builds with `works` lifts, of three; the crossing's module leaves the set
   * after its own to try, and the one without it the set after that. */
  const building = (works: number, how: { throws?: boolean; crossed?: boolean; lifts?: boolean } = {}) => {
    const tried: (number | undefined)[] = [];
    const result = buildProgram(async (added) => {
      const { leastLifts, ambientUnions } = addedOptions(added);
      tried.push(leastLifts);
      const crossed = how.crossed === true && ambientUnions;
      const on = (leastLifts ?? 1) + (how.crossed === true && !crossed ? 1 : 0);
      const lifted = how.lifts === false ? {} : { nextLifts: on < 3 ? on + 1 : 0, refusedAs: REFUSED };
      noteAdded(added, { ...lifted, ambientUnions: crossed } as unknown as LowerResult, () => new Map());
      if (on !== works && how.throws === true) throw new Error(`failed ${on}`);
      return says(on === works, `${on}`);
    });
    return { tried, result };
  };
  const first = building(1);
  expect(await first.result).toEqual(says(true, "1"));
  expect(first.tried).toEqual([undefined]);
  const last = building(3);
  expect(await last.result).toEqual(says(true, "3"));
  expect(last.tried).toEqual([undefined, 2, 3]);
  expect(await building(3, { throws: true }).result).toEqual(says(true, "3"));
  // The smallest set that either of a build's lowerings leaves comes next.
  const crossing = building(9, { crossed: true });
  expect((await crossing.result).ok).toBe(false);
  expect(crossing.tried).toEqual([undefined, undefined, 2, 2, 3, 3]);
  // None builds: the first build's own failure, or the refusal for a crash.
  expect(await building(9).result).toEqual(says(false, "1"));
  expect(await building(9, { throws: true }).result).toEqual({ ok: false, diagnostics: REFUSED, sourceTexts: new Map() });
  // A crash of a program without lifts is one.
  await expect(building(9, { throws: true, lifts: false }).result).rejects.toThrow("failed 1");
});
