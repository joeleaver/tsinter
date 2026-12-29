/* `out.push(...list)` with a list of another element type (GH #1142): the
 * whole list is read and converted, then appended, and SEMANTICS.md S125
 * judges each element as it does in `for (const x of list) out.push(x)`. The
 * same for a converted list spread into a rest parameter or an array literal.
 * Rows that equal Node, the forms that stay refused, and programs that built
 * before, which keep their bytes; on both WasmGC lanes. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { RefusalLifts } from "../src/frontend/lowering/refusal-lifts.js";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const TYPES = `interface Wall { kind: string; at: number[]; along: number[] }
interface Piece { kind: string; at: number[] }
const A: Wall = { kind: "a", at: [1], along: [3] };`;
const T = `${TYPES}
const walls: Wall[] = [A, { kind: "b", at: [2], along: [4] }];
const show = (l: readonly Piece[]): string => l.map((p) => p.kind + p.at[0]).join();
const out: Piece[] = [];`;

/** Programs with the spread that also read a union variable before its first
 * assignment (GH #970), which ended both lanes until that was fixed. */
const UNASSIGNED: Row[] = [
  {
    id: "unassigned-u1",
    src: `${T}
out.push(...walls);
for (let i = 0; i < 3; i++) {
  let u!: string | number; let a!: number[];
  if (i === 0) { u = 1; a = [1]; }
  const f = (): void => { console.log(u, a); };
  f();
}
console.log(show(out));`,
  },
  {
    id: "unassigned-u4",
    src: `${T}
let last!: Piece | string;
const see = (): void => { console.log(typeof last); };
see();
out.push(...walls); last = "x"; see(); console.log(show(out));`,
  },
  {
    id: "unassigned-u7",
    src: `${T}
for (let i = 0; i < 2; i++) {
  let l!: Wall[] | string;
  if (i === 0) l = walls;
  const f = (): void => { if (typeof l !== "string") { try { out.push(...l); } catch (e) { console.log((e as Error).message); } } };
  f();
}
console.log(show(out));`,
  },
  // The spread, a loop in its place, and neither.
  ...([["", "out.push(...u); return show(out);"], ["-control-loop", "for (const w of u) out.push(w); return show(out);"], ["-control-no-spread", 'return "list " + u.length;']] as const).map(([name, end]) => ({
    id: `unassigned-v13${name}`,
    src: `${T}
function go(k: number): string { let u!: Wall[] | number; switch (k) { case 1: u = walls; break; case 2: u = 3; } const f = (): string => { if (typeof u === "number") return "n"; ${end} }; return f(); }
console.log(go(1)); console.log(go(2)); try { console.log(go(3)); } catch (e) { console.log((e as Error).name); }`,
  })),
];

const PUSHES: Row[] = [
  {
    id: "the-issue",
    src: `interface Wall { kind: string; at: number[]; along: number[]; guards?: boolean }
interface Piece { kind: string; at: number[]; guards?: boolean }
const walls: Wall[] = [{ kind: "wall", at: [1, 0], along: [3] }];
const out: Piece[] = [];
out.push(...walls);
console.log(out.length, out[0]!.kind);`,
  },
  {
    id: "length-and-empty",
    src: `${T}
const none: Wall[] = [];
console.log(out.push(...none), out.push(...walls), out.push(...none), out.push(...walls), show(out));`,
  },
  {
    id: "onto-itself",
    src: `${T}
console.log(out.push(...walls), out.push(...out), out.push(...out), show(out));`,
  },
  {
    // The source is evaluated once, after the receiver and before the push.
    id: "order",
    src: `${T}
const to = (): Piece[] => { console.log("to"); return out; };
const from = (): Wall[] => { console.log("from"); out.push({ kind: "q", at: [0] }); return walls; };
console.log(to().push(...from()), show(out));`,
  },
  {
    id: "list-changes-between-spreads",
    src: `${T}
const go = (): number => out.push(...walls);
go(); walls.push(A); go(); walls.pop(); walls.pop(); go(); walls.pop(); go();
console.log(show(out), walls.length);`,
  },
  {
    id: "sources",
    src: `${T}
let kept: Wall[] = [];
const o: { w?: Wall[]; l?: Piece[] } = { l: out };
out.push(...walls.filter((w) => w.kind === "b"));
out.push(...(out.length > 5 ? [] : walls));
out.push(...(kept = walls));
out.push(...(o.w ?? walls));
o.l?.push(...walls);
console.log(show(out), kept === walls);`,
  },
  {
    // V8's own TypeError, and nothing is pushed.
    id: "a-missing-list",
    src: `${T}
const m = new Map<string, Wall[]>();
try { out.push(...m.get("x")!); } catch (e) { console.log((e as Error).name, (e as Error).message); }
console.log(out.length);`,
  },
  {
    id: "scalars-into-a-union",
    src: `const n = [1, 2], a: (number | string)[] = ["x"];
console.log(a.push(...n), a.push(...a), a, a.includes(2));`,
  },
  {
    id: "lists-into-lists-of-a-union",
    src: `const nn = [[1], [2]], b: (number | string)[][] = [];
console.log(b.push(...nn), b);`,
  },
  {
    id: "classes-into-records",
    src: `class C { constructor(public n: number) {} }
const cs = [new C(1), new C(2)], c: { n: number }[] = [];
console.log(c.push(...cs), c[1]!.n);`,
  },
  {
    // The same objects: nothing is copied.
    id: "classes-into-their-base",
    src: `class C { n = 1; }
class D extends C { m = 2; }
const ds = [new D()], d: C[] = [];
console.log(d.push(...ds), d[0] === ds[0]);
d[0]!.n = 7; console.log(ds[0]!.n);`,
  },
  {
    id: "functions-and-unknown",
    src: `class C { n = 1; }
const f = (): number => 1, fs = [f], g: ((x: number) => number)[] = [];
const cs = [new C()], u: unknown[] = [];
console.log(g.push(...fs), g[0] === f, u.push(...cs), u[0] === cs[0]);`,
  },
];

/** A type that holds a list of itself: the lists inside the elements are
 * copied by the same pair of types as the list that is spread. */
const TREE = `interface Wall { n: number; m: number; kids: Wall[] }
interface Piece { n: number; kids: Piece[] }
const walls: Wall[] = [{ n: 1, m: 2, kids: [] }];
const out: Piece[] = [];`;

/** Recursive types whose copies no one can tell. */
const TREES: Row[] = [
  {
    // Nothing else holds the literal, nor the lists in it.
    id: "tree-of-a-literal",
    src: `${TREE}
out.push(...[{ n: 1, m: 2, kids: [{ n: 3, m: 4, kids: [] }] }] as Wall[]);
out[0]!.kids.push({ n: 5, kids: [] });
console.log(out.length, out[0]!.kids.map((k) => k.n).join());`,
  },
  {
    id: "chain-without-lists",
    src: `interface Wall { n: number; m: number; next?: Wall }
interface Piece { n: number; next?: Piece }
const walls: Wall[] = [{ n: 1, m: 2, next: { n: 3, m: 4 } }], out: Piece[] = [];
console.log(out.push(...walls), out.push(...walls), out[1]!.next!.n, out[1]!.next!.next === undefined);`,
  },
];

const missing = (id: string, make: string, to = "Piece"): Row[] => {
  const say = `console.log(out.length, out[0] === undefined, out[1] === undefined, out[2] === undefined);`;
  return [
    { id: `${id}-pushed`, src: `${TYPES}\n${make}\nconst out: (${to})[] = [];\nout.push(...walls);\n${say}` },
    // (Refused before: the callee writes to its list.)
    { id: `${id}-rest`, src: `${TYPES}\n${make}\nconst f = (...out: (${to})[]): void => { out.push(out[1]!); ${say} };\nf(...walls);` },
  ];
};

/** Node spreads a hole as undefined. */
const HOLES: Row[] = [
  ...missing("holes-of-new-array", "const walls = new Array<Wall>(3); walls[1] = A;"),
  ...missing("holes-into-an-optional", "const walls = new Array<Wall>(3); walls[1] = A;", "Piece | undefined"),
  ...missing("holes-of-a-write-past-the-end", "const walls: Wall[] = []; walls[2] = A;"),
  ...missing("undefined-elements", "const none: Wall[] = []; const walls: Wall[] = [A, none[5]!, A];"),
  ...missing("holes-of-lists", "const walls = new Array<number[]>(3); walls[1] = [4];", "(number | string)[]").slice(0, 1),
  {
    // The copy of a list nothing else holds passes S125 without a second look.
    id: "holes-of-a-fresh-list",
    src: `${TYPES}
function mk(): Wall[] { const w: Wall[] = []; w[2] = { kind: "a", at: [1], along: [3] }; return w; }
const out: Piece[] = [];
out.push(...mk());
console.log(out.length, out[0] === undefined, out[2] === undefined);`,
  },
];

/** A converted list spread into a rest parameter or an array literal. */
const RESTS: Row[] = [
  {
    // The rest list is the callee's own, in JavaScript too.
    id: "rest-kept-and-written",
    src: `${T}
let kept: Piece[] = [];
const f = (...l: Piece[]): string => { kept = l; l.push({ kind: "q", at: [9] }); return show(l); };
walls.push(A);
console.log(f(...walls), f({ kind: "p", at: [8] }, ...walls, ...walls), kept.length, walls.length);`,
  },
  {
    id: "rest-pushed-on",
    src: `${T}
class All { l: Piece[] = []; add(...p: Piece[]): number { return this.l.push(...p); } }
const all = new All();
console.log(all.add(...walls), all.add(...walls), show(all.l));`,
  },
  {
    id: "array-literal",
    src: `${T}
const l: Piece[] = [...walls];
l.push({ kind: "q", at: [9] }); walls.pop();
console.log(show(l), walls.length);`,
  },
  {
    id: "loop-then-onto-itself",
    src: `${T}
for (const w of walls) out.push(w);
console.log(out.push(...out), show(out));`,
  },
];

/** A pushed list whose copies the program could tell, and the loop beside it. */
const seen = (id: string, after: string, says: RegExp): Row[] => [
  { id: `${id}-spread`, src: `${T}\nout.push(...walls);\n${after}`, refuses: /^SC1090/, refusesWith: says },
  { id: `${id}-loop`, src: `${T}\nfor (const w of walls) out.push(w);\n${after}`, refuses: /^SC1090/, refusesWith: says },
];
const IDENTITY = /would hold a COPY .* compares values of these types by identity/;
const refused = (id: string, src: string, refusesText: RegExp): Row => ({ id, src, refuses: /^SC\d+/, refusesText });

const REFUSED: Row[] = [
  ...seen("written-through-the-copy", `out[0]!.kind = "z"; console.log(walls[0]!.kind);`, /would hold a COPY .* writes to values of the slot's type/),
  ...seen("written-through-the-original", `walls[0]!.kind = "z"; console.log(out[0]!.kind);`, /would hold a COPY .* writes to the original's fields/),
  ...seen("compared", `console.log((out[0] as unknown) === (walls[0] as unknown));`, IDENTITY),
  ...seen("searched", `console.log(out.includes(out[1]!));`, IDENTITY),
  ...seen("printed", `console.log(out);`, /would hold a COPY .* prints, serializes, lists the keys/),
  refused("written-in-a-later-round", `${T}\nfor (let i = 0; i < 2; i++) { out.push(...walls); walls[0]!.kind = "q" + i; }\nconsole.log(show(out));`, /inside it.* writes to the original's fields/),
  // The converted list itself is held here, so it is judged too.
  refused("list-stored", `${T}\nlet keep: Piece[] = [];\nout.push(...(keep = walls));\nkeep.push({ kind: "q", at: [9] });\nconsole.log(walls.length, out.length);`, /would hold a COPY/),
  refused("list-passed", `${T}\nconst f = (l: Piece[]): void => { l.push({ kind: "q", at: [9] }); };\nf(walls);\nout.push(...walls);\nconsole.log(walls.length, out.length);`, /would hold a COPY/),
  refused("list-returned", `${T}\nconst f = (): Piece[] => walls;\nout.push(...f());\nf().push({ kind: "q", at: [9] });\nconsole.log(walls.length, out.length);`, /would hold a COPY/),
  // An object of an element boxed into `unknown` is a copy S125 does not see.
  refused("object-into-an-unknown-field", `${T}\nconst u: { at: unknown }[] = [];\nu.push(...walls);\nwalls[0]!.at.push(9);\nconsole.log((u[0]!.at as number[]).length);`, /pushing a spread of/),
  refused("object-into-an-unknown-field-rest", `${T}\nconst f = (...l: { at: unknown }[]): void => { l.push(l[0]!); walls[0]!.at.push(9); console.log((l[0]!.at as number[]).length); };\nf(...walls);`, /would hold a COPY/),
  // The same where the copy boxes a part by another road than list to list or record to record.
  refused("object-into-an-unknown-field-of-a-union", `interface W { at: number[]; m: number }\ninterface P { at: unknown }\nconst w: W[] = [{ at: [1], m: 1 }], o: (P | string)[] = [];\no.push(...w);\nw[0]!.at.push(2);\nconst e = o[0]!;\nconsole.log(typeof e === "string" ? 0 : (e.at as number[]).length);`, /pushing a spread of/),
  refused("class-field-into-an-unknown-field", `class C { m = 1; at = [1]; }\nconst w = [new C()], o: { at: unknown }[] = [];\no.push(...w);\nw[0]!.at.push(2);\nconsole.log((o[0]!.at as number[]).length);`, /pushing a spread of/),
  refused("a-union-of-records", `${T}\ninterface Board { kind: string; at: number[]; wide: string }\nconst edges: (Wall | Board)[] = [A, { kind: "c", at: [3], wide: "w" }];\nout.push(...edges);\nconsole.log(show(out));`, /pushing a spread of .*only a same-element-type array spreads/),
  refused("a-set", `const s = new Set<number>([1]);\nconst o: (number | string)[] = [];\no.push(...s);\nconsole.log(o);`, /pushing a spread of 'Set<number>'/),
];

/** The lists inside the elements, written on one side, as the loop is refused. */
const INSIDE = /would hold a COPY .* writes to (values of the slot's type|the original's fields)/;
const tree = (id: string, rest: string, types = TREE): Row => ({ id: `tree-${id}`, src: `${types}\n${rest}`, refuses: /^SC1090/, refusesWith: INSIDE });
const KID = `{ n: 3, m: 4, kids: [] }`;
const REFUSED_TREES: Row[] = [
  tree("written-through-the-original", `out.push(...walls);\nwalls[0]!.kids.push(${KID});\nconsole.log(out[0]!.kids.length);`),
  tree("written-through-the-original-loop", `for (const w of walls) out.push(w);\nwalls[0]!.kids.push(${KID});\nconsole.log(out[0]!.kids.length);`),
  tree("written-through-the-copy", `out.push(...walls);\nout[0]!.kids.push({ n: 3, kids: [] });\nconsole.log(walls[0]!.kids.length);`),
  tree("fresh-list", `out.push(...walls.slice());\nout[0]!.kids.push({ n: 3, kids: [] });\nconsole.log(walls[0]!.kids.length);`),
  tree("rest-written-through-the-original", `const f = (...l: Piece[]): number => { l.push({ n: 8, kids: [] }); walls[0]!.kids.push(${KID}); return l[0]!.kids.length; };\nconsole.log(f(...walls));`),
  tree("rest-written-through-the-copy", `const f = (...l: Piece[]): void => { l[0]!.kids.push({ n: 3, kids: [] }); };\nf(...walls);\nconsole.log(walls[0]!.kids.length);`),
  tree("array-literal", `const l: Piece[] = [...walls];\nl.push({ n: 8, kids: [] });\nl[0]!.kids.push({ n: 3, kids: [] });\nconsole.log(walls[0]!.kids.length);`),
  tree("two-types", `out.push(...walls);\ng.items.push({ n: 3, m: 4, grp: { items: [], g: 2 } });\nconsole.log(out[0]!.grp.items.length);`, `interface G { items: Wall[]; g: number }
interface Wall { n: number; m: number; grp: G }
interface H { items: Piece[] }
interface Piece { n: number; grp: H }
const g: G = { items: [], g: 1 }, walls: Wall[] = [{ n: 1, m: 2, grp: g }], out: Piece[] = [];`),
  tree("classes", `out.push(...walls);\nwalls[0]!.add(new Wall(2));\nconsole.log(out[0]!.kids.length);`, `class Wall { m = 1; kids: Wall[] = []; constructor(public n: number) {} add(c: Wall): void { this.kids.push(c); } }
interface Piece { n: number; kids: Piece[] }
const walls = [new Wall(1)], out: Piece[] = [];`),
  // Nothing is written but `out`, a list of the same type as those inside: refused, as the loop is.
  tree("only-read", `out.push(...walls);\nconsole.log(out[0]!.kids.length);`),
  tree("only-read-loop", `for (const w of walls) out.push(w);\nconsole.log(out[0]!.kids.length);`),
];

/** Stops by name here, not in Node: tells which lowering is the program. */
const STOP = `const h: number[] = []; h[2] = 1; h.map((x) => x);`;

/** Built before GH #1142. */
const BUILT: Row[] = [
  { id: "built-same-type", src: `${T}\nconst l: Wall[] = [];\nconsole.log(l.push(...walls), l.push(...l), l.length);` },
  { id: "built-loop", src: `${T}\nfor (const w of walls) out.push(w);\nconsole.log(show(out));` },
  { id: "built-rest", src: `${T}\nconst f = (...l: Piece[]): string => show(l);\nconsole.log(f(...walls), out.length);` },
  { id: "built-never-called", src: `${T}\nexport function f(): void { out.push(...walls); }\nconsole.log(walls.length);` },
  {
    // The field is left out, as a function that holds a refused use is.
    id: "built-without-the-function-that-pushes",
    src: `${T}
const n = [1], l: (number | string)[] = [];
const o: { f: any; k: number } = { f: <X,>(x: X) => { l.push(...n); ${STOP} return x; }, k: 1 };
if (o.f) o.f(1);
console.log(o.k);`,
  },
  {
    id: "built-without-the-function-that-calls",
    src: `${T}
const f = (...l: Piece[]): number => l.push({ kind: "q", at: [9] });
const o: { f: any; k: number } = { f: <X,>(x: X) => { walls.pop(); f(...walls); ${STOP} return x; }, k: 1 };
if (o.f) o.f(1);
console.log(o.k);`,
  },
  {
    // The push of a list counts as a write to its records there.
    id: "built-without-the-function-that-copies",
    src: `${T}
const l: Wall[] = [];
const o: { f: any; k: number } = { f: <X,>(x: X) => { l.push(...walls); const p: Piece = walls[0]!; ${STOP} return p.kind; }, k: 1 };
if (o.f) o.f(1);
console.log(o.k);`,
  },
  {
    // Only a list spread under the lift has its own pair set apart from the
    // lists inside it: without, `walls.slice()` here is judged as ever.
    id: "built-fresh-list-of-a-tree-returned",
    src: `interface Wall { n: number; m: number; kids: Wall[] } interface Piece { n: number; kids: Piece[] }
const walls: Wall[] = [{ n: 1, m: 2, kids: [] }];
const f = (): Piece[] => [...walls.slice()]; const q: Piece[] = []; q.push({ n: 9, kids: [] });
console.log(f()[0]!.n, f()[0]!.kids.length, q.length);`,
  },
  {
    // Wrong before too: a loop makes a record of a hole. This program's code
    // stays as it was; the copies of a lifted spread are right (HOLES).
    id: "built-loop-over-holes",
    src: `${T}
const h: Wall[] = []; h[1] = A;
for (const w of h) out.push(w);
console.log(out.length, out[0] === undefined);`,
    gap: { issue: "a hole copied into a record by a loop, found with GH #1142", stdout: "2 false\n" },
  },
  {
    id: "built-js-stops-at-the-push",
    entry: "main.js",
    src: `/** @type {{ k: string, n: number }[]} */ const walls = [{ k: "a", n: 1 }];
/** @type {{ k: string }[]} */ const out = [];
console.log("start");
out.push(...walls);
console.log(out.length);`,
    fence: { text: /pushing a spread of/, stdout: "start\n" },
  },
];

const dir = mkdtempSync(join(tmpdir(), "tsinter-push-spread-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => { vi.restoreAllMocks(); });
const LIFT = "spread of a converted list";

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a spread of a converted list (${backend})`, () => {
    for (const row of [...PUSHES, ...UNASSIGNED, ...HOLES, ...RESTS, ...TREES, ...REFUSED, ...REFUSED_TREES, ...BUILT]) test(row.id, () => check(row, backend), 120_000);
  });
}

/** What the program compiles to, or why it is refused. */
async function built(id: string, row: Row): Promise<Buffer | string> {
  const entry = join(dir, `${id}-${row.entry ?? "main.ts"}`);
  writeFileSync(entry, row.src);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  return res.ok ? readFileSync(res.binaryPath!) : res.diagnostics.map((d) => d.message).join("\n");
}

describe("a program that built keeps its bytes", () => {
  for (const row of BUILT) {
    test(row.id, async () => {
      const now = await built(row.id, row);
      const takes = RefusalLifts.prototype.takes;
      vi.spyOn(RefusalLifts.prototype, "takes").mockImplementation(function (this: RefusalLifts, name) { return name !== LIFT && takes.call(this, name); });
      const without = await built(row.id, row);
      expect(typeof without).not.toBe("string");
      expect(Buffer.compare(now as Buffer, without as Buffer)).toBe(0);
    }, 120_000);
  }
});

test("the lift is asked for only where a spread is refused", async () => {
  const asked = vi.spyOn(RefusalLifts.prototype, "takes");
  const names = async (id: string, src: string): Promise<boolean> => { asked.mockClear(); await built(id, { id, src }); return asked.mock.calls.some(([name]) => name === LIFT); };
  // Refused for something else, with spreads that are not.
  expect(await names("other", `${T}\nconst l: Wall[] = [];\nl.push(...walls);\nconst f = (...p: Piece[]): number => p.length;\nconsole.log(f(...walls), l.unshift(...walls, ...walls));\ndelete walls[0];`)).toBe(false);
  // Refused by S125, with no spread.
  expect(await names("no-spread", `${T}\nfor (const w of walls) out.push(w);\nconsole.log(out);`)).toBe(false);
  expect(await names("spread", `${T}\nout.push(...walls);\nconsole.log(out.length);`)).toBe(true);
}, 120_000);

test("a long list spread again and again is converted in linear time", async () => {
  await check({
    id: "long",
    src: `${TYPES}
const w: Wall[] = [];
for (let i = 0; i < 100000; i++) w.push({ kind: "k", at: [i], along: [] });
const out: Piece[] = [];
for (let k = 0; k < 10; k++) out.push(...w);
console.log(out.length, out[999999]!.at[0]);`,
  }, "wasm-native");
}, 60_000);
