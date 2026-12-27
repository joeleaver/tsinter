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

test("one that is refused is lowered once more, with all lifts", () => {
  expect(lowered(["c"])).toEqual({ ways: ["", "c"], builds: true });
  expect(lowered(["c", "a"])).toEqual({ ways: ["", "ca"], builds: true });
});

/** How a lowering ends: refused with these codes, or as said. */
type End = readonly string[] | "builds" | "is invalid" | "throws";

/** The lifts on in each lowering of a program that meets `asks`, and what
 * became of it. `ends` lowers it with those lifts. */
function rounds(asks: readonly Name[], ends: (on: string) => End, most?: number): { sets: string[]; result: LowerResult } {
  const sets: string[] = [];
  const result = liftingRefusals(new RefusalLifts<Name>(ORDER), most, (lifts) => {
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

test("refused with all, it is lowered with the older sets, newest first", () => {
  const one = rounds(["a", "c"], (on) => (on === "a" ? "builds" : ["SC1090"]));
  expect(one.sets).toEqual(["", "abc", "ab", "a"]);
  expect(one.result.module).not.toBeNull();
  const two = rounds(["a"], (on) => (on === "ab" ? "builds" : ["SC1090"]));
  expect(two.sets).toEqual(["", "abc", "ab"]);
  expect(two.result.module).not.toBeNull();
});

test("a set with none of the uses it met is not tried", () => {
  expect(rounds(["b"], () => ["SC1090"]).sets).toEqual(["", "abc", "ab"]);
  expect(rounds(["c"], () => ["SC1090"]).sets).toEqual(["", "abc"]);
});

test("a module that fails after the lowering leaves the older sets to try", () => {
  const all = rounds(["a"], (on) => (on === "" ? ["SC1090"] : "builds")).result;
  expect([all.fewerLifts, all.refusedAs?.map((d) => d.code)]).toEqual([2, ["SC1090"]]);
  const less = rounds(["a"], (on) => (on === "" ? ["SC1090"] : "builds"), 2);
  expect([less.sets, less.result.fewerLifts]).toEqual([["", "ab"], 1]);
  const least = rounds(["a"], (on) => (on === "" ? ["SC1090"] : "builds"), 1);
  expect([least.sets, least.result.fewerLifts]).toEqual([["", "a"], 0]);
});

test("refused every way, it says what the last of them says, and no internal error", () => {
  const said = (ends: Record<string, string[]>) => codes(rounds(["b"], (on) => ends[on]!).result);
  expect(said({ "": ["SC1090"], abc: ["SC2001"], ab: ["SC2002"] })).toEqual(["SC2002"]);
  expect(said({ "": ["SC1090"], abc: ["SC2001"], ab: ["SC2002", "SC9001"] })).toEqual(["SC2001"]);
  expect(said({ "": ["SC1090"], abc: ["SC9001"], ab: ["SC9001"] })).toEqual(["SC1090"]);
});

test.each(["throws", "is invalid"] as const)("a lowering with lifts that %s counts as refused", (bad) => {
  const next = rounds(["b"], (on) => (on === "" ? ["SC1090"] : on === "abc" ? bad : "builds"));
  expect([next.sets, next.result.module]).toEqual([["", "abc", "ab"], fibModule]);
  const refusedNext = rounds(["b"], (on) => (on === "" ? ["SC1090"] : on === "abc" ? bad : ["SC2002"]));
  expect(codes(refusedNext.result)).toEqual(["SC2002"]);
  const last = rounds(["c"], (on) => (on === "" ? ["SC1090"] : bad));
  expect([last.sets, last.result.module, codes(last.result)]).toEqual([["", "abc"], null, ["SC1090"]]);
});

test("what the lowering without lifts throws goes out", () => {
  expect(() => rounds(["a"], () => "throws")).toThrow("died with ");
});

test("an earlier lift whose use only the lifted code holds is on by then", () => {
  const ways: string[] = [];
  const result = liftingRefusals(new RefusalLifts<Name>(ORDER), undefined, (lifts) => {
    const outer = lifts.takes("b");
    const inner = outer && lifts.takes("a");
    ways.push(`${outer} ${inner}`);
    return { module: inner ? fibModule : null, diagnostics: [] } as unknown as LowerResult;
  });
  expect(ways).toEqual(["false false", "true true"]);
  expect(result.module).not.toBeNull();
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

test("a build that fails after the lowering is made again with the older sets", async () => {
  const says = (ok: boolean, what: string): CompileResult => ({ ok, what }) as unknown as CompileResult;
  const REFUSED = [{ code: "SC1090" }] as unknown as LowerResult["diagnostics"];
  /** Builds with the lifts of `works`; one of more has fewer to try. */
  const building = (works: number, how: { throws?: boolean; crossed?: boolean; lifts?: boolean } = {}) => {
    const tried: (number | undefined)[] = [];
    const result = buildProgram(async (added) => {
      const { mostLifts, ambientUnions } = addedOptions(added);
      tried.push(mostLifts);
      const on = mostLifts ?? 3;
      const crossed = how.crossed === true && ambientUnions;
      const lifted = how.lifts === false ? {} : { fewerLifts: on - 1, refusedAs: REFUSED };
      noteAdded(added, { ...lifted, ambientUnions: crossed } as unknown as LowerResult, () => new Map());
      if (on !== works && how.throws === true) throw new Error(`failed ${on}`);
      return says(on === works, `${on}`);
    });
    return { tried, result };
  };
  const first = building(3);
  expect(await first.result).toEqual(says(true, "3"));
  expect(first.tried).toEqual([undefined]);
  const last = building(1);
  expect(await last.result).toEqual(says(true, "1"));
  expect(last.tried).toEqual([undefined, 2, 1]);
  expect(await building(1, { throws: true }).result).toEqual(says(true, "1"));
  const crossing = building(2, { crossed: true });
  expect(await crossing.result).toEqual(says(true, "2"));
  expect(crossing.tried).toEqual([undefined, undefined, 2]);
  // None builds: the first build's own failure, or the refusal for a crash.
  expect(await building(9).result).toEqual(says(false, "3"));
  expect(await building(9, { throws: true }).result).toEqual({ ok: false, diagnostics: REFUSED, sourceTexts: new Map() });
  // A crash of a program without lifts is one.
  await expect(building(9, { throws: true, lifts: false }).result).rejects.toThrow("failed 3");
});
