/* The lifts a refused walk lacked come on together (frontend/lowering/
 * lowering-walks.ts, TOGETHER), over every mix of three lifts, made up here:
 * which sets of lifts build, and how the first walk and the further ones meet
 * each lift that is off. Each is compared with the walks one by one, written
 * down here once more (`reference`) and never taken from the code. */
import { expect, test } from "vitest";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { LATER, type Switch } from "../src/frontend/lowering/lowering-rounds.js";
import { type RoundSeen, tryWalks } from "../src/frontend/lowering/lowering-walks.js";
import { PhantomsRuledOut } from "../src/frontend/lowering/phantom-lift.js";
import { type Lift, RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import type { SrcLoc } from "../src/ir/nodes.js";
import { fibModule } from "./fixtures/fib-ir.js";

/** The last is one whose walks have no say in what the program says. */
const LIFTS: readonly Lift[] = ["search for a dynamic value", "keys of a spread in a map slot", "map result that fills a tuple"];
const ALL = [1, 2, 4];
const SETS = [0, 1, 2, 3, 4, 5, 6, 7];
/** How a walk meets a lift that is off: not at all, where nothing is refused, at
 * a refusal, or without a place. */
type Met = "no" | "elsewhere" | "lacked" | "unplaced";

interface Program {
  /** By set of lifts. */
  readonly ends: readonly ("built" | "refused" | "threw")[];
  readonly met: (on: number, lift: number) => Met;
}
const asks = (p: Program, on: number): number[] => ALL.filter((lift) => (on & lift) === 0 && p.met(on, lift) !== "no");
/** What a refused walk says: something of its own where an odd number is on, the
 * lifts it lacks, and a mistake that no lift takes away. */
const saysOf = (p: Program, on: number): string[] => [...([1, 2, 4, 7].includes(on) && on !== 1 ? [`own ${on}`] : []), ...ALL.filter((l) => (on & l) === 0 && p.met(on, l) === "lacked").map((l) => `needs ${l}`), "mistake"];

interface Outcome {
  /** The lifts of the module, or what is said. */
  readonly answer: number | string;
  readonly older: number | null;
  readonly walks: readonly number[];
  readonly heard: string;
}

/** One by one: the order there was before. */
function reference(p: Program): Outcome {
  const walks = [0];
  const heard = new Set(asks(p, 0));
  if (heard.size === 0) return { answer: saysOf(p, 0).join(), older: null, walks, heard: "" };
  let said = saysOf(p, 0);
  let on = 0;
  let last = 0;
  const outcome = (answer: number | string, older: number | null): Outcome => ({ answer, older, walks, heard: [...heard].sort().join() });
  for (;;) {
    const next = [...heard].filter((l) => (on & l) === 0).sort()[0];
    if (next === undefined) return outcome(said.join(), null);
    last = next;
    on += next;
    walks.push(on);
    for (const l of asks(p, on)) heard.add(l);
    if (p.ends[on] === "built") break;
    const now = saysOf(p, on);
    if (p.ends[on] === "refused" && on < 4 && now.length < said.length && now.every((d) => said.includes(d))) said = now;
  }
  const older = Math.log2(Math.max(...ALL.filter((l) => (on & l) !== 0)));
  for (const lift of ALL) {
    if (lift === last || (on & lift) === 0) continue;
    walks.push(on - lift);
    for (const l of asks(p, on - lift)) heard.add(l);
    if (p.ends[on - lift] === "built") on -= lift;
  }
  return outcome(on, older);
}

function tried(p: Program, together = true): Outcome & { together: boolean } {
  const walks: number[] = [];
  const heard = new Set<number>();
  const bit = (s: Switch): number => 1 << LIFTS.indexOf(s as Lift);
  const got = tryWalks(1, LIFTS, 1, (later, _first, note) => {
    const on = later.reduce((bits, l) => bits + bit(l), 0);
    walks.push(on);
    const off = asks(p, on);
    const how = (met: Met): Lift[] => off.filter((l) => p.met(on, l) === met).map((l) => LIFTS[Math.log2(l)]!);
    note(new Set(off.map((l) => LIFTS[Math.log2(l)]!)));
    const end = p.ends[on]!;
    if (end === "threw") throw new Error(`died with ${on}`);
    const lacked = new Map(how("lacked").map((l) => [l, []]));
    const seen: RoundSeen = { round: 1, end, refusals: 1, asked: new Set(), lacked, unexplained: how("unplaced").length > 0, unplaced: new Set(how("unplaced")), ms: 0 };
    const built = end === "built" ? ({ module: fibModule, diagnostics: [], on } as unknown as LowerResult) : null;
    return { seen: [seen], built, refusal: () => ({ module: null, diagnostics: saysOf(p, on).map((code) => ({ code })) }) as unknown as LowerResult };
  }, { together, heard: (met) => met.forEach((s) => heard.add(bit(s))) });
  const { built } = got;
  return {
    answer: built !== null ? (built as unknown as { on: number }).on : got.refusal().diagnostics.map((d) => d.code as string).join(),
    older: built?.lift?.older ?? null,
    walks,
    heard: [...heard].sort().join(),
    together: built?.lift?.together === true,
  };
}

/** Every program: which of the seven sets with a lift build, how the first walk
 * meets each lift, and how the further ones do. `fails`: how a set that does not
 * build ends. */
function* programs(firstMeets: readonly Met[], furtherMeet: readonly Met[], fails: "refused" | "threw"): Generator<Program> {
  const three = (of: readonly Met[]): Met[][] => of.flatMap((a) => of.flatMap((b) => of.map((c) => [a, b, c])));
  for (let builds = 0; builds < 128; builds++) {
    const ends = SETS.map((s) => (s > 0 && (builds & (1 << (s - 1))) !== 0 ? "built" as const : s === 0 ? "refused" as const : fails));
    for (const first of three(firstMeets)) for (const further of three(furtherMeet)) yield { ends, met: (on, lift) => (on === 0 ? first : further)[Math.log2(lift)]! };
  }
}
const mixes = function* (): Generator<Program> {
  yield* programs(["no", "elsewhere", "lacked", "unplaced"], ["no", "elsewhere", "lacked"], "refused");
  yield* programs(["no", "lacked"], ["no", "elsewhere", "unplaced"], "threw");
  yield* programs(["no", "lacked", "unplaced"], ["no", "lacked", "unplaced"], "refused");
};

test("the lifts are of the list", () => {
  expect(LIFTS.every((l) => LATER.includes(l))).toBe(true);
});

test("where the lifts together build nothing, the answer is that of the walks one by one, all of them made, and none twice but one whose module another took the place of", () => {
  const wrong: unknown[] = [];
  let count = 0;
  for (const p of mixes()) {
    const was = reference(p);
    const { together, walks, ...now } = tried(p);
    const { walks: before, ...then } = was;
    const builds = (s: number): boolean => p.ends[s] === "built";
    if (walks.some((s, i) => walks.slice(0, i).includes(s) && !(builds(s) && walks.slice(walks.lastIndexOf(s, i - 1) + 1, i).some(builds)))) wrong.push(["twice", p.ends, walks]);
    if (together) continue;
    count++;
    if (JSON.stringify(now) !== JSON.stringify(then) || !before.every((w) => walks.includes(w))) wrong.push([p.ends, before, walks, then, now]);
  }
  expect(wrong.slice(0, 3)).toEqual([]);
  expect(count).toBeGreaterThan(10_000);
});

test("one by one alone, it is that order, walk for walk", () => {
  const wrong: unknown[] = [];
  for (const p of mixes()) {
    const { together, ...now } = tried(p, false);
    const was = reference(p);
    // (A leave-out walk it has made before is not made again.)
    const walks = was.walks.filter((w, i) => was.walks.indexOf(w) === i);
    if (together || JSON.stringify(now) !== JSON.stringify({ ...was, walks })) wrong.push([p.ends, was, now]);
  }
  expect(wrong.slice(0, 3)).toEqual([]);
});

test("where they build, no program is lost, and another set of lifts stays on only for a known reason", () => {
  const wrong: unknown[] = [];
  const met = { same: 0, elsewhere: 0, harm: 0, metInBetween: 0 };
  for (const p of mixes()) {
    const now = tried(p);
    if (!now.together) continue;
    const was = reference(p);
    const on = now.answer as number;
    const builds = (s: number): boolean => p.ends[s] === "built";
    if (!builds(on)) wrong.push(["no module", p.ends, now]);
    // Does a set that builds always build with more on?
    const grows = SETS.every((s) => !builds(s) || SETS.every((t) => (s & ~t) !== 0 || builds(t)));
    const ever = (how: Met): boolean => SETS.some((s) => ALL.some((l) => (s & l) === 0 && p.met(s, l) === how));
    if (was.answer === on) met.same++;
    else if (ever("elsewhere")) met.elsewhere++;
    else if (!grows) met.harm++;
    // One by one, a lift the first walk never met came on before one it lacked.
    else if (ALL.some((l) => p.met(0, l) === "no" && was.walks.some((w) => (w & l) !== 0 && w < now.walks[1]!))) met.metInBetween++;
    else wrong.push([p.ends, ALL.map((l) => [p.met(0, l), p.met(l === 1 ? 2 : 1, l)]), was, now]);
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(Object.values(met).every((n) => n > 0), JSON.stringify(met)).toBe(true);
});

test("at most three walks for each lift", () => {
  let most = 0;
  for (const p of mixes()) most = Math.max(most, tried(p).walks.length);
  expect(most).toBeLessThanOrEqual(3 * LIFTS.length);
});

test("a rule that refuses a module in a walk of lifts together ends only that way", () => {
  /** The first walk lacks the first and the third lift; both, or all three, build.
   * `rules`: the sets of lifts whose walk the rule ends, by throwing or not. */
  const run = (rules: readonly number[], throws: boolean, together = true) => {
    const walks: number[] = [];
    const got = tryWalks(1, LIFTS, 1, (later, _first, note) => {
      const on = later.reduce((bits, l) => bits + (1 << LIFTS.indexOf(l)), 0);
      walks.push(on);
      note(new Set(LIFTS.filter((l) => !later.includes(l))));
      if (throws && rules.includes(on)) throw new PhantomsRuledOut();
      const built = [5, 7].includes(on) && !rules.includes(on) ? ({ module: fibModule, diagnostics: [], on } as unknown as LowerResult) : null;
      const seen: RoundSeen = { round: 1, end: built === null ? "refused" : "built", refusals: 1, asked: new Set(), lacked: new Map(on === 0 ? [[LIFTS[0]!, []], [LIFTS[2]!, []]] : []), unexplained: false, unplaced: new Set(), ms: 0 };
      return { seen: [seen], built, refusal: () => ({ module: null, diagnostics: [] }) as unknown as LowerResult, ruledOut: () => rules.includes(on) };
    }, { together });
    return { on: (got.built as unknown as { on: number } | null)?.on ?? null, together: got.built?.lift?.together === true, walks };
  };
  for (const throws of [false, true]) {
    expect(run([], throws)).toEqual({ on: 5, together: true, walks: [0, 5, 1, 4] });
    // Refused together, or while a lift is left out: the way one by one, complete.
    expect(run([5], throws)).toEqual({ on: 7, together: false, walks: [0, 5, 1, 3, 7, 6] });
    expect(run([4], throws)).toEqual({ on: 5, together: false, walks: [0, 5, 1, 4, 3, 7, 6, 5] });
    // One by one it ends them all, or leaves the lifts on that were left.
    expect(run([3], throws)).toMatchObject({ on: 5, together: true });
    expect(run([3], throws, false)).toEqual({ on: null, together: false, walks: [0, 1, 3] });
    expect(run([6], throws, false)).toEqual({ on: 7, together: false, walks: [0, 1, 3, 7, 6] });
  }
});

/* WITHOUT A WALK (lowering/lift-evidence.ts). Walks of two rounds. The first
 * walk is refused in both, each lift at a place of its own; the three lifts
 * build in the second. */
type Told = Pick<RoundSeen, "evidence">;
const placeOf = (lift: Lift): SrcLoc[] => [{ file: "p.ts", start: LIFTS.indexOf(lift), end: 9 }];
const placed = (lifts: readonly Lift[]): Map<Lift, SrcLoc[]> => new Map(lifts.map((l) => [l, placeOf(l)]));
/** What a round tells where each lift shows that it is needed. */
const all = (on: readonly Lift[]): Told => ({ evidence: { used: new Set(on), compiled: placed(on), refusedFor: placed(LIFTS.filter((l) => !on.includes(l))) } });
function shows(tells: (on: readonly Lift[], round: number) => Told, { builds = [7], wins = 2, together = true, checks = false } = {}) {
  const walks: number[] = [];
  const checked: [number, boolean][] = [];
  const got = tryWalks(2, LIFTS, 1, (later, _first, note) => {
    const on = later.reduce((bits, l) => bits + (1 << LIFTS.indexOf(l)), 0);
    walks.push(on);
    const off = LIFTS.filter((l) => !later.includes(l));
    note(new Set(off));
    const built = builds.includes(on);
    const seen = (built ? [1, 2].slice(0, wins) : [1, 2]).map((round): RoundSeen => ({
      round, end: built && round === wins ? "built" : "refused", refusals: off.length, asked: new Set(off), lacked: placed(off), unexplained: false, unplaced: new Set(), ms: 0, ...tells(later, round),
    }));
    const module = { module: fibModule, diagnostics: [], on, lifted: seen.at(-1)!.evidence?.compiled } as unknown as LowerResult;
    return { seen, built: built ? module : null, refusal: () => ({ module: null, diagnostics: [] }) as unknown as LowerResult };
  }, { together, ...(checks ? { check: (lift, _on, without) => void checked.push([1 << LIFTS.indexOf(lift), without]) } : {}) });
  return { on: (got.built as unknown as { on: number }).on, walks, checked };
}
const K = LIFTS[1]!;
/** `all`, but for what round `round` tells of K where K is on. */
const but = (round: number, other: { used?: boolean; compiled?: SrcLoc[] }) => (on: readonly Lift[], n: number): Told => {
  const { evidence } = all(on);
  if (n !== round || !on.includes(K)) return { evidence: evidence! };
  const compiled = new Map(evidence!.compiled);
  if (other.compiled === undefined) compiled.delete(K);
  else compiled.set(K, other.compiled);
  return { evidence: { ...evidence!, used: new Set(on.filter((l) => l !== K || other.used !== false)), compiled } };
};

test("a lift that has shown that it is needed is not left out, together or one by one", () => {
  expect(shows(all)).toMatchObject({ on: 7, walks: [0, 7] });
  expect(shows(all, { together: false })).toMatchObject({ on: 7, walks: [0, 1, 3, 7] });
  // In a round before the module it may have done nothing at all.
  expect(shows(but(1, { used: false })).walks).toEqual([0, 7]);
});

test("one that has not is left out once", () => {
  expect(shows(() => ({})).walks).toEqual([0, 7, 3, 6, 5]);
  // Asked for in a round, and nothing of that kept: a trial that was dropped, a probe.
  expect(shows(but(1, {})).walks).toEqual([0, 7, 5]);
  expect(shows(but(2, {})).walks).toEqual([0, 7, 5]);
  // Did nothing in the round that built: that round builds without it too.
  expect(shows(but(2, { used: false }), { builds: [5, 7] })).toMatchObject({ on: 5, walks: [0, 7, 5] });
  // Compiled somewhere else than it was refused.
  expect(shows(but(2, { compiled: [{ file: "p.ts", start: 8, end: 9 }] })).walks).toEqual([0, 7, 5]);
  // The walk without it goes on after the round that built, and there nothing was refused for it.
  const later = (on: readonly Lift[], n: number): Told => (n === 2 && on.length === 0 ? { evidence: { ...all(on).evidence!, refusedFor: placed([LIFTS[0]!, LIFTS[2]!]) } } : all(on));
  expect(shows(later, { wins: 1 }).walks).toEqual([0, 7, 5]);
});

test("the check makes the walks that were saved, and changes nothing", () => {
  expect(shows(all, { checks: true })).toEqual({ on: 7, walks: [0, 7, 3, 6, 5], checked: [[4, false], [1, false], [2, false]] });
  expect(shows(all, { builds: [5, 7], checks: true })).toEqual({ on: 7, walks: [0, 7, 3, 6, 5], checked: [[4, false], [1, false], [2, true]] });
});

test("a refusal is held to be for a lift only where it can be for nothing else", () => {
  const at: SrcLoc = { file: "p.ts", start: 1, end: 2 };
  const told = (code: string, lifts: readonly Lift[]): Lift[] => {
    const met = new RefusalLifts();
    for (const l of lifts) met.takes(l, [at]);
    return [...met.evidenceOf({ module: null, diagnostics: [{ code, loc: at }] } as unknown as LowerResult).refusedFor.keys()];
  };
  expect(told("SC2002", [K])).toEqual([K]);
  // The use of a name whose declaration is refused; a type with a NoInfer in it.
  expect(told("SC2004", [K])).toEqual([]);
  expect(told("SC2001", [K])).toEqual([]);
  expect(told("SC2001", [LIFTS[0]!])).toEqual([LIFTS[0]]);
  expect(told("SC2002", [K, LIFTS[2]!])).toEqual([]);
});
