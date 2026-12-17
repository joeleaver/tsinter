/* SEMANTICS.md S119: every union holds undefined as the same box, with or
 * without an undefined arm (backend/wasm/unions.ts's header), so a missing
 * array element still reads as undefined after it moves into another union.
 * The programs are generated: each type below, read three ways (an element
 * that is there, the second one, a missing one), goes through every route,
 * and each result is put to every test. One program per type, against Node,
 * on both WasmGC lanes, with the narrowing overlay and without. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

interface Ty {
  id: string;
  t: string;
  /** Two elements of `T`; the second is null where `T` has one. */
  a: string;
  b: string;
  /** A use of `p` once it is known to be there. */
  use: string;
  /** Routes this type refuses by name today. */
  refused?: string;
}

const TYPES: Ty[] = [
  { id: "scalars", t: "number | string", a: "1", b: "'x'", use: "typeof p === 'number' ? p + 1 : p.toUpperCase()", refused: "shift awaitedunion" },
  { id: "scalars-null", t: "number | string | null", a: "1", b: "null", use: "typeof p === 'number' ? p + 1 : p.toUpperCase()", refused: "shift mapT nullishB awaitedunion" },
  { id: "scalars-undefined", t: "number | string | undefined", a: "1", b: "'x'", use: "typeof p === 'number' ? p + 1 : p.toUpperCase()", refused: "shift nullishB awaitedunion" },
  { id: "scalars-both", t: "number | string | null | undefined", a: "1", b: "null", use: "typeof p === 'number' ? p + 1 : p.toUpperCase()", refused: "shift mapT nullishB awaitedunion" },
  { id: "records", t: "R | Q", a: "{ n: 1, k: 'r', a: 5 }", b: "{ n: 2, k: 'q', b: 'z' }", use: "p.k === 'r' ? p.a : p.b", refused: "shift destrdef awaitedunion" },
  { id: "records-null", t: "R | Q | null", a: "{ n: 1, k: 'r', a: 5 }", b: "null", use: "p.k === 'r' ? p.a : p.b", refused: "shift mapT destrdef nullishB awaitedunion" },
  { id: "record-null", t: "R | null", a: "{ n: 1, k: 'r', a: 5 }", b: "null", use: "p.a", refused: "shift mapT destrdef nullishB awaitedunion" },
  { id: "plain-number", t: "number", a: "1", b: "0", use: "p + 1" },
  { id: "plain-record", t: "R", a: "{ n: 1, k: 'r', a: 5 }", b: "{ n: 2, k: 'r', a: 6 }", use: "p.a", refused: "destrdef" },
];

/** `s` is the value moved, an expression of type `T`; each binds `v`. */
const ROUTES: Record<string, string> = {
  // bindings, calls and expressions
  same: "const v = s;",
  wide: "const v: T | undefined = s;",
  widenull: "const v: T | undefined | null = s;",
  wider: "const v: T | boolean[] | undefined = s;",
  widernoundef: "const v: T | boolean[] = s;",
  letwide: "let v: T | undefined; v = s;",
  ret: "const v = ((): T | undefined => s)();",
  retT: "const v = ((): T => s)();",
  param: "const g = (p: T | undefined): T | undefined => p; const v = g(s);",
  paramopt: "const g = (p?: T): T | undefined => p; const v = g(s);",
  paramdef: "const g = (p: T | undefined = B): T | undefined => p; const v = g(s);",
  capture: "let c: T | undefined = s; const g = (): T | undefined => c; const v = g(); c = undefined;",
  id: "const v = id(s);",
  cond: "const v = one > 0 ? s : undefined;",
  condT: "const v = one > 0 ? s : B;",
  nullishB: "const v = s ?? B;",
  or: "const v = s || (undefined as T | undefined);",
  assignexpr: "let y: T | undefined; const v = (y = s);",
  nullassign: "let v: T | undefined = s; v ??= B;",
  asU: "const v = s as T | undefined;",
  sat: "const v = s satisfies T;",
  tryret: "const v = ((): T | undefined => { try { return s; } finally { one; } })();",
  loopvar: "let v: T | undefined = B; for (let i = 0; i < 2; i++) { v = s; }",
  sw: "const v = ((): T | undefined => { switch (one) { case 1: return s; default: return B; } })();",
  // collections
  map: "const v = new Map<string, T>([['a', s]]).get('a');",
  mapset: "const q = new Map<string, T>(); q.set('a', s); const v = q.get('a');",
  mapT: "const v = new Map<string, T>([['a', s]]).get('a')!;",
  mapU: "const v = new Map<string, T | undefined>([['a', s]]).get('a');",
  mapvalues: "const v = [...new Map<string, T>([['a', s]]).values()][0];",
  mapforeach: "let v: T | undefined = B; new Map<string, T>([['a', s]]).forEach((e) => { v = e; });",
  mapentries: "let v: T | undefined = B; for (const [, e] of new Map<string, T>([['a', s]])) v = e;",
  mapkey: "const v = [...new Map<T, number>([[s, 1]]).keys()][0];",
  maphas: "const v = new Map<T | undefined, T>([[s, s]]).get(undefined);",
  weak: "const ko = {}; const wm = new WeakMap<object, T>(); wm.set(ko, s); const v = wm.get(ko);",
  set: "const v = [...new Set<T>([s])][0];",
  setfor: "let v: T | undefined = B; for (const e of new Set<T>([s])) v = e;",
  groupby: "const v = [...new Map<string, T[]>([['a', [s]]]).get('a')!][0];",
  elem: "const v = [s][0];",
  pop: "const v = [s].pop();",
  shift: "const v = [s].shift();",
  slice: "const v = [s].slice(0)[0];",
  spread: "const v = [...[s]][0];",
  splice: "const v = [s].splice(0, 1)[0];",
  filter: "const v = [s].filter(() => true)[0];",
  mapcb: "const v = [s].map((e) => e)[0];",
  foreach: "let v: T | undefined = B; [s].forEach((e) => { v = e; });",
  forof: "let v: T | undefined = B; for (const e of [s]) v = e;",
  reverse: "const v = [s].reverse()[0];",
  sort: "const v = [s].sort(() => 0)[0];",
  from: "const v = Array.from([s])[0];",
  fromset: "const v = Array.from(new Set<T>([s]))[0];",
  entries: "let v: T | undefined = B; for (const [, e] of [s].entries()) v = e;",
  push: "const q: T[] = []; q.push(s); const v = q[0];",
  setidx: "const q: (T | undefined)[] = []; q[0] = s; const v = q[0];",
  widearr: "const q: (T | undefined)[] = [s]; const v = q[0];",
  withh: "const v = [A].with(0, s)[0];",
  fill: "const v = new Array<T>(1).fill(s)[0];",
  freeze: "const v = Object.freeze([s])[0];",
  // objects, classes and patterns
  destr: "const [v] = [s];",
  destrdef: "const [v = B] = [s];",
  destrrec: "const { f: v } = { f: s };",
  destrrecdef: "const { f: v = B } = { f: s } as { f?: T };",
  optfield: "const q: { f?: T } = { f: s }; const v = q.f;",
  field: "const q: { f: T } = { f: s }; const v = q.f;",
  fieldU: "const q: { f: T | undefined } = { f: s }; const v = q.f;",
  tuple: "const q: [T, number] = [s, 1]; const v = q[0];",
  tupleU: "const q: [T | undefined, number] = [s, 1]; const v = q[0];",
  rec: "const q: Record<string, T> = { a: s }; const v = q['a'];",
  recU: "const q: Record<string, T | undefined> = { a: s }; const v = q['a'];",
  objvalues: "const v = Object.values({ a: s } as Record<string, T>)[0];",
  objentries: "const v = Object.entries({ a: s } as Record<string, T>)[0]![1];",
  optchain: "const q: { f: T } | undefined = { f: s } as { f: T } | undefined; const v = q?.f;",
  optget: "const q = { g: (): T => s } as { g: () => T } | undefined; const v = q?.g();",
  partial: "const q: Partial<{ f: T }> = { f: s }; const v = q.f;",
  keyof: "const q = { f: s, g: s }; const kk = (one > 0 ? 'f' : 'g') as 'f' | 'g'; const v = q[kk];",
  assign: "const q = Object.assign({ z: 1 }, { f: s }); const v = q.f;",
  classfield: "const v = new Held(s).g;",
  classopt: "const c = new Opt(); c.f = s; const v = c.f;",
  generic: "const v = new Box<T>(s).get();",
  // dynamic values, generators and promises
  any: "const y: any = s; const v = y as T | undefined;",
  anyT: "const y: any = s; const v = y as T;",
  unknown: "const y: unknown = s; const v = y as T | undefined;",
  anyelem: "const y: any = [s]; const v = y[0] as T | undefined;",
  gen: "function* g(): Generator<T | undefined> { yield s; } const v = [...g()][0];",
  genT: "function* g(): Generator<T> { yield s; } let v: T | undefined = B; for (const e of g()) v = e;",
  gennext: "function* g(): Generator<T, T> { yield s; return s; } const v = g().next().value;",
  genret: "function* g(): Generator<T, T> { yield s; return s; } const it = g(); it.next(); const v = it.next().value;",
  await: "const v = await Promise.resolve(s);",
  asyncT: "const v = await (async (): Promise<T> => s)();",
  asyncU: "const v = await (async (): Promise<T | undefined> => s)();",
  awaitval: "const v = await (s as T | undefined);",
  race: "const v = await Promise.race<T | undefined>([Promise.resolve<T>(s)]);",
  then: "const v = await Promise.resolve(s).then((e): T | undefined => e);",
  awaitedunion: "const f = (): Promise<T> | undefined => one > 0 ? Promise.resolve(s) : undefined; const v = await f();",
};

const SOURCES = { there: "xs[0]", second: "xs[1]", missing: "xs[9]" };

const program = (t: Ty): string => {
  const refused = new Set(t.refused?.split(" "));
  const cells = Object.entries(ROUTES).filter(([r]) => !refused.has(r)).map(([r, body]) =>
    Object.entries(SOURCES).map(([s, x]) =>
      `  try { ${body.replace(/\bs\b(?!')/g, x)} console.log('${r} ${s}', v === undefined, typeof v === 'undefined', v == null, v === null, probe(v)); } catch (e) { console.log('${r} ${s}', (e as Error).message); }`).join("\n"));
  // A function per few routes: one function of them all is slow to compile.
  const parts: string[] = [];
  for (let i = 0; i < cells.length; i += 8) parts.push(`async function part${i}(): Promise<void> {\n${cells.slice(i, i + 8).join("\n")}\n}`);
  return `type R = { n: number; k: 'r'; a: number }; type Q = { n: number; k: 'q'; b: string };
type T = ${t.t};
const A: T = ${t.a}; const B: T = ${t.b}; const xs: T[] = [A, B]; const one: number = Number('1');
function id<X>(x: X): X { return x; }
class Held { f: T; constructor(p: T) { this.f = p; } get g(): T | undefined { return this.f; } }
class Opt { f?: T; }
class Box<X> { x: X; constructor(x: X) { this.x = x; } get(): X { return this.x; } }
const probe = (p: T | null | undefined): string => {
  const kind = ((): string => { switch (typeof p) { case 'undefined': return 'U'; case 'number': return 'N'; default: return 'D'; } })();
  const late = typeof p === 'undefined' ? 'none' : p === null ? 'null' : String(${t.use});
  const early = p === undefined ? 'none' : p === null ? 'null' : String(${t.use});
  const loose = p == null ? 'none' : String(${t.use});
  const or = (p ?? 'none') === 'none'; const spread = { ...(typeof p !== 'undefined' ? { q: 1 } : {}) };
  return [kind, late, early, loose, or, p ? 'T' : 'F', new Set<unknown>([p, undefined]).size, Object.keys(spread).length].join(' ');
};
${parts.join("\n")}
async function main(): Promise<void> { ${parts.map((_, i) => `await part${i * 8}();`).join(" ")} }
main().catch((e) => console.log('OUT', (e as Error).message));`;
};

const ROWS: Row[] = [
  ...TYPES.map((t) => ({ id: t.id, src: program(t) })),
  {
    // A slot nothing has written: `new Array(n)`'s elements, and class fields
    // that a method reads before the constructor has set them.
    id: "never-written",
    src: `type T = number | string; const n = Number('3'); const a: T[] = new Array<T>(n); 
const say = (l: string, v: T | null | undefined | boolean[]): void => { console.log(l, v === undefined, typeof v, v == null, v === null, v ?? 'none', v ? 1 : 0); };
class H { f: T; g: T | null; m = new Map<string, T | undefined>(); constructor() { this.look('early'); this.f = 1; this.g = null; this.look('late'); } look(l: string): void { say(l, this.f); say(l, this.g); this.m.set(l, this.f); say('map ' + l, this.m.get(l)); } }
new H(); say('new', a[1]!); say('past', a[7]!);
const m = new Map<string, T | undefined>([['k', a[0]!]]); say('map', m.get('k')); console.log(m.has('k'), m.size); a[1] = 's'; say('new set', a[1]!);`,
  },
  {
    // A test on undefined has no effects, so it may guard a conditional
    // spread in a dynamic literal (conditional.ts's pureCondExpr).
    id: "any-literal-spread",
    src: `const xs: (number | string)[] = [1, 'a'];
const on = (v: string | number): any => { const o: any = { m: 'M', ...(typeof v !== 'undefined' ? { q: v } : {}) }; return o; };
const off = (v: string | number): any => { const o: any = { m: 'M', ...(typeof v === 'undefined' ? {} : { q: v }), z: 1 }; return o; };
for (const i of [0, 1, 9]) { const o = on(xs[i]!); console.log('q' in o, o.q, JSON.stringify(off(xs[i]!))); }`,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a missing element moved into another union (${backend})`, () => {
    for (const row of [...ROWS, ...ROWS.map((r) => ({ ...r, id: `${r.id}-overlay`, narrowingOverlay: true as const }))]) {
      test(row.id, () => check(row, backend), 240_000);
    }
  });
}
