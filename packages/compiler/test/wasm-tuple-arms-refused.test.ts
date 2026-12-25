/* Programs that stay refused, with the text of the lowering that copies
 * their tuples (SEMANTICS.md S164; frontend/lowering/tuple-arms.ts): shared,
 * they would hold a copy, stop, or answer wrongly without a word. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import type { ScrDiagnostic } from "../src/diagnostics/registry/diagnostic.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { TupleArms } from "../src/frontend/lowering/tuple-arms.js";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** What a program refused with copies says: also where the lowering that
 * shares its tuples is refused in turn. */
const NULLISH = /'\?\?' where the default changes the result type \(left is '\[number, number\] \| undefined'/;

/** Refused with the tuples shared too: with the first lowering's text. */
const REFUSED: Row[] = [
  {
    id: "beside-an-operand-that-is-left-out",
    src: `import { execSync } from "node:child_process";
type T = [number, number];
const h: T = [1, 2]; const d = [0];
const f = (t: T | undefined): number => { const r: number[] = t ?? d; return r.length; };
const say = (): number => { console.log("said"); return 2; };
execSync("true", { windowsHide: say() > 1 });
console.log(f(h), f(undefined));`,
    nodeTypes: true,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "a-lost-operand-may-change-the-length",
    src: `import { execSync } from "node:child_process";
type T = [number, number];
const h: T = [1, 2]; const d = [0];
const f = (t: T | undefined): number[] => { const r: number[] = t ?? d; r[0] = 5; return r; };
const a = f(h);
const push = (): number => { a.push(3); return 2; };
execSync("true", { windowsHide: push() > 1 });
console.log(h.length);`,
    nodeTypes: true,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "elements-stored-otherwise",
    src: `type T = [number, number];
const h: T = [1, 2]; const d: (number | string)[] = ["x"];
const f = (t: T | undefined): (number | string)[] => { const r: (number | string)[] = t ?? d; r[0] = "w"; return r; };
console.log(f(h), h);`,
    refuses: /SC1090/,
    refusesText: /'\?\?' where the default changes the result type/,
  },
  {
    id: "another-copy-that-is-seen",
    src: `type T = [number, number];
const h: T = [1, 2]; const o: { t: T } = { t: h }; const e = [4];
const g = (t: T | undefined): number[] => { const r: number[] = t ?? e; r[1] = 44; return r; }; g(h);
const w: { t: number[] } = o; w.t[0] = 7;
console.log(h, o.t);`,
    refuses: /SC1090 SC1090/,
    refusesText: /'\{ t: \[number, number\] \}' value where '\{ t: number\[\] \}' is expected/,
  },
  {
    id: "a-list-of-unions-is-rebuilt",
    src: `type T = [number, number];
const h: T = [1, 2]; const l: (T | undefined)[] = [h, undefined]; const e = [4];
const g = (t: T | undefined): number[] => { const r: number[] = t ?? e; r[1] = 44; return r; }; g(h);
const w: (number[] | undefined)[] = l; w[0]![0] = 7;
console.log(h, l);`,
    refuses: /SC1090/,
    refusesText: NULLISH,
  },
  {
    id: "a-copy-of-a-copy-compared",
    src: `const keep: [number, number] = [2, 1]; const d: number[] = [3];
const t: [number, number] | undefined = [keep, undefined][0];
const l: unknown[] = [keep];
const r: number[] = t ?? d;
const w: readonly (number | string)[] = r;
const z: readonly (number | string | boolean)[] = w;
console.log(l[0] === z);`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "a-copy-of-a-copy-as-a-key",
    src: `const keep: [number, number] = [2, 1]; const d: number[] = [3];
const t: [number, number] | undefined = [keep, undefined][0];
const l = new Set<unknown>([keep]);
const r: number[] = t ?? d;
const w: readonly (number | string)[] = r;
const z: readonly (number | string | boolean)[] = w;
console.log(l.has(z));`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // There a refusal is a stop at run time, so nothing is lowered again.
    id: "a-program-with-javascript-in-it",
    src: `import { one } from "./one.js";
type T = [number, number];
const h: T = [1, 2]; const d = [one];
const f = (t: T | undefined): number[] | undefined => t;
f(h)![0] = 5; console.log(h, d);`,
    files: { "one.js": "export const one = 1;\n", "package.json": '{"type":"module"}' },
    tsconfig: '{"compilerOptions":{"strict":true,"allowJs":true,"checkJs":false}}',
    refuses: /SC1090/,
    refusesText: /'\[number, number\]' value where 'number\[\]' is expected: the slot would hold a COPY/,
  },
];

/** A tuple and its array, shared by a `??` that is refused with copies. */
const HEAD = `type P = [number, number]; type U = number[] | P | string;
const keep: P = [2, 1]; const none: number[] = [9]; const mk = (c: boolean): P | undefined => c ? keep : undefined;
const arr: number[] = mk(true) ?? none; arr[0] = 5;
`;

/** One object under two arms of a union, compared: by its arm it would not
 * be itself (GH #1025). */
const BY_ARM: Record<string, string> = {
  set: `const s = new Set<U>([keep]); s.add(arr); console.log(s.size, s.has(arr), s.delete(arr), s.size);`,
  map: `const m = new Map<U, string>(); m.set(keep, "t"); console.log(m.get(arr), m.has(arr)); m.set(arr, "a"); console.log(m.size, m.get(keep));`,
  weakset: `const s = new WeakSet<number[] | P>(); s.add(keep); console.log(s.has(arr));`,
  weakmap: `const s = new WeakMap<number[] | P, number>(); s.set(keep, 1); console.log(s.get(arr));`,
  union: `const a = new Set<U>([keep]), b = new Set<U>([arr]); console.log(a.union(b).size, a.intersection(b).size, a.difference(b).size, a.isSubsetOf(b), a.isDisjointFrom(b));`,
  groupby: `const l: U[] = [keep, arr]; const m = Map.groupBy(l, (x): U => x); console.log(m.size);`,
  includes: `const l: U[] = [keep]; console.log(l.includes(arr), l.indexOf(arr));`,
  tuplelist: `const l: [U, U] = [keep, "x"]; console.log(l.includes(arr), l.indexOf(arr));`,
  eq: `const f = (x: U, y: U): boolean => x === y; console.log(f(keep, arr), f(arr, keep));`,
  ne: `const f = (x: U, y: U): boolean => x !== y; console.log(f(keep, arr));`,
  eqplain: `const f = (x: U): boolean => x === keep; console.log(f(keep), f(arr));`,
  eqarr: `const f = (x: U): boolean => x === arr; console.log(f(keep), f(arr));`,
  switch: `const f = (x: U): string => { switch (x) { case "a": return "a"; case keep: return "keep"; default: return "other"; } }; console.log(f(keep), f(arr));`,
  objectis: `const f = (x: U, y: U): boolean => Object.is(x, y); console.log(f(keep, arr));`,
  filter: `const l: U[] = [keep, arr, keep]; console.log(l.filter((x, i) => l.indexOf(x) === i).length);`,
  uniq: `const l: U[] = [keep, arr, keep]; console.log([...new Set(l)].length);`,
  find: `const l: U[] = [keep]; console.log(l.findIndex((x) => x === arr), l.some((x) => x === arr));`,
  generic: `const has = <T,>(l: T[], x: T): boolean => l.includes(x); console.log(has<U>([keep], arr));`,
  opt: `const f = (x?: number[] | P, y?: number[] | P): boolean => x === y; console.log(f(keep, arr), f());`,
  record: `const o: { a: U; b: U } = { a: keep, b: arr }; console.log(o.a === o.b);`,
  class: `class C { constructor(readonly u: U) {} same(o: C): boolean { return this.u === o.u; } } console.log(new C(keep).same(new C(arr)));`,
  defprop: `const o: { [k: string]: number[] | P } = {}; Object.defineProperty(o, "k", { value: keep }); try { Object.defineProperty(o, "k", { value: arr }); console.log("ok"); } catch { console.log("threw"); }`,
  assignvalue: `let r: number[] = [0]; const q = (r = none.length > 0 ? keep : []); console.log(q === r);`,
  direct: `const t: P = [1, 2]; const a: number[] = t; const u: number[] | P = t; const v: number[] | P = a; console.log(u === v, u === a, u !== v, u !== a);`,
  directset: `const t: P = [1, 2]; const a: number[] = t; console.log(new Set<number[] | P>([t, a]).size);`,
  directfn: `const t: P = [1, 2]; const s = new Set<number[] | P>([t]); const m = new Map<number[] | P, number>([[t, 1]]); const f = (a: number[]): string => s.has(a) + " " + m.get(a); console.log(f(t));`,
};

/** Two values of one union asked for equal contents, which two of its arms can
 * have, shared or not (GH #1025). */
const DEEP: Record<string, string> = {
  one: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr));`,
  equal: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, [5, 1]), f(keep, "x"));`,
  list: `import * as assert from "node:assert"; const f = (x: U[], y: U[]): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f([keep], [arr]));`,
  not: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.notDeepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr));`,
  records: `import * as assert from "node:assert"; const f = (x: { a: number } | { a: number; b?: string }, y: { a: number } | { a: number; b?: string }): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f({ a: 1 }, { a: 1 }));`,
};

/** A default dropped because the cast's operand has a type without undefined
 * (GH #1026). */
const LOST_DEFAULT: Record<string, string> = {
  cast: `let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); const z: number[] = (t as P | undefined) ?? none; console.log(z === none);`,
  comma: `let t: P | undefined = [1, 2]; const set = (): number[] => { t = undefined; return none; }; const o = t; t = o; const z: number[] = (set(), t as P | undefined) ?? set(); console.log(z === none);`,
  angle: `let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); const z: number[] = (<P | undefined>t) ?? none; console.log(z === none);`,
  field: `const o: { t: P | undefined } = { t: [1, 2] }; const clear = (): void => { o.t = undefined; }; function f(): number[] { if (o.t === undefined) return []; clear(); return (o.t as P | undefined) ?? none; } console.log(f() === none);`,
  arg: `let t: P | undefined; const clear = (): void => { t = undefined; }; const len = (x: number[]): number => x.length; t = [1, 2]; clear(); console.log(len((t as P | undefined) ?? none));`,
  null: `let t: P | null; const clear = (): void => { t = null; }; t = [1, 2]; clear(); const z: number[] = (t as P | null) ?? none; console.log(z === none);`,
  assign: `let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); let z: number[] = [0]; z = (t as P | undefined) ?? none; console.log(z === none);`,
  str: `let t: string | undefined; const clear = (): void => { t = undefined; }; t = "a"; clear(); const z: string | number = (t as string | undefined) ?? 5; console.log(z);`,
  num: `let t: number | undefined; const clear = (): void => { t = undefined; }; t = 1; clear(); const z: string | number = (t as number | undefined) ?? "d"; console.log(z);`,
};

const rows = (kind: string, programs: Record<string, string>): Row[] =>
  Object.entries(programs).map(([name, src]) => ({ id: `${kind}-${name}`, src: HEAD + src, refuses: /SC1090/, refusesWith: NULLISH }));

describe.each(["wasm", "wasm-native"] as const)("tuples a program would share, refused (%s)", (backend) => {
  for (const row of [...REFUSED, ...rows("by-arm", BY_ARM), ...rows("deep", DEEP), ...rows("lost-default", LOST_DEFAULT)]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});

/** isWhole's last question, on results made by hand: no program is known
 * whose second lowering stops where its first does not (GH #658's stops are
 * in both). */
test("a second lowering with a stop of its own is not used", () => {
  const stop = (start: number, message = "m"): ScrDiagnostic => ({ code: "SC1090", message, loc: { file: "a.ts", start, end: start + 1 } }) as ScrDiagnostic;
  const module = { irVersion: 3, sourceFile: "a.ts", functions: [], records: [], unions: [] };
  const lowered = (...runtimeFences: ScrDiagnostic[]): LowerResult => ({ module, diagnostics: [], runtimeFences }) as unknown as LowerResult;
  const base = { ...lowered(stop(1), stop(5)), module: null };
  const arms = new TupleArms(true);
  expect(arms.isWhole(lowered(), base)).toBe(true);
  expect(arms.isWhole(lowered(stop(5), stop(1)), base)).toBe(true);
  expect(arms.isWhole(lowered(stop(1), stop(9)), base)).toBe(false);
  expect(arms.isWhole(lowered(stop(1, "other")), base)).toBe(false);
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-tuple-arms-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function library(name: string, src: string) {
  const entry = join(scratch, `${name}.ts`);
  writeFileSync(entry, src);
  return compile(entry, { backend: "wasm", outPath: join(scratch, `${name}.wasm`), outDir: scratch, library: {} });
}

const QUAT = `type Q = [number, number, number, number];
const makeQuat = (x: number): Q => [x, 2, 3, 4];
const other: number[] = [9, 8, 7, 6];
`;

test("a library build shares them too", async () => {
  const src = `${QUAT}export function spawn(c: boolean, x: number): number {
  const rot = c ? undefined : makeQuat(x);
  const r: number[] = rot ?? other;
  r[0] = r[0]! + 10;
  return rot === undefined ? other[0]! : rot[0];
}
`;
  const res = await library("shares", src);
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  const { instance } = (await WebAssembly.instantiate(await readFile(res.binaryPath!), {})) as unknown as { instance: WebAssembly.Instance };
  const { _initialize, spawn } = instance.exports as Record<string, (...a: number[]) => number>;
  _initialize!();
  expect([spawn!(0, 1), spawn!(1, 1), spawn!(1, 1)]).toEqual([11, 19, 29]);
});

test("a library that is refused either way says what it said", async () => {
  const src = `${QUAT}export function spawn(c: boolean, xs: number[][]): number {
  const rot = c ? undefined : makeQuat(1);
  const r: number[] = rot ?? other;
  r[0] = xs.length;
  return rot === undefined ? other[0]! : rot[0];
}
`;
  const res = await library("refused", src);
  expect(res.ok ? [] : res.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([expect.stringMatching(/^SC1090 '\?\?' where the default changes the result type/)]);
});
