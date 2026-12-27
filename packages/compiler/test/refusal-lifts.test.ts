/* Which lowering a program with lifted refusals ends in
 * (frontend/lowering/refusal-lifts.ts), over lowerings made up here. What the
 * rule does to real programs: wasm-union-field-after-typeof.test.ts. */
import { expect, test } from "vitest";
import { type LibHostState, setLibHost } from "../src/frontend/lib-host.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { liftingRefusals, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";

const ORDER = ["a", "b", "c"] as const;
type Name = (typeof ORDER)[number];

/** Lowers a program that meets the uses of `asks` in turn, each in every
 * lowering, and is refused by one that is not lifted, or by `other`. Answers
 * what each lowering lifted, and whether the last built. */
function lowered(asks: readonly Name[], how: { other?: boolean; dropped?: boolean } = {}): { ways: string[]; builds: boolean } {
  const ways: string[] = [];
  const result = liftingRefusals(new RefusalLifts<Name>(ORDER), (lifts) => {
    const refused = asks.filter((name) => !lifts.takes(name));
    ways.push(asks.filter((name) => !refused.includes(name)).join(""));
    const builds = how.dropped === true || (refused.length === 0 && how.other !== true);
    return { module: builds ? {} : null, diagnostics: refused } as unknown as LowerResult;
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

test("one that is refused is lowered again with the use compiled", () => {
  expect(lowered(["b"])).toEqual({ ways: ["", "b"], builds: true });
  expect(lowered(["b"], { other: true })).toEqual({ ways: ["", "b"], builds: false });
});

test("a later lift is tried only where the earlier ones do not do", () => {
  expect(lowered(["c", "a"])).toEqual({ ways: ["", "a", "ca"], builds: true });
  const ways: boolean[] = [];
  liftingRefusals(new RefusalLifts<Name>(ORDER), (lifts) => {
    const first = lifts.takes("a");
    const second = lifts.takes("c");
    ways.push(second);
    return { module: first ? {} : null } as unknown as LowerResult;
  });
  expect(ways).toEqual([false, false]);
});

test("the host functions are those of the lowering that is kept", () => {
  const used = new Map<string, { module: string; name: string }>();
  setLibHost({ used, imports: () => [...used.values()] } as unknown as LibHostState);
  try {
    let n = 0;
    liftingRefusals(new RefusalLifts<Name>(ORDER), (lifts) => {
      const builds = lifts.takes("a");
      used.set(`f${++n}`, { module: "m", name: `f${n}` });
      return { module: builds ? {} : null } as unknown as LowerResult;
    });
    expect([...used.keys()]).toEqual(["f2"]);
  } finally {
    setLibHost(null);
  }
});
