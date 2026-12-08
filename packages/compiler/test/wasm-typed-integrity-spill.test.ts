/* SEMANTICS.md S156: hierarchies whose per-instance presence record needs
 * more than the level slot's 30 bits (frontend/lowering/integrity-presence.ts).
 *
 * A field whose only write is its constructor's top-level assignment is
 * counted in order even when `this` escapes first, and the floating bits
 * that do not fit beside the count spill into extra i32 words of that
 * hierarchy alone (backend/wasm/assembler/integrity/typed-integrity.ts).
 * Each row runs on both WasmGC lanes against Node. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-integrity-spill-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ROWS: Row[] = [
  {
    // `this` escapes into a registry before 31 top-level assignments, each
    // the field's only write but one: 30 fields count in order, f5 floats.
    id: "escape-before-only-write",
    src: `export {};
const registry: D[] = [];
class D { declare f1: number; declare f2: number; declare f3: number; declare f4: number; declare f5: number; declare f6: number; declare f7: number; declare f8: number; declare f9: number; declare f10: number; declare f11: number; declare f12: number; declare f13: number; declare f14: number; declare f15: number; declare f16: number; declare f17: number; declare f18: number; declare f19: number; declare f20: number; declare f21: number; declare f22: number; declare f23: number; declare f24: number; declare f25: number; declare f26: number; declare f27: number; declare f28: number; declare f29: number; declare f30: number; declare f31: number;
  constructor() { registry.push(this); this.f1 = 1; this.f2 = 2; this.f3 = 3; this.f4 = 4; this.f5 = 5; this.f6 = 6; this.f7 = 7; this.f8 = 8; this.f9 = 9; this.f10 = 10; this.f11 = 11; this.f12 = 12; this.f13 = 13; this.f14 = 14; this.f15 = 15; this.f16 = 16; this.f17 = 17; this.f18 = 18; this.f19 = 19; this.f20 = 20; this.f21 = 21; this.f22 = 22; this.f23 = 23; this.f24 = 24; this.f25 = 25; this.f26 = 26; this.f27 = 27; this.f28 = 28; this.f29 = 29; this.f30 = 30; this.f31 = 31; } }
const d = new D(); Object.freeze(d);
console.log(d.f1, d.f31, Object.isFrozen(d), registry.length);
try { d.f5 = 0; } catch (e) { console.log((e as Error).message); }
`,
  },
  {
    // 31 declared fields first written in a method: 31 floating bits, one
    // past the level slot, so the hierarchy gets one spill word.
    id: "init-method-31-fields",
    src: `export {};
class D { declare f1: number; declare f2: number; declare f3: number; declare f4: number; declare f5: number; declare f6: number; declare f7: number; declare f8: number; declare f9: number; declare f10: number; declare f11: number; declare f12: number; declare f13: number; declare f14: number; declare f15: number; declare f16: number; declare f17: number; declare f18: number; declare f19: number; declare f20: number; declare f21: number; declare f22: number; declare f23: number; declare f24: number; declare f25: number; declare f26: number; declare f27: number; declare f28: number; declare f29: number; declare f30: number; declare f31: number;
  init(): void { this.f1 = 1; this.f2 = 2; this.f3 = 3; this.f4 = 4; this.f5 = 5; this.f6 = 6; this.f7 = 7; this.f8 = 8; this.f9 = 9; this.f10 = 10; this.f11 = 11; this.f12 = 12; this.f13 = 13; this.f14 = 14; this.f15 = 15; this.f16 = 16; this.f17 = 17; this.f18 = 18; this.f19 = 19; this.f20 = 20; this.f21 = 21; this.f22 = 22; this.f23 = 23; this.f24 = 24; this.f25 = 25; this.f26 = 26; this.f27 = 27; this.f28 = 28; this.f29 = 29; this.f30 = 30; this.f31 = 31; } }
const d = new D(); d.init(); Object.freeze(d);
console.log(d.f1, d.f31, Object.isFrozen(d));
try { d.f5 = 0; } catch (e) { console.log((e as Error).message); }
try { d.f31 = 0; } catch (e) { console.log((e as Error).message); }
const u = new D(); Object.preventExtensions(u);
console.log(Object.isFrozen(u), Object.isSealed(u));
try { u.f31 = 3; } catch (e) { console.log((e as Error).message); }
`,
  },
  {
    // 65 floating fields: 30 bits in the level slot and two spill words;
    // queries, adds, writes to frozen fields and a subclass's define of a
    // spilled base field, each against Node.
    id: "two-spill-words",
    src: `export {};
// 65 fields assigned in any order: 30 bits beside the level, then two
// spill words (30 + 5).
class D { declare f1: number; declare f2: number; declare f3: number; declare f4: number; declare f5: number; declare f6: number; declare f7: number; declare f8: number; declare f9: number; declare f10: number; declare f11: number; declare f12: number; declare f13: number; declare f14: number; declare f15: number; declare f16: number; declare f17: number; declare f18: number; declare f19: number; declare f20: number; declare f21: number; declare f22: number; declare f23: number; declare f24: number; declare f25: number; declare f26: number; declare f27: number; declare f28: number; declare f29: number; declare f30: number; declare f31: number; declare f32: number; declare f33: number; declare f34: number; declare f35: number; declare f36: number; declare f37: number; declare f38: number; declare f39: number; declare f40: number; declare f41: number; declare f42: number; declare f43: number; declare f44: number; declare f45: number; declare f46: number; declare f47: number; declare f48: number; declare f49: number; declare f50: number; declare f51: number; declare f52: number; declare f53: number; declare f54: number; declare f55: number; declare f56: number; declare f57: number; declare f58: number; declare f59: number; declare f60: number; declare f61: number; declare f62: number; declare f63: number; declare f64: number; declare f65: number;
  set(i: number, v: number): void {
    switch (i) {
      case 1: this.f1 = v; break;
      case 2: this.f2 = v; break;
      case 3: this.f3 = v; break;
      case 4: this.f4 = v; break;
      case 5: this.f5 = v; break;
      case 6: this.f6 = v; break;
      case 7: this.f7 = v; break;
      case 8: this.f8 = v; break;
      case 9: this.f9 = v; break;
      case 10: this.f10 = v; break;
      case 11: this.f11 = v; break;
      case 12: this.f12 = v; break;
      case 13: this.f13 = v; break;
      case 14: this.f14 = v; break;
      case 15: this.f15 = v; break;
      case 16: this.f16 = v; break;
      case 17: this.f17 = v; break;
      case 18: this.f18 = v; break;
      case 19: this.f19 = v; break;
      case 20: this.f20 = v; break;
      case 21: this.f21 = v; break;
      case 22: this.f22 = v; break;
      case 23: this.f23 = v; break;
      case 24: this.f24 = v; break;
      case 25: this.f25 = v; break;
      case 26: this.f26 = v; break;
      case 27: this.f27 = v; break;
      case 28: this.f28 = v; break;
      case 29: this.f29 = v; break;
      case 30: this.f30 = v; break;
      case 31: this.f31 = v; break;
      case 32: this.f32 = v; break;
      case 33: this.f33 = v; break;
      case 34: this.f34 = v; break;
      case 35: this.f35 = v; break;
      case 36: this.f36 = v; break;
      case 37: this.f37 = v; break;
      case 38: this.f38 = v; break;
      case 39: this.f39 = v; break;
      case 40: this.f40 = v; break;
      case 41: this.f41 = v; break;
      case 42: this.f42 = v; break;
      case 43: this.f43 = v; break;
      case 44: this.f44 = v; break;
      case 45: this.f45 = v; break;
      case 46: this.f46 = v; break;
      case 47: this.f47 = v; break;
      case 48: this.f48 = v; break;
      case 49: this.f49 = v; break;
      case 50: this.f50 = v; break;
      case 51: this.f51 = v; break;
      case 52: this.f52 = v; break;
      case 53: this.f53 = v; break;
      case 54: this.f54 = v; break;
      case 55: this.f55 = v; break;
      case 56: this.f56 = v; break;
      case 57: this.f57 = v; break;
      case 58: this.f58 = v; break;
      case 59: this.f59 = v; break;
      case 60: this.f60 = v; break;
      case 61: this.f61 = v; break;
      case 62: this.f62 = v; break;
      case 63: this.f63 = v; break;
      case 64: this.f64 = v; break;
      case 65: this.f65 = v; break;
    }
  } }
class E extends D { f64 = 9; }
function tryIt(what: string, f: () => void): void {
  try { f(); console.log(what, "ok"); } catch (e) { console.log(what, (e as Error).message); }
}
// Only a second-spill-word field is a property.
const a = new D(); a.set(62, 62); Object.preventExtensions(a);
console.log("a", Object.isFrozen(a), Object.isSealed(a), Object.isExtensible(a));
tryIt("a.f62 =", () => { a.f62 = 1; });
tryIt("a.f61 =", () => { a.f61 = 1; });
tryIt("a.f1 =", () => { a.f1 = 1; });
console.log(a.f62);
// Nothing set: no property at all.
const b = new D(); Object.preventExtensions(b);
console.log("b", Object.isFrozen(b), Object.isSealed(b));
// One field in each word, then sealed and frozen.
const c = new D(); c.set(3, 3); c.set(40, 40); c.set(65, 65); Object.seal(c);
console.log("c", Object.isFrozen(c), Object.isSealed(c));
tryIt("c.f40 =", () => { c.f40 = 4; });
tryIt("c.f41 =", () => { c.f41 = 4; });
Object.freeze(c);
console.log("c", Object.isFrozen(c));
tryIt("c.f65 =", () => { c.f65 = 0; });
tryIt("c.f3 =", () => { c.f3 = 0; });
tryIt("c.f33 =", () => { c.f33 = 0; });
console.log(c.f3, c.f40, c.f65);
// A subclass's define of a spilled base field makes it a property.
const e = new E(); Object.preventExtensions(e);
console.log("e", e.f64, Object.isFrozen(e), Object.isSealed(e));
tryIt("e.f64 =", () => { e.f64 = 1; });
tryIt("e.f63 =", () => { e.f63 = 1; });
Object.freeze(e);
console.log("e", Object.isFrozen(e));
tryIt("e.f64 =", () => { e.f64 = 2; });
console.log(e.f64);
`,
  },
  {
    // Three defines in order (a 2-bit count) beside 30 floating fields: 28
    // bits fit in the level slot above the count, two spill.
    id: "count-and-spill",
    src: `export {};
class D { a = 1; b = 2; c = 3; declare g1: number; declare g2: number; declare g3: number; declare g4: number; declare g5: number; declare g6: number; declare g7: number; declare g8: number; declare g9: number; declare g10: number; declare g11: number; declare g12: number; declare g13: number; declare g14: number; declare g15: number; declare g16: number; declare g17: number; declare g18: number; declare g19: number; declare g20: number; declare g21: number; declare g22: number; declare g23: number; declare g24: number; declare g25: number; declare g26: number; declare g27: number; declare g28: number; declare g29: number; declare g30: number;
  set(i: number, v: number): void {
    switch (i) {
      case 1: this.g1 = v; break;
      case 2: this.g2 = v; break;
      case 3: this.g3 = v; break;
      case 4: this.g4 = v; break;
      case 5: this.g5 = v; break;
      case 6: this.g6 = v; break;
      case 7: this.g7 = v; break;
      case 8: this.g8 = v; break;
      case 9: this.g9 = v; break;
      case 10: this.g10 = v; break;
      case 11: this.g11 = v; break;
      case 12: this.g12 = v; break;
      case 13: this.g13 = v; break;
      case 14: this.g14 = v; break;
      case 15: this.g15 = v; break;
      case 16: this.g16 = v; break;
      case 17: this.g17 = v; break;
      case 18: this.g18 = v; break;
      case 19: this.g19 = v; break;
      case 20: this.g20 = v; break;
      case 21: this.g21 = v; break;
      case 22: this.g22 = v; break;
      case 23: this.g23 = v; break;
      case 24: this.g24 = v; break;
      case 25: this.g25 = v; break;
      case 26: this.g26 = v; break;
      case 27: this.g27 = v; break;
      case 28: this.g28 = v; break;
      case 29: this.g29 = v; break;
      case 30: this.g30 = v; break;
    }
  } }
function tryIt(what: string, f: () => void): void {
  try { f(); console.log(what, "ok"); } catch (e) { console.log(what, (e as Error).message); }
}
const d = new D(); d.set(28, 28); d.set(29, 29); Object.preventExtensions(d);
console.log(Object.isFrozen(d), Object.isSealed(d));
tryIt("g29 =", () => { d.g29 = 1; });
tryIt("g30 =", () => { d.g30 = 1; });
tryIt("g27 =", () => { d.g27 = 1; });
Object.freeze(d);
tryIt("g28 =", () => { d.g28 = 0; });
tryIt("a =", () => { d.a = 0; });
console.log(d.a, d.g28, d.g29, Object.isFrozen(d));
`,
  },
];

describe("S156 presence spill rows against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

/** The presence stores (typedDefined) of each function of `src`'s IR. */
async function storesOf(id: string, src: string): Promise<(fn: string) => { set: number; keep: number; word: number; guarded: boolean }[]> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
  expect(res.ok, res.ok ? "" : res.diagnostics.map((d) => d.message).join("\n")).toBe(true);
  const ir = JSON.parse(readFileSync(join(dir, "main.ir.json"), "utf8")) as { functions: { name: string; body: unknown }[] };
  type S = { set: number; keep: number; word: number; guarded: boolean };
  const walk = (n: unknown): S[] => {
    if (n === null || typeof n !== "object") return [];
    const r = n as Record<string, unknown>;
    const here = r["kind"] === "typedDefined" ? [{ set: r["set"] as number, keep: r["keep"] as number, word: (r["word"] as number | undefined) ?? 0, guarded: r["guarded"] === true }] : [];
    return [...here, ...Object.values(r).flatMap(walk)];
  };
  return (fn) => walk(ir.functions.find((f) => f.name === fn)?.body);
}

describe("S156 presence words: where the bits go", () => {
  test("an escape before a field's only write leaves it counted in order, in the level slot", async () => {
    const of = await storesOf("escape", ROWS[0]!.src);
    const ctor = of("%D.constructor");
    // 30 count stores (f5 is written again after construction, so it
    // floats: bit 2^5 above the 5-bit count, set after its assignment).
    expect(ctor.filter((s) => s.keep === 32 && s.guarded).map((s) => s.set)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(ctor.filter((s) => s.set === 32)).toEqual([{ set: 32, keep: 2 ** 30 - 1, word: 0, guarded: true }]);
    expect(ctor.every((s) => s.word === 0)).toBe(true);
  }, 600_000);

  test("floating bits past the level slot spill, 30 to a word", async () => {
    const of = await storesOf("spill", ROWS[2]!.src);
    const set = of("%D.set");
    const words = (w: number): number[] => set.filter((s) => s.word === w).map((s) => Math.log2(s.set));
    expect(words(0)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(words(1)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(words(2)).toEqual([0, 1, 2, 3, 4]);
    expect(set.every((s) => s.guarded && s.keep === 2 ** 30 - 1)).toBe(true);
    // E's define of f64 (the second spill word's bit 3) is one store there.
    expect(of("%E.constructor")).toEqual([{ set: 8, keep: 2 ** 30 - 1, word: 2, guarded: false }]);
  }, 600_000);
});
