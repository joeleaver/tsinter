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
    // Only the second lowering gets to the copy of a Parts beside the tuple,
    // which gives `p[key] = [each]` its stop for other keys (S125).
    id: "a-keyed-write-stop-of-its-own",
    src: `interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => { for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each]; return p; };
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, text: string): number => { const x = { r: r ?? own, p: JSON.parse(text) as Parts }; return x.r.length + x.p.a.length; };
console.log(turn(undefined, '{"a":[1]}'), fill({ a: [1] }));`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // The write is one place and two instances: a stop for A in both
    // lowerings, for B in the second only.
    id: "a-keyed-write-stop-of-another-instance",
    src: `interface A { a: number[]; b?: number[]; c?: number[] }
interface B { d: number[]; b?: number[]; c?: number[] }
const fill = <T extends { b?: number[]; c?: number[] }>(p: T): T => { for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each]; return p; };
const readA = (text: string): number => (JSON.parse(text) as A).a.length;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, text: string): number => { const x = { r: r ?? own, p: JSON.parse(text) as B }; return x.r.length + x.p.d.length; };
console.log(turn(undefined, '{"d":[1]}'), readA('{"a":[1]}'), fill<B>({ d: [1] }), fill<A>({ a: [1] }));`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // The two records differ only in the type argument of a generic class.
    id: "a-keyed-write-stop-of-another-generic-class-instance",
    src: `class Box<T> { constructor(public v: T) {} }
interface A { d: Box<number>; b?: number[]; c?: number[] }
interface B { d: Box<string>; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cutA = (w: A): { d: Box<number> } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => { const x: { r: number[]; p: { d: Box<string> } } = { r: r ?? own, p: w }; return x.r.length + x.p.d.v.length; };
console.log(turn(undefined, { d: new Box<string>("x") }), cutA({ d: new Box<number>(1) }).d.v);
console.log(put<A>({ d: new Box<number>(1) }, "b").b, put<B>({ d: new Box<string>("x") }, "c").c);`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // Two classes of one name, each local to its block of the namespace.
    id: "a-keyed-write-stop-of-a-namesake-class",
    src: `namespace N { class Box { v = 1 } export interface A { d: Box; b?: number[]; c?: number[] } export const mkA = (): A => ({ d: new Box() }); export const cutA = (w: A): { d: Box } => w; }
namespace N {
  class Box { v = 1 } export interface B { d: Box; b?: number[]; c?: number[] } export const mkB = (): B => ({ d: new Box() });
  export const turn = (r: [number, number] | undefined, w: B, own: number[]): number => { const x: { r: number[]; p: { d: Box } } = { r: r ?? own, p: w }; return x.r.length + x.p.d.v; };
}
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
console.log(N.turn(undefined, N.mkB(), [0, 1]), N.cutA(N.mkA()).d.v, put<N.A>(N.mkA(), "b").b, put<N.B>(N.mkB(), "c").c);`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // The two records are recursive types of one structure.
    id: "a-keyed-write-stop-of-a-recursive-twin",
    src: `interface A { d: number; next?: A; b?: number[]; c?: number[] }
interface B { d: number; next?: B; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cutA = (w: A): { d: number } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => { const x: { r: number[]; p: { d: number } } = { r: r ?? own, p: w }; return x.r.length; };
console.log(turn(undefined, { d: 2 }), cutA({ d: 1 }).d, put<A>({ d: 1 }, "b").b, put<B>({ d: 2 }, "c").c);`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // The same stop in both lowerings, but in a generic function: which
    // instance's it is cannot be told, so it counts as new.
    id: "a-keyed-write-stop-in-a-generic-function",
    src: `interface A { a: number[]; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cut = (w: A): { a: number[] } => w;
const own: number[] = [0, 1];
const turn = (t?: [number, number]): number => { const r = t ?? own; r[0] = r[0]! + 5; return r[0]!; };
console.log(turn([1, 2]), turn(), cut({ a: [1] }).a, put<A>({ a: [1] }, "b").b);`,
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

/** Two values of one union asked for equal contents, which two of its arms can
 * have, shared or not (GH #1025). Compared by identity they build:
 * wasm-union-shared-arms.test.ts. */
const DEEP: Record<string, string> = {
  one: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr));`,
  equal: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, [5, 1]), f(keep, "x"));`,
  list: `import * as assert from "node:assert"; const f = (x: U[], y: U[]): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f([keep], [arr]));`,
  not: `import * as assert from "node:assert"; const f = (x: U, y: U): string => { try { assert.notDeepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr));`,
  records: `import * as assert from "node:assert"; const f = (x: { a: number } | { a: number; b?: string }, y: { a: number } | { a: number; b?: string }): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f({ a: 1 }, { a: 1 }));`,
};

/** Two Maps with object keys asked for equal contents: Node matches the keys by
 * content, the deep equality here by identity. Without the Set or Map of `U`
 * they build, with the wrong answer where equal keys are not one object, and
 * did before tuples were shared. At each depth, and for keys of other types. */
const HELD = `import * as assert from "node:assert"; const s = new Set<U>([keep, arr]); const t = (f: () => void): void => { try { f(); console.log("same", s.size); } catch { console.log("differ", s.size); } }; `;
const DEEP_MAP: Record<string, string> = {
  union: `import * as assert from "node:assert"; assert.notDeepStrictEqual(new Map<U, string>([[keep, "a"]]), new Map<U, string>([[[5, 1], "a"]]));`,
  tuple: `${HELD}t(() => assert.deepStrictEqual(new Map<P, string>([[[1, 2], "a"]]), new Map<P, string>([[[1, 2], "a"]])));`,
  record: `${HELD}t(() => assert.deepStrictEqual(new Map<{ a: number }, string>([[{ a: 1 }, "a"]]), new Map<{ a: number }, string>([[{ a: 1 }, "a"]])));`,
  "in-a-record": `${HELD}t(() => assert.deepStrictEqual({ m: new Map<{ a: number }, string>([[{ a: 1 }, "a"]]) }, { m: new Map<{ a: number }, string>([[{ a: 1 }, "a"]]) }));`,
  "in-a-value": `${HELD}const l = (): Map<string, Map<{ a: number }, string>> => new Map([["k", new Map([[{ a: 1 }, "a"]])]]); t(() => assert.deepStrictEqual(l(), l()));`,
  "key-or-string": `${HELD}type K = { a: number } | string; const l = (): Map<K, number> => new Map<K, number>([[{ a: 1 }, 1], ["b", 2]]); t(() => assert.deepStrictEqual(l(), l()));`,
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

/** Deep equality of Maps that stays: primitive keys beside such a Set, and
 * object keys, the same ones on both sides, without it. */
const MAPS_KEPT: Row[] = [
  { id: "kept-primitive-keys", src: `${HEAD}${HELD}t(() => assert.deepStrictEqual(new Map<string | number, number[]>([["k", [1]], [2, []]]), new Map<string | number, number[]>([["k", [1]], [2, []]])));`, nodeTypes: true },
  { id: "kept-same-keys", src: `${HEAD}import * as assert from "node:assert"; assert.deepStrictEqual(new Map<number[], string>([[arr, "a"]]), new Map<number[], string>([[arr, "a"]])); console.log("passed", keep);`, nodeTypes: true },
];

/** Refused with an ambient global's union that crosses too, and where that
 * crossing is refused: lowering-choice.ts shares tuples in either. */
const beside = (name: string, use: string): Row => ({
  id: `deep-map-beside-${name}`, files: { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" }, nodeTypes: true, refuses: /SC1090/, refusesWith: NULLISH,
  src: `/// <reference path="./g.d.ts" />\n${HEAD}try { console.log(typeof f(${use})); } catch (e) { console.log((e as Error).message); }\n${DEEP_MAP["record"]!}`,
});
const BESIDE = [beside("a-crossing", "1"), beside("a-refused-crossing", "Object.getOwnPropertyDescriptors(keep)")];

describe.each(["wasm", "wasm-native"] as const)("tuples a program would share, refused (%s)", (backend) => {
  for (const row of [...REFUSED, ...rows("deep", DEEP), ...rows("deep-map", DEEP_MAP), ...rows("lost-default", LOST_DEFAULT), ...MAPS_KEPT, ...BESIDE]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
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
