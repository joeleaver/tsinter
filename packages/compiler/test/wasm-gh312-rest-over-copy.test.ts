/* GH #312 (SEMANTICS.md S125's GH #312 amendment): an object rest that takes
 * every declared field of a record asks the object it is a copy of for what
 * the copy lost, as that object is at that moment. Both wasm lanes, Node the
 * oracle. What cannot be carried (GH #1061) leaves the whole program as it is
 * without this: the same bytes. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { type AddedLowerings, buildProgram, hasAdded } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { chooseLowering } from "../src/frontend/lowering/lowering-choice.js";
import { analyze, compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** What the rests of a build do: ask ("on"), as if this were not there
 * ("off"), or ask through helpers the build cannot emit ("broken"). */
const rests = vi.hoisted(() => ({ mode: "on" as "on" | "off" | "broken", carried: 0 }));
vi.mock("../src/frontend/lowering/lost-fields/rest-over-copy.js", async (original) => {
  const real = await original<typeof import("../src/frontend/lowering/lost-fields/rest-over-copy.js")>();
  return {
    ...real,
    restOverCopy: (...a: Parameters<typeof real.restOverCopy>) => (rests.mode === "off" ? a[1] : real.restOverCopy(...a)),
    fillRests: (...a: Parameters<typeof real.fillRests>) => {
      if (rests.mode !== "broken") real.fillRests(...a);
    },
    shownLoss: (...a: Parameters<typeof real.shownLoss>) => {
      const said = rests.mode === "off" ? undefined : real.shownLoss(...a);
      if (said === "carried") rests.carried++;
      return said;
    },
  };
});

const COPY = /the slot would hold a COPY where JavaScript shares the object/;
/** Equals Node. */
const runs = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};` });
/** Refuses the build: as a copy that a use could tell from its original, or with `why`. */
const refused = (id: string, why: "COPY" | RegExp, src: string): Row => ({ id, src: `${src}\nexport {};`, refuses: why === "COPY" ? /SC1090/ : why, ...(why === "COPY" ? { refusesText: COPY } : {}), ...(src.includes('"node:') ? { nodeTypes: true as const } : {}) });

/** Each printed less than Node before GH #312. */
const FIXED: Row[] = [
  runs("ROC-01 a parameter's rest prints what the copy lost", `const f = ({ n, ...r }: { n: number }) => r;
const o = { n: 1, e: 2 };
console.log(f(o));`),
  runs("ROC-02 a declared rest serialized", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const { shape, ...rest } = make(1);
console.log(shape, JSON.stringify(rest));`),
  runs("ROC-03 a rest of an instance held as an interface", `class Ball { shape = "ball"; radius = 2; }
interface AnyShape { shape: string }
const get = (): AnyShape => new Ball();
const { shape, ...rest } = get();
console.log(shape, rest);`),
  runs("ROC-04 the original's fields at that moment: changed, deleted and added later, undefined and null", `type O = { n: number; e: number; d?: string; u: number | undefined; z: string | null };
const o: O = { n: 1, e: 2, u: undefined, z: null };
const f = ({ n, ...r }: { n: number }) => r;
console.log(f(o), Object.keys(f(o)).join(), JSON.stringify(f(o)));
const later = (k: number): object => { const s = (q: { n: number }, w: () => void): object => { w(); const { n, ...r } = q; return r; }; const p: O = { n: 1, e: k, d: "d", u: 1, z: "z" }; return s(p, () => { p.e = 7; delete p.d; p.u = undefined; p.z = null; }); };
console.log(later(3), Object.keys(later(3)).join());
const grow = (): object => { const s = (q: { n: number }, w: () => void): object => { w(); const { n, ...r } = q; return r; }; const p: O = { n: 1, e: 2, u: 1, z: "z" }; return s(p, () => { p.d = "late"; }); };
console.log(grow());`),
  runs("ROC-05 a copy of a copy", `const g = (): { a: number; b: number } => { const o = { a: 1, b: 2, c: 3 }; return o; };
const h = (): { a: number } => g();
const { a, ...r } = h();
console.log(a, r);`),
  runs("ROC-06 a getter runs once for each rest", `let runs = 0;
const get = (): { n: number } => { const o = { n: 1, get e(): number { runs++; return runs * 10; }, z: "z" }; return o; };
const f = ({ n, ...r }: { n: number }): object => r;
console.log(runs); const r1 = f(get()); console.log(runs, r1, runs); console.log(f(get()), runs);`),
  runs("ROC-07 two getters run in the key order, around a data field", `let l = "";
const mk = (): { n: number } => { const o = { n: 1, get b(): string { l += "b"; return "B"; }, a: 1, get c(): string { l += "c"; return "C"; } }; return o; };
const { n, ...r } = mk(); console.log(l, r);`),
  runs("ROC-08 a getter with a log and a counter", `let runs = 0;
let log = "";
const o = { n: 1, get a() { runs++; log += "a"; return runs; }, get b() { return "b" + runs; } };
const q: { n: number } = o;
const { n, ...r } = q; console.log(n, r, runs, log);
const { n: m, ...s } = q; console.log(m, s, runs, log);`),
  runs("ROC-10 a setter alone and a pair", `let v = 0;
const mk = (): { n: number } => { const o = { n: 1, set w(x: number) { v = x; }, get e(): number { return v; }, set e(x: number) { v = x; } }; return o; };
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(mk()));`),
  runs("ROC-11 the order the keys were added in", `const mk = (k: boolean): { n: number } => { const o: { n: number; b?: number; a?: number } = { n: 1 }; if (k) { o.a = 1; o.b = 2; } else { o.b = 2; o.a = 1; } return o; };
const f = ({ n, ...r }: { n: number }): object => r;
console.log(Object.keys(f(mk(true))).join(), Object.keys(f(mk(false))).join());`),
  runs("ROC-12 integer keys first", `const o = { n: 1, b: 1, 2: "two", 1: "one" };
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(o));`),
  runs("ROC-13 an index signature's keys", `const mk = (): { n: number } => { const o: { n: number; [k: string]: number } = { n: 1, b: 2, "2": 4, "1": 5 }; return o; };
const { n, ...r } = mk();
console.log(r);`),
  runs("ROC-14 renamed, quoted and defaulted takes", `const o = { n: 1, k: 2, e: 3 };
const f = ({ n: a = 5, k: kk, ...r }: { n: number; k: number }): object => r;
console.log(f(o));
const g = ({ "n": a, ...r }: { n: number }): object => r;
console.log(g(o));`),
  runs("ROC-15 a plain field that holds undefined", `const o = { n: 1, e: undefined as unknown as number, z: 1 };
const f = ({ n, ...r }: { n: number }): object => r;
console.log(o, Object.keys(o).join(), f(o), Object.keys(f(o)).join());`),
  runs("ROC-16 a key a checked value lacked", `type O = { n: number; e: number; z: string };
const mk = (): O => JSON.parse('{"n":1,"z":"q"}') as O;
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(mk()), Object.keys(f(mk())).join());`),
  runs("ROC-17 a class's optional and unassigned fields", `class K { n = 1; opt?: string; d!: number; constructor(k: boolean) { if (k) this.opt = "o"; } }
const mk = (k: boolean): { n: number } => new K(k);
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(mk(true)), f(mk(false)));`),
  runs("ROC-18 private, static and readonly members", `class K { n = 1; #p = 2; private q = 3; static s = 1; get g(): number { return this.#p; } readonly z = "z"; }
const mk = (): { n: number } => new K();
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(mk()));`),
  runs("ROC-19 functions and methods with a dynamic form", `const o = { n: 1, f: (a: number, b: string): string => a + b, g(): void { console.log("g"); }, h: async (): Promise<number> => 3 };
const f = ({ n, ...r }: { n: number }): object => r;
const r = f(o);
console.log(Object.keys(r).join());
console.log(typeof (r as any).g, typeof (r as any).f);`),
  runs("ROC-20 for-of and an array pattern", `const xs = (): { k: string }[] => { const s = [{ k: "a", v: 1 }, { k: "b", v: 2 }]; return s; };
for (const { k, ...r } of xs()) console.log(k, r);
const [{ k, ...q }] = xs(); console.log(k, q);`),
  runs("ROC-21 an awaited copy", `interface N { n: number }
const get = async (): Promise<N> => { const o = { n: 1, e: [1] }; return o; };
const { n, ...r } = await get();
console.log(n, r);`),
  runs("ROC-22 a source that may be undefined, and elements", `const mk = (k: boolean): { n: number } | undefined => { const o = { n: 1, e: 2 }; return k ? o : undefined; };
const { n, ...r } = mk(true) ?? { n: 0 };
const { n: m, ...s } = mk(false) ?? { n: 0 };
console.log(n, r, m, s);
const xs: { n: number }[] = [{ n: 1, e: 5 } as { n: number; e: number }, { n: 2 }];
for (const { n, ...r } of xs) console.log(n, r);`),
  runs("ROC-23 a nested pattern and the outer one", `const mk = (): { q: { n: number } } => { const o = { q: { n: 1, e: 2 }, w: 1 }; return o; };
const { q: { n, ...r }, ...s } = mk();
console.log(n, r, s);`),
  runs("ROC-24 the rest in typed slots", `const mk = (): { n: number } => { const o = { n: 1, e: 2 }; return o; };
const f = ({ n, ...r }: { n: number }): {} => r;
const { n, ...r } = mk(); const t: {} = r; const w: { e?: number } = r;
console.log(f(mk()), t, w, w.e, "e" in r);`),
  runs("ROC-25 the original's own objects, not copies", `interface T { n: number; next: T | null; name: string }
const a: T = { n: 1, next: null, name: "a" }; a.next = a;
const f = ({ n, ...r }: { n: number }): object => r;
const r = f(a) as { next: T };
console.log(r.next === (f(a) as { next: T }).next, Object.keys(r).join());`),
  runs("ROC-26 a frozen original", `const mk = (): { n: number } => { const o = Object.freeze({ n: 1, e: 2 }); return o; };
const { n, ...r } = mk();
console.log(r, Object.isFrozen(r));`),
  runs("ROC-27 a cast literal and a spread", `const f = ({ n, ...r }: { n: number }): object => r;
console.log(f({ n: 1, e: 2 } as { n: number; e: number }));
const s = { e: 2 };
console.log(f({ n: 1, ...s }));`),
  runs("ROC-28 an assignment to object, unknown and a field", `const mk = (): { n: number } => { const o = { n: 1, e: 2 }; return o; };
let n: number; let r: object; let u: unknown; const box: { r: object } = { r: {} };
({ n, ...r } = mk()); console.log(n, r);
({ n, ...u } = mk()); console.log(n, u);
({ n, ...box.r } = mk()); console.log(n, box);`),
  runs("ROC-29 an assignment to every kind of target", `const mk = (): { n: number } => { const o = { n: 1, e: 2, a: [1], o: { z: 1 } }; return o; };
let n = 0; let a: any; let u: unknown; let o: object; let t: {}; const h: Record<string, unknown> = {};
({ n, ...a } = mk()); console.log(a, a.e, Object.keys(a)); a.q = 1; console.log(a);
({ n, ...u } = mk()); console.log(u, JSON.stringify(u));
({ n, ...o } = mk()); console.log(o, "e" in o);
({ n, ...t } = mk()); console.log(t);
for ({ n, ...a } of [mk(), mk()]) console.log(a);
[{ n, ...a }] = [mk()]; console.log(a);
({ n, ...h.x } = mk()); console.log(h);
class K { r: any = null; go(): void { ({ n, ...this.r } = mk()); console.log(this.r); } }
new K().go();
const v = ({ n, ...a } = mk()); console.log(v.n, a);`),
  runs("ROC-30 an assignment to a typed target", `const mk = (): { n: number } => { const o = { n: 1, e: 2 }; return o; };
let n: number; let r: {};
({ n, ...r } = mk()); console.log(n, r);`),
];

/** Right before GH #312, and still: their rests ask, and lost nothing or are not looked at. */
const ASKED: Row[] = [
  runs("ROK-01 a rest of an object that is no copy", `const f = ({ n, ...r }: { n: number }) => r;
const g = (q: { n: number }): number => q.n;
const wide = { n: 1, e: 2 };
console.log(f({ n: 4 }), g(wide));`),
  runs("ROK-02 a rest nothing reads", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const { shape, ...rest } = make(1);
console.log(shape);`),
  runs("ROK-03 a rest that keeps a declared field", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const plain = (): AnyShape => ({ shape: "dot" });
function restOf(s: AnyShape): object { const { shape, ...rest } = s; return rest; }
restOf(make(1));
console.log(restOf(plain()));`),
  runs("ROK-04 a rest only tested for truth", `type Name = string | { kind: string };
const f = ({ inc, ...rest }: { inc: readonly Name[] }): number => { const held = rest; return inc.length + (held ? 1 : 0); };
const wide = { inc: ["p"], n: 7 };
console.log(f(wide));`),
  runs("ROK-05 a rest that is written to", `const f = (q: { n: number }): object => { const { n, ...rest } = q; const out: Record<string, unknown> = rest; out["m"] = n; return out; };
const g = (q: { n: number }): number => q.n;
const wide = { n: 1, e: 2 };
console.log(f({ n: 3 }), g(wide));`),
  runs("ROK-06 a program with both a lacked key and an undefined one", `type O = { n: number; e: number; z: string };
const mk = (k: boolean): O => k ? JSON.parse('{"n":1,"z":"q"}') as O : { n: 1, e: undefined as unknown as number, z: "w" };
const f = ({ n, ...r }: { n: number }): object => r;
f(mk(true)); f(mk(false));
console.log("done");`),
];

/** Right before GH #312, and built as before it. */
const SAME: Row[] = [
  runs("ROS-01 a chain of copies read by its declared fields", `const o = { s: "x", d: 2 };
const p: { s: string } = o;
const w: { s: string; d?: number } = p;
console.log(w.s);`),
  runs("ROS-02 an optional field read off an object that is no copy", `const f = (p: { s: string }): number => { const w: { s: string; d?: number } = p; return w.d ?? -1; };
const g = (p: { s: string }): string => p.s;
const wide = { s: "x", d: 2 };
console.log(f({ s: "y" }), g(wide));`),
  runs("ROS-03 another type of the chain", `const o = { s: "x", d: "two" };
const p: { s: string } = o;
const w: { s: string; d?: number } = p;
console.log(w.s.length);`),
  runs("ROS-04 a print only an object that is no copy reaches", `type Name = string | { kind: string };
const show = (q: { inc: readonly Name[] }, loud: boolean): void => { if (loud) console.log(q); };
const mid = (q: { inc: string[] }, loud: boolean): void => { show(q, loud); };
const wide = { inc: ["p"], extra: 1 };
mid(wide, false);
mid({ inc: ["z"] }, true);`),
  runs("ROS-05 Object.assign from a declared type", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const o: Record<string, unknown> = {};
Object.assign(o, make(2));
console.log(o["shape"]);`),
  runs("ROS-06 a callback's array, for its length", `type Name = string | { kind: string };
let kept: readonly Name[] = [];
function all(names: readonly Name[]): number { let n = 0; names.forEach((x, i, a) => { n = a.length - i; }); return n; }
const names = ["p", "r"];
console.log(all(names));
names.push("q");
console.log(names.length);`),
  runs("ROS-07 a push to another array", `type Name = string | { kind: string };
let kept: readonly Name[] = [];
function all(names: readonly Name[]): number { names.forEach((n, i, a) => { kept = a; }); return 0; }
const names = ["p"];
const other: string[] = [];
all(names);
other.push("q");
console.log(kept.length, other.length);`),
  runs("ROS-08 a read before the push", `type Name = string | { kind: string };
let kept: readonly Name[] = [];
function all(names: readonly Name[]): number { names.forEach((n, i, a) => { kept = a; }); return 0; }
const names = ["p"];
all(names);
console.log(kept.length);
names.push("q");
console.log(names.length);`),
  runs("ROS-09 a parsed source", `const q: { n: number } = JSON.parse('{"n":1,"e":2}');
const { n, ...rest } = q;
console.log(n, rest);`),
  runs("ROS-10 a chain whose field is cleared", `const o: { s: string; d: number | undefined } = { s: "x", d: 2 };
const p: { s: string } = o;
const w: { s: string; d?: number } = p;
o.d = undefined;
console.log(w.d);`),
  runs("ROS-11 an array element read by its declared field", `function gaps(xs: readonly { n: number }[]): number[] { return xs.map((x, i, a) => (i + 1 < a.length ? a[i + 1]!.n - x.n : 0)); }
const rows = [{ n: 1, e: 2 }, { n: 4, e: 2 }];
console.log(gaps(rows));
rows.push({ n: 9, e: 9 });
console.log(rows.length);`),
  runs("ROS-12 an array handed on", `type Name = string | { kind: string };
const last = (xs: readonly Name[]): number => xs.length;
function f(xs: readonly Name[]): number { let t = 0; xs.forEach((x, i, a) => { t += last(a); }); return t; }
const names = ["p", "q"];
console.log(f(names));
names.push("r");
console.log(f(names));`),
  runs("ROS-13 a source from any", `const a: any = { n: 1, e: 2 };
const q: { n: number } = a;
const { n, ...r } = q;
console.log(r);`),
  runs("ROS-14 a getter that would stop at a Date is not run", `let made = 0;
const get = (): { n: number } => { const o = { n: 1, get e(): number { made++; const d: any = { inner: { x: 1 } }; const t = new Date(0) as unknown as { a: number }; return t.a; }, z: 1 }; return o; };
const { n, ...r } = get();
console.log(n);`),
  runs("ROS-15 a getter that would stop at a write is not run", `const inner = { x: 1 };
const sh: any = inner;
const get = (): { n: number } => { const o = { n: 1, get e(): number { sh.x = "s"; return 1; } }; return o; };
const { n, ...r } = get();
console.log(n);`),
];

/** Uses that show a lost field and refuse the build. */
const REFUSED: Row[] = [
  refused("ROR-01 a rest spread after properties", /^SC1090$/, `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
function tag(s: AnyShape): object { const { shape, ...rest } = s; return { kind: shape, ...rest }; }
console.log(tag(make(3)));`),
  refused("ROR-02 a rest with a declared field left", "COPY", `const strip = (q: { id: number; name: string }) => { const { id, ...rest } = q; return rest; };
const user = { id: 1, name: "ann", email: "a@b" };
console.log(strip(user));`),
  refused("ROR-03 Object.assign to a typed record", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const t: { shape: string; radius?: number } = { shape: "" };
Object.assign(t, make(2));
console.log(t.shape, t.radius);`),
  refused("ROR-04 Object.assign to a local", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const src = { shape: "ball", radius: 4 };
const s: AnyShape = src;
const o: Record<string, unknown> = { id: 1 };
Object.assign(o, s);
console.log(JSON.stringify(o));`),
  refused("ROR-05 Object.assign to another type", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const t: { shape: string; radius?: string } = { shape: "" };
Object.assign(t, make(2));
console.log(t.shape);`),
  refused("ROR-06 a rest after a write", "COPY", `const o = { n: 1, e: 2 };
const q: { n: number } = o;
o.e = 5;
const { n, ...r } = q;
o.e = 6;
console.log(r);`),
  refused("ROR-07 an assignment from the variable itself", "COPY", `const o = { n: 1, e: 2 };
const q: { n: number } = o;
let n = 0; let r: object = {};
({ n, ...r } = q);
console.log(r);`),
  refused("ROR-08 Object.assign to an empty object", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const o = Object.assign({}, make(2));
console.log(JSON.stringify(o));`),
  refused("ROR-09 a pushed copy of an array", "COPY", `type Name = string | { kind: string };
const uniq = (xs: readonly Name[]): number => xs.filter((x, i, a) => a.indexOf(x) === i).length;
const names = ["p", "p", "q"];
console.log(uniq(names));
names.push("r");
console.log(names.length);`),
  refused("ROR-10 for-in", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
let out = "";
for (const k in make(2)) out += k + ";";
console.log(out);`),
  refused("ROR-11 a JSON replacer", /^SC2020$/, `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
console.log(JSON.stringify(make(2), (k, v) => (k === "shape" ? undefined : v)));`),
  refused("ROR-12 structuredClone", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const c = structuredClone(make(2));
console.log(c);`),
  refused("ROR-13 a spread into a record", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
const o: Record<string, unknown> = { ...make(2) };
console.log(Object.keys(o).join());`),
  refused("ROR-14 Object.entries", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
console.log(Object.entries(make(2)).length, Object.values(make(2)).length);`),
  refused("ROR-15 in", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
console.log("radius" in make(2), Object.hasOwn(make(2), "radius"));`),
  refused("ROR-16 deep equality", "COPY", `interface AnyShape { shape: string }
const make = (n: number): AnyShape => { const s = { shape: "ball", radius: n }; return s; };
import { isDeepStrictEqual } from "node:util";
console.log(isDeepStrictEqual(make(2), { shape: "ball" }));`),
  refused("ROR-17 Map.forEach", /SC2011/, `let kept: ReadonlyMap<string, { n: number }> | undefined;
function look(m: ReadonlyMap<string, { n: number }>): void { m.forEach((v, k, all) => { kept = all; }); }
const m = new Map([["a", { n: 1, e: 2 }]]);
look(m);
m.set("b", { n: 3, e: 4 });
console.log(kept!.size);`),
  refused("ROR-18 Array.from of a concat", /SC2009/, `type Name = string | { kind: string };
let kept: readonly Name[] = [];
let it: IterableIterator<Name> | undefined;
function start(names: readonly Name[]): void { it = names.values(); }
const names = ["p"];
start(names);
names.push("q");
let n = 0;
for (const x of it!) n++;
console.log(n);`),
];

/** Every kind of field, from the rest and from a print that knows the type. */
const KINDS = (extra = ""): string => `const mk = () => ({ n: 1, s: "s", num: -0, nan: NaN, b: true, g: 10n, nul: null, und: undefined, arr: [1, 2], nested: { deep: { k: "k", l: { m: 1 } } }, tup: [1, "z"] as [number, string], un: 4 as number | string, big: [{ a: 1 }], "a-b": 1${extra} });
const f = ({ n, ...r }: { n: number }): object => r;
const typed = ({ n, ...r }: ReturnType<typeof mk>) => r;
console.log(f(mk())); console.log(typed(mk()));
console.log(Object.keys(f(mk())).join() === Object.keys(typed(mk())).join());
console.log({ in: f(mk()) }); console.log({ in: typed(mk()) });`;

const VIEWS: Row[] = [
  runs("ROV-01 every kind of field prints as from its own type", KINDS()),
  runs("ROV-02 a RegExp, where another one is dynamic too", `const other: any = /o/; console.log(other);\n${KINDS(", re: /x/g")}`),
  // (A class whose constructor writes the taken field is refused with a subclass: S125 (b).)
  runs("ROV-03 instances of a class, a subclass and its subclass", `class A { own = "a"; readonly n!: number; }
class B extends A { extra = [1, 2]; }
class C extends B { last = true; }
const all: A[] = [new A(), new B(), new C()];
const get = (k: number): { n: number } => all[k]!;
const f = ({ n, ...r }: { n: number }): object => r;
console.log(f(get(0)), f(get(1)), Object.keys(f(get(2))).join(), f(get(1)) instanceof A);`),
  runs("ROV-05 an instance in the rest is the original's own", `class P { x = 1; get twice(): number { return this.x * 2; } }
const p = new P();
const mk = (): { n: number } => { const o = { n: 1, p }; return o; };
const { n, ...r } = mk();
p.x = 4;
console.log(Object.keys(r).join(), (r as any).p === p, (r as any).p instanceof P);`),
  runs("ROV-04 the rest is an object of its own", `const o = { n: 1, e: 2, in: { x: 1 } };
const f = ({ n, ...r }: { n: number }): any => r;
const r = f(o); r.e = 5; r.z = 1; r.in.x = 9; delete r.nope;
console.log(r, o, f(o), f(o) === f(o), f(o).in === f(o).in);`),
];

/** Lost fields nothing can carry: GH #1061. What Node prints, and what this
 * does. `asked`: found only once the program was lowered with them. */
const LOST: { id: string; src: string; node: string; stdout: string; asked?: 1 }[] = [
  { id: "ROL-01 a Map", src: 'const mk = (): { n: number } => { const o = { n: 1, m: new Map([["a", 1]]) }; return o; };\nconst { n, ...r } = mk();\nconsole.log(r);', node: "{ m: Map(1) { 'a' => 1 } }\n", stdout: "{}\n" },
  { id: "ROL-02 a promise", src: 'const mk = (): { n: number } => { const o = { n: 1, m: Promise.resolve(1), e: "x" }; return o; };\nconst { n, ...r } = mk();\nconsole.log(Object.keys(r).join());', node: "m,e\n", stdout: "\n" },
  { id: "ROL-03 a function that would get a copy", src: "const f = ({ n, ...r }: { n: number }): object => r;\nconst o = { n: 1, go: (xs: number[]): number => xs.length };\nconsole.log(Object.keys(f(o)).join());", node: "go\n", stdout: "\n" },
  { id: "ROL-04 the program's other rests lose theirs too", src: 'const mk = (): { n: number } => { const o = { n: 1, m: new Set([1]) }; return o; };\nconst o = { n: 1, e: 2 };\nconst f = ({ n, ...r }: { n: number }): object => r;\nconsole.log(f(o)); const { n, ...r } = mk(); console.log(n);', node: "{ e: 2 }\n1\n", stdout: "{}\n1\n" },
  { id: "ROL-05 a getter that calls into dynamic code", src: 'const d: any = { v: 1 };\nconst mk = (): { n: number } => { const o = { n: 1, get e(): number { return d.v; } }; return o; };\nconst { n, ...r } = mk();\nconsole.log(r);', node: "{ e: 1 }\n", stdout: "{}\n" },
  { id: "ROL-06 a field of type any", src: 'const mk = (): { n: number } => { const o = { n: 1, e: "x" as any, f: 2 }; return o; };\nconst { n, ...r } = mk();\nconsole.log(r);', node: "{ e: 'x', f: 2 }\n", stdout: "{}\n" },
  { id: "ROL-07 a field of type unknown", src: 'const mk = (): { n: number } => { const o = { n: 1, e: "x" as unknown, f: 2 }; return o; };\nconst { n, ...r } = mk();\nconsole.log(r);', node: "{ e: 'x', f: 2 }\n", stdout: "{}\n" },
  // (The call that runs it would test for a pending exception: GH #1051.)
  { id: "ROL-08 a getter that throws", asked: 1, src: 'const o = { n: 1, get a(): number { console.log("a"); return 1; }, get e(): number { throw new Error("boom"); } };\nconst q: { n: number } = o;\nconst f = ({ n, ...r }: { n: number }): object => r;\ntry { f(q); console.log("no"); } catch (e) { console.log((e as Error).message); }', node: "a\nboom\n", stdout: "no\n" },
  { id: "ROL-09 a getter that adds to an array, which could be frozen", asked: 1, src: 'const l: string[] = [];\nconst mk = (): { n: number } => { const o = { n: 1, get b(): string { l.push("b"); return "B"; } }; return o; };\nconst { n, ...r } = mk();\nconsole.log(l.join(), r);', node: "b { b: 'B' }\n", stdout: " {}\n" },
  { id: "ROL-10 a getter that reads a member of another object, which could be undefined", asked: 1, src: 'class C { v = 2; }\nconst c = new C();\nconst mk = (): { n: number } => { const o = { n: 1, get e(): number { return c.v; } }; return o; };\nconst { n, ...r } = mk();\nconsole.log(r);', node: "{ e: 2 }\n", stdout: "{}\n" },
];

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh312-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The module a build with the rests in `mode` makes, or what it refuses, and
 * how many of its lowerings asked. The same folder for every mode: a path may
 * be in the bytes. */
async function build(id: string, src: string, mode: typeof rests.mode): Promise<{ made: string; carried: number }> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${src}\nexport {};\n`);
  Object.assign(rests, { mode, carried: 0 });
  try {
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    return { made: res.ok ? readFileSync(res.binaryPath!).toString("base64") : JSON.stringify(res.diagnostics), carried: rests.carried };
  } finally {
    rests.mode = "on";
  }
}
/** The warnings of a fault of the compiler's own so far. */
const warned = vi.spyOn(process, "emitWarning");
const faults = (): string[] => warned.mock.calls.filter(([, o]) => (o as { code?: string } | undefined)?.code === "TSINTER_INTERNAL").map(([message]) => String(message));
/** None is due but in the tests that make one, which clear it. */
afterEach(() => {
  const all = faults();
  warned.mockClear();
  expect(all).toEqual([]);
});
/** (Not `toBe` on the bytes: a difference would print both modules.) */
const same = (a: { made: string }, b: { made: string }): boolean => a.made === b.made;

describe.each(["wasm", "wasm-native"] as const)("GH #312, %s", (backend) => {
  test.each([...FIXED, ...ASKED, ...SAME, ...REFUSED, ...VIEWS].map((r) => [r.id, r] as const))("%s", (_, row) => check(row, backend), 120_000);
});

describe("GH #312: a program without the asking rests", () => {
  test.each(LOST.map((l) => [l.id, l] as const))("%s stays lost, and the build is as without them", async (_, l) => {
    const id = l.id.split(" ")[0]!;
    // Node's side, then this one's.
    const pinned = await check(runs(id, l.src), "wasm").then(() => null, (e: { actual?: unknown; expected?: unknown }) => e);
    expect(pinned?.expected, "Node").toMatchObject({ stdout: l.node });
    expect(pinned?.actual, "here").toMatchObject({ stdout: l.stdout, exitCode: 0 });
    const on = await build(id, l.src, "on");
    expect(on.carried).toBe(l.asked ?? 0);
    expect(same(on, await build(id, l.src, "off"))).toBe(true);
  }, 120_000);

  test("ROB-01 a program that shows no loss has the same bytes, and is not lowered with them", async () => {
    for (const row of [...SAME, ...REFUSED]) {
      const id = `rob-${row.id.split(" ")[0]}`;
      const [on, off] = [await build(id, row.src, "on"), await build(id, row.src, "off")];
      expect(on.carried, row.id).toBe(0);
      expect(same(on, off), row.id).toBe(true);
    }
  }, 600_000);

  test("ROB-02 the programs fixed differ: the rests are what fixes them", async () => {
    for (const row of FIXED.slice(0, 3)) {
      const id = `rob-${row.id.split(" ")[0]}`;
      const [on, off] = [await build(id, row.src, "on"), await build(id, row.src, "off")];
      expect(on.carried, row.id).toBe(1);
      expect(same(on, off), row.id).toBe(false);
    }
  }, 120_000);

  test("ROB-03 helpers the build cannot emit: the program is built without them, the same bytes", async () => {
    for (const row of FIXED.slice(0, 3)) {
      const id = `rob-${row.id.split(" ")[0]}`;
      const [broken, off] = [await build(id, row.src, "broken"), await build(id, row.src, "off")];
      expect(broken.carried, row.id).toBe(1);
      expect(same(broken, off), row.id).toBe(true);
    }
  }, 120_000);

  test("ROB-04 the build leaves out the rests first, then what else it had", async () => {
    const ok: CompileResult = { ok: true, binaryPath: "p", cPath: "p", backend: "wasm" };
    const bad: CompileResult = { ok: false, diagnostics: [], sourceTexts: new Map() };
    type Part = keyof AddedLowerings;
    const tried = async (has: readonly Part[], good: (o: AddedLowerings) => boolean) => {
      const asked: string[] = [];
      const outcome = await buildProgram(async (o) => {
        const took = has.filter((part) => (o[part].crossed = o[part].allowed));
        asked.push(took.join(" "));
        expect(hasAdded(o)).toBe(took.length > 0);
        return good(o) ? ok : bad;
      });
      return { asked, ok: outcome.ok };
    };
    for (const other of ["unions", "defaults"] as const) {
      expect(await tried([other, "rests"], () => true)).toEqual({ asked: [`${other} rests`], ok: true });
      expect(await tried([other, "rests"], (o) => !o.rests.crossed)).toEqual({ asked: [`${other} rests`, other], ok: true });
      expect(await tried([other, "rests"], (o) => !o[other].crossed)).toEqual({ asked: [`${other} rests`, other, "rests"], ok: true });
    }
    expect(await tried(["rests"], () => false)).toEqual({ asked: ["rests", ""], ok: false });
    expect(await tried([], () => false)).toEqual({ asked: [""], ok: false });
  });

  test("ROB-05 the lowering with them is asked for once a loss shows, and kept only if as whole", () => {
    type Said = Partial<LowerResult> | "throws";
    const choose = (plain: Said, asking: Said, options = {}) => {
      const asked: boolean[] = [];
      const kept = chooseLowering(options, () => false, (s) => {
        asked.push(s.lostFields);
        const said = s.lostFields ? asking : plain;
        if (said === "throws") throw new Error("in the lowering");
        return { module: { functions: [], records: [], unions: [] }, diagnostics: [], runtimeFences: [], wholeProgram: { missing: new Set(), choices: new Set() }, name: s.lostFields ? "asking" : "plain", ...said } as unknown as LowerResult;
      });
      return { asked, kept: (kept as unknown as { name: string }).name };
    };
    const fence = { code: "SC1090", message: "m", loc: { file: "main.ts", start: 0, end: 1 } } as unknown as LowerResult["runtimeFences"][number];
    const twice = [false, true];
    expect(choose({}, {})).toEqual({ asked: [false], kept: "plain" });
    expect(choose({ lostFields: "shown" }, { lostFields: "carried" })).toEqual({ asked: twice, kept: "asking" });
    expect(choose({ lostFields: "shown" }, { lostFields: "carried" }, { lostFields: false })).toEqual({ asked: [false], kept: "plain" });
    expect(choose({ lostFields: "shown" }, {})).toEqual({ asked: twice, kept: "plain" });
    expect(faults()).toEqual([]);
    // (The program is built, and the fault is told.)
    expect(choose({ lostFields: "shown" }, "throws")).toEqual({ asked: twice, kept: "plain" });
    expect(faults()).toEqual([expect.stringMatching(/^tsinter: internal error in object rests[^]*Error: in the lowering/)]);
    warned.mockClear();
    expect(choose({ lostFields: "shown" }, { lostFields: "carried", module: null, diagnostics: [fence] })).toEqual({ asked: twice, kept: "plain" });
    expect(choose({ lostFields: "shown" }, { lostFields: "carried", runtimeFences: [fence], wholeProgram: { missing: new Set(["m"]), choices: new Set() } } as unknown as Said)).toEqual({ asked: twice, kept: "plain" });
  });

  /** A program whose rest asks. */
  const ASKS = "const mk = (): { n: number } => { const o = { n: 1, e: 2, a: [1] }; return o; };\nconst { n, ...r } = mk();\nconst seen = (): number => Object.keys(r).length;\n";
  const project = (id: string, src: string): { dir: string; entry: string } => {
    const dir = join(scratch, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.ts"), src);
    return { dir, entry: join(dir, "main.ts") };
  };
  /** `run` as if the rests did what `mode` says. */
  const inMode = async <T>(mode: typeof rests.mode, run: () => T | Promise<T>): Promise<T> => {
    Object.assign(rests, { mode, carried: 0 });
    try {
      return await run();
    } finally {
      rests.mode = "on";
    }
  };

  test("ROB-06 a coverage report is the same, and asks for no other lowering", async () => {
    const { entry } = project("rob-06", `${ASKS}console.log(seen());\nexport {};\n`);
    const [off, on] = [await inMode("off", () => analyze(entry).coverage), await inMode("on", () => analyze(entry).coverage)];
    expect(rests.carried).toBe(0);
    expect(on).toEqual(off);
    expect(on.diagnostics).toEqual([]);
  });

  test("ROB-07 a library's rest asks too", async () => {
    const { dir, entry } = project("rob-07", `${ASKS}export function run(): number { return seen(); }\n`);
    const ran = async (mode: typeof rests.mode): Promise<number> => {
      const res = await inMode(mode, () => compile(entry, { outPath: join(dir, `${mode}.wasm`), outDir: dir, library: {} }));
      if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
      const { instance } = await WebAssembly.instantiate(readFileSync(res.binaryPath), {});
      const { _initialize, run } = instance.exports as { _initialize: () => void; run: () => number };
      _initialize();
      return run();
    };
    expect([await ran("off"), await ran("on")]).toEqual([0, 2]);
  }, 120_000);

  test("ROB-08 a build whose helpers cannot be emitted leaves the files of one without them", async () => {
    const { dir, entry } = project("rob-08", `${ASKS}console.log(seen());\nexport {};\n`);
    const left = async (mode: typeof rests.mode): Promise<Record<string, string>> => {
      const out = join(dir, "out");
      rmSync(out, { recursive: true, force: true });
      const res = await inMode(mode, () => compile(entry, { outPath: join(out, "p.wasm"), outDir: out, backend: "wasm", emitIr: true }));
      expect(res.ok).toBe(true);
      return Object.fromEntries(readdirSync(out).sort().map((f) => [f, createHash("sha256").update(readFileSync(join(out, f))).digest("hex")]));
    };
    const [off, broken] = [await left("off"), await left("broken")];
    expect(rests.carried).toBe(1);
    expect(Object.keys(off)).toEqual(["main.ir.json", "p.wasm"]);
    expect(broken).toEqual(off);
  }, 120_000);
});
