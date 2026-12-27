/* Record families with ARRAY fields (SEMANTICS.md S179): the array is one
 * object, whichever type of the family it is reached through. What stays
 * refused, and which lowering a program gets: wasm-record-families.test.ts. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

/** One type requires the array, the other lets a record lack it: `e` and
 * `out[0]` are one record, with one array. */
const ARRAY = `interface S { w: number; held: boolean[] }
interface W { w: number; held?: boolean[] }
const e: S = { w: 1, held: [true] };
const out: W[] = [];
out.push(e);
e.w = 5;
console.log(out[0] === e, out[0]);
`;
const ARRAY_LIE = `${ARRAY}const isS = (x: W): x is S => x.w > 0;
const bare: W = { w: 7 };
`;
const ARRAY_STOPS = { text: /a record gives undefined where its type says a value/, stdout: "true { w: 5, held: [ true ] }\n" };

/** `take` clears the array through the type that lets a record lack it, so a
 * copy would show (the programs of wasm-s125-m.test.ts's S125-P rows). */
const TAKEN = `interface R { at: number[]; n?: number[] }
type Found = { at: number[]; n: number[] };
const take = (r: R): number => { r.n = undefined; return r.at.length + (r.n === undefined ? 10 : 0); };
const read = (i: number): Found | null | "model" => (i === 0 ? null : i === 1 ? "model" : { at: [i], n: [i, i] });
`;

const MATCH: Row[] = [
  row("array-shared", `${ARRAY}const h = e.held;
h.push(false);
out[0]!.held!.push(true);
out[0]!.held![0] = false;
console.log(out[0]!.held === e.held, h === out[0]!.held, e.held.length, e, out);
out[0]!.held = [true, true];
console.log(h === e.held, out[0]!.held === e.held, h, e.held, JSON.stringify(out));
e.held = h;
h.length = 1;
console.log(out[0]!.held === h, out[0]!.held);`),
  row("array-elements", `interface S { a: number[]; b: string[]; c: bigint[]; d: number[][]; f: string[][][] }
interface W { a: number[]; b?: string[]; c?: bigint[]; d?: number[][]; f?: string[][][]; g?: boolean[][] }
const e: S = { a: [], b: ["x", "it's"], c: [1n], d: [[1, 2], []], f: [[["y"], []], []] };
const out: W[] = [];
out.push(e);
e.a.push(4);
e.d[1]!.push(3);
out[0]!.f![0]![1]!.push("z");
const inner = out[0]!.d![0]!;
console.log(out[0] === e, inner === e.d[0], e, out[0]!.g?.length);
console.log(JSON.stringify([e.a, e.b, e.d, e.f]), Object.keys(e), out[0]!.c?.[0]);
out[0]!.g = [[true], []];
console.log(e, Object.keys(e));`),
  row("array-only-one-has", `interface A { w: number; n: number[] }
interface B { w: number; n: number[]; s?: string[]; t?: number[][] }
const a: A = { w: 1, n: [1] };
const list: B[] = [];
list.push(a);
a.n.push(2);
console.log(list[0] === a, list, Object.keys(a), "s" in a, "s" in list[0]!, JSON.stringify(list));
list[0]!.s = [];
console.log(a, "s" in a, list[0]!.t);
const b = list[0]!;
console.log({ ...b }, { ...b }.n === a.n);`),
  row("array-holes", `interface S { w: number; n: number[] }
interface W { w: number; n?: number[] }
const e: S = { w: 1, n: new Array<number>(2) };
const out: W[] = [];
out.push(e);
e.n[3] = 4;
console.log(out[0] === e, e.n.length, JSON.stringify(out), out[0]!.n![1]);
out[0]!.n!.length = 0;
console.log(e, JSON.stringify(e));`),
  row("array-read", `${ARRAY}e.held.push(false);
for (const h of e.held) console.log(h);
for (const h of out[0]!.held ?? []) console.log(h);
const { held, ...rest } = e;
const { held: maybe = [], w } = out[0]!;
let v: boolean[] = [];
({ held: v } = e);
console.log(held === e.held, rest, maybe === held, w, v === held, [...e.held, ...(out[0]!.held ?? [])]);
console.log(e.held.map((x) => !x), out[0]!.held?.indexOf(false), e["held"].length, e.held.at(-1), out.map((x) => x.held?.length ?? -1));
const take = (x: S): number => x.held.length;
const bare: W = { w: 9 };
console.log([e].map(take), bare, Object.values(bare), Object.values(e), Object.entries(e));`),
  row("array-guarded", `${ARRAY}const add = (x: W): void => { if (x.held === undefined) x.held = []; x.held.push(true); };
const more = (x: W): void => { x.held ??= []; x.held.push(false); };
const turn = (x: W): void => { if (x.held !== undefined && x.held.length > 0) x.held[0] = !x.held[0]; };
const count = (x: W): number => { let n = 0; if (x.held) for (const h of x.held) if (h) n++; return n; };
const bare: W = { w: 9 };
turn(bare); add(bare); add(e); more(bare); more(e); turn(e); more({ w: 1 });
console.log(bare, e, out[0]!.held === e.held, count(bare), count(e), count({ w: 1 }));
const clear = (x: W): void => { x.held = undefined; };
for (const f of [(x: W) => x.held!.length, (x: W) => { if (x.held !== undefined) { clear(x); x.held.push(true); } return 1; }]) {
  try { console.log(f(e)); } catch (x) { console.log((x as Error).message); }
}`),
  row("array-undefined", `${ARRAY}const u: W = { w: 2, held: undefined };
const bare: W = { w: 3 };
out.push(u, bare);
console.log(out, Object.keys(u), Object.keys(bare), "held" in u, "held" in bare, JSON.stringify(out));
console.log({ ...e, ...u }, { ...e, ...bare }, { ...u, held: [] }, { ...e, extra: 1 });
const c = { ...e };
console.log(c.held === e.held, Object.assign({ w: 0, held: [] } as S, e).held === e.held);
delete out[0]!.held;
console.log(e, Object.keys(e));`),
  row("array-values-without-the-key", `${ARRAY_LIE}const l = bare as S;\nconsole.log(Object.values(l), Object.entries(l), l, JSON.stringify(l));`),
  ...["", "readonly "].map((ro) => row(`array-${ro === "" ? "null" : "readonly"}`, `interface A { w: number; n: ${ro}number[] | null }
interface B { w: number; n: ${ro}number[] | null; m?: ${ro}string[] | null }
const n: number[] = [1];
const a: A = { w: 1, n };
const list: B[] = [];
list.push(a);
a.w = 5;
n.push(2);
list[0]!.m = null;
console.log(list[0] === a, list, a.n === n, list[0]!.n === n, list[0]!.m === null);
a.n = null;
console.log(a, JSON.stringify(list));`)),
  // Whichever type is met first, the keys keep the order they were made in.
  ...["S = { kind: \"f\", w: 0, held: [] }", "W = { kind: \"f\", w: 0 }"].map((first, i) => row(`array-key-order-${i}`, `interface S { kind: string; w: number; guards?: boolean; held: boolean[] }
interface W { kind: string; held?: boolean[]; w: number; guards?: boolean }
const f: ${first};
const p: W = { kind: "wall", w: 1, guards: true };
const e: S = { ...p, held: [true] };
const all: W[] = [f];
all.push(e);
e.w = 4;
console.log(all[1] === e, all, Object.keys(e), JSON.stringify(all));`)),
  row("array-in-a-union", `interface S { kind: "wall"; w: number; held: boolean[] }
interface Wall { kind: "wall"; w: number; held?: boolean[] }
interface Kerb { kind: "kerb"; h: number }
const e: S = { kind: "wall", w: 1, held: [true] };
const out: (Wall | Kerb)[] = [{ kind: "kerb", h: 2 }];
out.push(e);
e.held.push(false);
for (const x of out) console.log(x.kind === "wall" ? x.held?.length : x.h, x === e, x);
const val = (x: number | S | Wall): number => (typeof x === "number" ? x : x.held?.length ?? x.w);
console.log(val(3), val(e), val({ kind: "wall", w: 8 }));`),
  row("array-taken-shared", `${TAKEN}type Other = { at: number[]; n: number[]; tag: string };
const shared: Found = { at: [7], n: [7] };
const other: Found = { at: [8], n: [8] };
const pick = (i: number): Found | null => (i === 0 ? null : i === 1 ? shared : { at: [i], n: [1] });
const c = (i: number): number => { const f = pick(i); return f === null || f === other ? 0 : take(f); };
console.log(c(0), c(1), shared, c(2), other);
const two = (i: number): Found | Other => (i === 0 ? { at: [0], n: [0], tag: "o" } : { at: [i], n: [1] });
const d = (i: number): string => { const f = two(i); const n = "tag" in f ? 0 : take(f); return n + ":" + f.at.length; };
console.log(d(0), d(1));`),
  row("array-taken-again", `${TAKEN}function loops(): void {
  const f = read(5);
  if (!f || typeof f === "string") return;
  for (let k = 0; k < 2; k++) console.log(take(f), f);
  let late!: Found;
  for (let k = 0; k < 2; k++) { if (k === 0) late = { at: [k], n: [1] }; console.log(take(late), late); }
}
loops();
let held: Found | null | "model" = null;
function again(i: number, deep: boolean): string {
  held = read(i);
  const inner = deep ? again(i, false) : "";
  if (!held || typeof held === "string") return "x";
  return inner + take(held);
}
console.log(again(3, true), again(1, true), held);`),
  row("array-wrapped", `${ARRAY}interface N { n: S }
interface M { n: W }
const n: N = { n: e };
const m: M = n;
n.n.held.push(false);
const lists = new Map<string, W[]>([["a", [e]]]);
console.log(m.n === e, m, lists.get("a")![0]!.held === e.held);`),
  row("array-cloned", `${ARRAY}const c = structuredClone(e);
const d: any = e;
d.held.push(false);
console.log(c, c.held === e.held, d.held === e.held, d, structuredClone(out), e.held.length);`),
  row("array-generic", `${ARRAY}const show = <T,>(x: { w: number; held: T }): void => { console.log(x.held); };
const w: W = { w: 3 };
show(e);
show(w as { w: number; held: boolean[] | undefined });
const len = <T extends W>(x: T): number => x.held?.length ?? -1;
console.log(len(e), len(w));`),
  row("array-from-json", `${ARRAY}const j = JSON.parse('{"w":2,"held":[true,false]}') as S;
out.push(j);
j.held.push(true);
console.log(out[1] === j, out);`),
];

const STOP: Row[] = [
  // (Where Node throws a TypeError a `try` catches it, but not the stop.)
  ...([
    ["length", "try { if (isS(bare)) console.log(bare.held.length); } catch { console.log(\"caught\"); }"],
    ["index", "try { if (isS(bare)) console.log(bare.held[0]); } catch { console.log(\"caught\"); }"],
    ["loop", "try { if (isS(bare)) for (const h of bare.held) console.log(h); } catch { console.log(\"caught\"); }"],
    ["push", "try { if (isS(bare)) bare.held.push(true); } catch { console.log(\"caught\"); }"],
    ["element-write", "try { if (isS(bare)) bare.held[0] = true; } catch { console.log(\"caught\"); }"],
    ["copy", "try { if (isS(bare)) console.log([...bare.held]); } catch { console.log(\"caught\"); }"],
    ["pattern-in-try", "try { if (isS(bare)) { const { held } = bare; console.log(held); } } catch { console.log(\"caught\"); }"],
    ["passed-on", "const f = (h: boolean[]): number => h.length;\ntry { if (isS(bare)) console.log(f(bare.held)); } catch { console.log(\"caught\"); }"],
    ["values", "bare.held = undefined;\nif (isS(bare)) console.log(Object.values(bare).length);"],
    ["spread", "bare.held = undefined;\nif (isS(bare)) { const t: { w: number; held: boolean[]; x: number } = { ...e, ...bare, x: 1 }; console.log(t); }"],
    ["written-undefined", "out[0]!.held = undefined;\nconsole.log(e.held);"],
  ] as const).map(([id, src]) => row(`array-${id}`, `${ARRAY_LIE}${src}`, { fence: ARRAY_STOPS })),
  row("array-taken-shared-read", `${TAKEN}const shared: Found = { at: [7], n: [7] };\nconsole.log(take(shared));\nconsole.log(shared.n);`, { fence: { ...ARRAY_STOPS, stdout: "11\n" } }),
  row("array-taken-then-read", `${TAKEN}const f = read(2);
if (f !== null && f !== "model") { console.log(take(f)); try { console.log(f.n.length); } catch { console.log("caught"); } }`, { fence: { ...ARRAY_STOPS, stdout: "11\n" } }),
  // As in every program (S119): JSON and `length` are answered, a print is not.
  row("array-holes-printed", `${ARRAY}e.held[3] = true;\nconsole.log(out);`, { fence: { text: /an array that may hold holes/, stdout: "true { w: 5, held: [ true ] }\n" } }),
];

describe.each(["wasm", "wasm-native"] as const)("record families with arrays on %s", (backend) => {
  test.each(MATCH)("$id matches Node", (r) => check(r, backend), 120_000);
  test.each(STOP)("$id stops by name", (r) => check(r, backend), 120_000);
});
