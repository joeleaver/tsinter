/* A lowering pass that would repeat the one before it is left out
 * (skip-pass.test.ts), in the lowerings of the last step: with closed slots
 * (SEMANTICS.md S173), record families (S179), fields known as optional from
 * the start (S091 (b)) and the further rounds of object rests (GH #307).
 *
 * The passes compared differ in the types with named members alone: everything
 * else a pass is given is the same for both (lower-entry.ts lowerPass). The
 * INPUT rows hold that to it, one input each. They compare EVERY pass with one
 * made again, so also those that found no new type; the two must be equal, and
 * must not be once the second one lacks the input. (The comparison's error can go
 * unheard in a round, so they read PassCheck.differs.) */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { LiveTypes } from "../src/frontend/lowering/array-extras/live-types.js";
import { ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { describe as described, type LoweredPass, type MadeAgain, PassCheck, setPassCheck } from "../src/frontend/lowering/pass-check.js";
import { VoidParameters } from "../src/frontend/lowering/void-loss/void-parameters.js";
import { scratchDir } from "./top10-paperclip-rows.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = scratchDir("skip-pass-last-step");
afterEach(() => {
  setPassCheck(null);
  vi.restoreAllMocks();
});

/** An array type whose values may carry `tag`: a pass finds it. */
const TAGGED = `interface Tagged extends Array<number> { tag?: string }
function tagged(): Tagged { const t: Tagged = [1, 2]; t.tag = "x"; return t; }
console.log(tagged().length);
`;
/** Needs a closed slot; the type of `first` gets its `?` late. */
const STORE = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
interface Store { m<T extends Base>(t: string): { k: number; z?: number; first?: T }; n: number }
const s = { m(t: string): { k: number; z?: number; first: Item | undefined } { const f: Item | undefined = [it].find((i) => i.id === t); return { first: f, k: 1 }; }, n: 1 } as Store;
for (const k of ["x", "z"]) console.log(s.m<Item>(k));
`;
/** An object rest of a class that asks for a slot, so for a further round. */
const CLASS_REST = `class C1 { n = 1; a = 1 }
class C2 extends C1 { b = 2 }
const c0: C1 = [new C1(), new C2()][it.id.length]!;
const { n, ...r0 } = c0;
console.log(r0);
`;
/** Needs a closed slot, for an overloaded member. */
const OVER = `interface One { readonly blueprint: string }
interface Row { readonly comp: string; readonly row: string }
interface Over { get(name: string): One; get(comp: string, row: string): Row }
function f(name: string): One;
function f(comp: string, row: string): Row;
function f(name: string, row?: string): One | Row { return row !== undefined ? { comp: name, row } : { blueprint: name }; }
const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint, over.get("b", "c").row);
`;
/** Needs a family: `list[0]` is `a` itself. */
const FAMILY = `interface A { w: number; k: number }
interface B { w: number; k: number; s?: string }
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
`;

const ROWS: Row[] = [
  { id: "closed-slot", src: TAGGED + OVER },
  { id: "late-field", src: TAGGED + STORE },
  { id: "rest-rounds", src: TAGGED + STORE + CLASS_REST },
  { id: "family", src: TAGGED + FAMILY },
  { id: "family-and-slot", src: TAGGED + FAMILY + OVER },
].map((r) => ({ ...r, src: `${r.src}export {};\n` }));

async function build(row: Row, to: PassCheck | null): Promise<unknown> {
  // One folder for every build of a row: messages and bytes can name it.
  const dir = join(scratch, row.id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts"), outPath = join(dir, "p.wasm");
  writeFileSync(entry, row.src);
  rmSync(outPath, { force: true });
  setPassCheck(to);
  try {
    const res = await compile(entry, { outPath, outDir: dir, backend: "wasm" });
    return res.ok ? readFileSync(outPath).toString("base64") : res.diagnostics.map((d) => [d.code, d.message, d.hint, d.loc]);
  } finally {
    setPassCheck(null);
  }
}

/** Counts, and apart from that the passes left out of the last step's own
 * lowerings: each row leaves one out of an ordinary lowering too. */
class StepCount extends PassCheck {
  leftOutOfStep = 0;

  constructor() {
    super("count");
  }

  override leavesOut(why: MadeAgain | null, kept: LoweredPass, again: () => LoweredPass): boolean {
    const { typeCtx, shapes } = kept.emit;
    if (why === null && (typeCtx.soleLiterals !== undefined || shapes.families !== null)) this.leftOutOfStep++;
    return super.leavesOut(why, kept, again);
  }
}

describe("a pass left out of a lowering of the last step", () => {
  for (const row of ROWS) {
    test(`SL-${row.id}: the same bytes with it`, async () => {
      const never = new PassCheck("never"), count = new StepCount();
      const before = await build(row, never);
      expect(typeof before).toBe("string");
      expect(await build(row, count)).toBe(before);
      const compare = new PassCheck("compare");
      expect(await build(row, compare)).toBe(before);
      expect(compare.differs).toEqual([]);
      expect(count.leftOutOfStep).toBeGreaterThan(0);
      expect(never.passes).toBe(count.passes + count.leftOut);
    }, 240_000);
    for (const backend of ["wasm", "wasm-native"] as const) test(`SL-${row.id} on ${backend}`, () => check(row, backend), 240_000);
  }
});

/** Taken from a pass before it runs; or "level": made with no closed slots (the
 * type context they go into is fixed from then on). */
type Without = ((L: Lowerer) => void) | "level";

/** Compares every pass that has the input (`has`) with one made again. */
class EveryPass extends PassCheck {
  compared = 0;
  /** What the repeat told the objects that outlive a pass, where it is new. */
  readonly told: string[] = [];
  again = false;
  /** The closed slots of the running lowering. */
  slots: ClosedSlots | null = null;

  constructor(readonly has: (L: Lowerer) => boolean, private readonly voids: Set<VoidParameters>, private readonly noSlots: boolean) {
    super("compare");
  }

  override leavesOut(why: MadeAgain | null, kept: LoweredPass, again: () => LoweredPass): boolean {
    if (!this.has(kept.emit)) return super.leavesOut(why, kept, () => kept);
    if (why === null) this.compared++;
    const before = shared(kept.emit, this.voids);
    const out = super.leavesOut(why, kept, () => {
      this.again = true;
      const slots = this.slots as { level: string } | null, level = slots?.level;
      if (this.noSlots && slots !== null) slots.level = "none";
      try {
        return again();
      } finally {
        this.again = false;
        if (slots !== null) slots.level = level!;
      }
    });
    const after = shared(kept.emit, this.voids);
    after.forEach((text, i) => { if (text !== before[i]) this.told.push(`${before[i]} -> ${text}`); });
    return out;
  }
}

/** What passes told the objects of their lowering (LowererMode) that all of
 * them share. */
function shared(L: Lowerer, voids: Set<VoidParameters>): string[] {
  const { places, pairs, grew, unsafe } = L.recordFamilies as unknown as { places: Map<string, [string, string][] | null>; pairs: unknown[]; grew: boolean; unsafe: string | null };
  return [
    // (A place met again lists its pairs again; whoever asks, asks for every one.)
    ["families", [...places].map(([at, names]) => [at, names === null ? null : [...new Set(names.map((n) => n.join()))]]), pairs, grew, unsafe],
    ["tuples", L.tupleArms.found, L.tupleArms.acted, L.tupleArms.lost, L.tupleArms.places],
    ["generics", L.generics.losesAny(), L.generics.leftOut, L.generics.sites, L.generics.twins],
    ["ambient", [...voidless(L.ambientUnions)]],
    ["defaults", L.keptDefaults.found],
    ["lifts", L.refusalLifts.asked],
    ["voids", [...voids].map((v) => (v as unknown as { dropped: Map<unknown, unknown> }).dropped)],
  ].map((x) => described(x));
}
const voidless = (a: Lowerer["ambientUnions"]): Iterable<unknown> => (a as unknown as { uses: Map<string, unknown> }).uses;

const INPUTS: { id: string; row: string; has: (L: Lowerer) => boolean; without: Without }[] = [
  { id: "closed slots", row: "closed-slot", has: (L) => L.typeCtx.soleLiterals !== undefined, without: "level" },
  { id: "record families", row: "family", has: (L) => L.shapes.families !== null, without: (L) => { L.shapes.families = null; } },
  { id: "fields known as optional", row: "late-field", has: (L) => L.optionalLive.size > 0, without: (L) => { L.shapes.knownOptional = L.unions.knownOptional = null; } },
  // RestKeys.unmet: the round starts without the `?`s no type has brought yet.
  { id: "a rest's round without its late fields", row: "rest-rounds", has: (L) => forgotten(L).length > 0 || late.has(L), without: (L) => L.shapes.recallOptional() },
];
const forgotten = (L: Lowerer): unknown[] => (L.shapes as unknown as { forgotten: unknown[] }).forgotten;
/** The passes that started with forgotten fields: none are left at the end. */
const late = new WeakSet<Lowerer>();

describe("INPUT what a pass of the last step is given", () => {
  for (const { id, row, has, without } of INPUTS) {
    const compare = async (spoil: boolean): Promise<EveryPass> => {
      const voids = new Set<VoidParameters>();
      const every = new EveryPass(has, voids, spoil && without === "level");
      const on = Object.getOwnPropertyDescriptor(ClosedSlots.prototype, "on")!.get!;
      // (Each arm round asks, before its first pass.)
      vi.spyOn(ClosedSlots.prototype, "on", "get").mockImplementation(function (this: ClosedSlots) {
        every.slots = this;
        return on.call(this) as boolean;
      });
      const { startIn } = VoidParameters.prototype;
      vi.spyOn(VoidParameters.prototype, "startIn").mockImplementation(function (this: VoidParameters, world) {
        voids.add(this);
        startIn.call(this, world);
      });
      const { run } = Lowerer.prototype;
      vi.spyOn(Lowerer.prototype, "run").mockImplementation(function (this: Lowerer) {
        if (forgotten(this).length > 0) late.add(this);
        if (spoil && every.again && without !== "level") without(this);
        return run.call(this);
      });
      // As if each pass had found a type it did not know (but where "unknown"
      // would have it made again without end).
      const { holdsAll } = LiveTypes.prototype;
      vi.spyOn(LiveTypes.prototype, "holdsAll").mockImplementation(function (this: LiveTypes, found) {
        return holdsAll.call(this, found) && this.grow(new Set()) !== null;
      });
      await build(ROWS.find((r) => r.id === row)!, every);
      return every;
    };

    test(`SL-INPUT ${id}: a pass with it, made again, is equal and tells nothing new`, async () => {
      const every = await compare(false);
      expect(every.compared).toBeGreaterThan(0);
      expect(every.told).toEqual([]);
      expect(every.differs).toEqual([]);
    }, 240_000);

    test(`SL-INPUT ${id}: one made again without it is not`, async () => {
      const { differs } = await compare(true);
      expect(differs).not.toEqual([]);
      // By what it made, not by a crash of the spoiled pass.
      expect(differs.filter((d) => d.startsWith("the error of"))).toEqual([]);
    }, 240_000);
  }
});
