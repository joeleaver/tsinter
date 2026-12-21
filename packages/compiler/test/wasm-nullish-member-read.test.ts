/* Reading a member of a union receiver that is null or undefined at run
 * time throws Node's TypeError, whatever the checker believes of it, and a
 * chain that short-circuited before the read answers undefined: the read
 * throws on its null and undefined arms (exprs/field-read.ts
 * lowerUnionKeyedRead), and a chain's tail lowers inside its guard
 * (exprs/optional-chain.ts), a guarded receiver of several record arms
 * bound as its whole union. `R` is read through a re-tag per arm, `S`
 * through the keyed join, `on` is one type on every arm, and `O` is no
 * union without its undefined. Both WasmGC lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `type R = { v: number[]; on: boolean } | { v: null; on: boolean };
type S = { v: number } | { v: string };
type O = { v: number };
const say = (n: string, f: () => unknown): void => { try { console.log(n, "got", f()); } catch (e) { console.log(n, e instanceof TypeError, (e as Error).message); } };
const r1: R = { v: [1], on: true }; const s1: S = { v: 1 }; const o1: O = { v: 7 };`;

const ROWS: Row[] = [
  {
    // A call cleared the value after its test: the checker still types it non-null.
    id: "stale-narrowing",
    src: `${PRE}
const o: { r: R | undefined; s: S | null } = { r: r1, s: s1 };
const drop = (): void => { o.r = undefined; o.s = null; };
const put = (): void => { o.r = r1; o.s = s1; };
say("field", () => { put(); if (!o.r) return "no"; drop(); return o.r.v; });
say("on", () => { put(); if (!o.r) return "no"; drop(); return o.r.on; });
say("null", () => { put(); if (!o.s) return "no"; drop(); return o.s.v; });
say("test", () => { put(); if (!o.r) return "no"; drop(); return (o.r.v as unknown) === null ? "null" : "not null"; });
say("kept", () => { put(); if (!o.r || !o.s) return "no"; return [o.r.v, o.s.v]; });
class H { cur: R | null = r1; drop(): void { this.cur = null; } a(): unknown { if (this.cur === null) return "no"; this.drop(); return this.cur.v; } }
say("this", () => new H().a());
let x: R | undefined = r1; const clear = (): void => { x = undefined; };
say("captured", () => { x = r1; if (x !== undefined) { clear(); return x.v; } return "no"; });
let cur: S | null = s1; const next = (): number => { cur = null; return 1; };
say("loop", () => { let out = ""; while (cur) { next(); out += String(cur.v); } return out; });
const any1 = (): S | null => s1;
say("arg", () => { cur = any1(); if (!cur) return 0; return next() + String(cur.v).length; });`,
  },
  {
    id: "undefined-behind-an-initializer-a-comma-an-assignment",
    src: `${PRE}
const yr = (x: R | undefined) => { const y: R | undefined = x!; return y.v; };
const ys = (x: S | undefined) => { const y: S | undefined = x!; return y.v; };
let n = 0; let z: R | undefined = r1; let w: S | undefined = s1;
const cr = (x: R | undefined) => (n++, x!).v; const cs = (x: S | undefined) => (n++, x!).v;
const ar = (x: R | undefined) => (z = x!).v; const as = (x: S | undefined) => (w = x!).v;
for (const x of [undefined, r1] as (R | undefined)[]) { say("init", () => yr(x)); say("comma", () => cr(x)); say("assign", () => ar(x)); }
for (const x of [undefined, s1] as (S | undefined)[]) { say("init", () => ys(x)); say("comma", () => cs(x)); say("assign", () => as(x)); }
console.log(n, z === r1, w === s1);`,
  },
  {
    id: "null-and-undefined-arms",
    src: `${PRE}
type T = R | null | undefined;
const a = (x: T) => x!.v, b = (x: T) => x!.on, c = (x: S | null) => x!.v;
for (const x of [null, undefined, r1] as T[]) { say("a", () => a(x)); say("b", () => b(x)); }
say("c", () => c(null)); say("c", () => c(s1));
const w = (x: S | undefined): string => { if (x === undefined) return "none"; return typeof x.v === "number" ? "n" + x.v : "s" + x.v; };
console.log(w(undefined), w(s1), w({ v: "t" }));
let cur: S | null = s1; const drop = (): number => { cur = null; return 1; };
say("arg", () => { if (!cur) return 0; return drop() + String(cur.v).length; });`,
  },
  {
    // Node's message names the key, which evaluates first.
    id: "run-time-key",
    src: `${PRE}
const idx = (x: Record<string, number> | { [k: string]: string } | undefined | null, k: string) => x![k];
let n = 0; const kk = (): string => { n++; return "a"; };
for (const x of [undefined, null, { a: 1 } as Record<string, number>, { a: "s" } as Record<string, string>]) { say("k", () => idx(x, "a")); say("miss", () => idx(x, "zz")); say("eff", () => x![kk()]); console.log(n); }
const opt = (o: { e?: Record<string, number> | Record<string, string> } | undefined, k: string) => o?.e![k];
say("o", () => opt(undefined, "a")); say("o", () => opt({}, "a")); say("o", () => opt({ e: { a: 1 } }, "a")); say("o", () => opt({ e: { a: 1 } }, "b"));
const lit = (o: { e?: Record<string, number> | Record<string, string> } | undefined) => o?.e!["a"];
say("l", () => lit(undefined)); say("l", () => lit({})); say("l", () => lit({ e: { a: "q" } }));`,
  },
  {
    // `a` undefined short-circuits every chain. With `a` there, a link whose
    // value is undefined (a property, a call, an optional call, a Map miss)
    // throws, except where the optional call itself short-circuits.
    id: "every-link-kind",
    src: `${PRE}
type A = { r?: R; s?: S; o?: O; mr: () => R | undefined; ms: () => S | undefined; mo: () => O | undefined; fr?: () => R | undefined; fs?: () => S | undefined; fo?: () => O | undefined; q: Map<string, R>; qs: Map<string, S>; qo: Map<string, O> };
const full: A = { r: r1, s: s1, o: o1, mr: () => r1, ms: () => s1, mo: () => o1, fr: () => r1, fs: () => s1, fo: () => o1, q: new Map<string, R>([["z", r1]]), qs: new Map<string, S>([["z", s1]]), qo: new Map<string, O>([["z", o1]]) };
const none: A = { mr: () => undefined, ms: () => undefined, mo: () => undefined, fr: () => undefined, fs: () => undefined, fo: () => undefined, q: new Map<string, R>(), qs: new Map<string, S>(), qo: new Map<string, O>() };
const gone: A = { mr: () => undefined, ms: () => undefined, mo: () => undefined, q: new Map<string, R>(), qs: new Map<string, S>(), qo: new Map<string, O>() };
for (const a of [undefined, gone, none, full] as (A | undefined)[]) {
  say("prop r", () => a?.r!.v); say("prop on", () => a?.r!.on); say("prop s", () => a?.s!.v); say("prop o", () => a?.o!.v);
  say("elem r", () => a?.r!["v"]); say("elem s", () => a?.s!["v"]); say("elem o", () => a?.o!["v"]);
  say("meth r", () => a?.mr()!.v); say("meth on", () => a?.mr()!.on); say("meth s", () => a?.ms()!.v); say("meth o", () => a?.mo()!.v);
  say("opt r", () => a?.fr?.()!.v); say("opt on", () => a?.fr?.()!.on); say("opt s", () => a?.fs?.()!.v); say("opt o", () => a?.fo?.()!.v);
  say("map r", () => a?.q.get("z")!.v); say("map on", () => a?.q.get("z")!.on); say("map s", () => a?.qs.get("z")!.v); say("map o", () => a?.qo.get("z")!.v);
  say("deep", () => a?.r!.v!.length); say("paren", () => (a?.r)!.v); say("paren2", () => (a?.fr?.())!.v);
}`,
  },
  {
    // GH #652, part 1.
    id: "optional-call-links",
    src: `${PRE}
let n = 0;
const run = (f: (() => O) | undefined): void => { say("a", () => f?.().v); say("b", () => f?.()!.v); say("c", () => f?.().v.toFixed(2)); say("d", () => f?.()["v"]); };
run(undefined); run(() => ({ v: 1 }));
type G = { self: () => G; add: (n: number) => G; v: S; list: R[] };
const g: G = { self: () => g, add: (k) => { n += k; return g; }, v: s1, list: [r1] };
const ch = (x?: () => G): void => { say("s1", () => x?.().self().v.v); say("s2", () => x?.().add(++n).add(++n).v.v); say("s3", () => x?.().list[0]!.v); say("s4", () => x?.().list[4]!.v); say("s5", () => x?.().list.map((r) => r.on).length); say("s6", () => x?.().self?.().v.v); console.log(n); };
ch(); ch(() => g);
class K { f?: () => S | undefined; g?: (k: string) => Map<string, S> | undefined; m() { return this.f?.()!.v; } w() { return this.g?.("a")!.get("z")!.v; } }
const k = new K(); say("k", () => k.m()); say("w", () => k.w()); k.f = () => undefined; k.g = (_k: string): Map<string, S> | undefined => new Map<string, S>(); say("k", () => k.m()); say("w", () => k.w()); k.f = () => s1; k.g = (_k: string): Map<string, S> | undefined => new Map<string, S>([["z", s1]]); say("k", () => k.m()); say("w", () => k.w());
const cb = (f?: () => (() => S) | undefined): void => { say("cc", () => f?.()!().v); }; cb(); cb(() => () => s1);
const vd = (f?: () => O[]): void => { f?.().forEach((x) => console.log("each", x.v)); }; vd(); vd(() => [o1, o1]);
const asg = (f?: () => string): string => f?.().toUpperCase() ?? "none"; console.log(asg(), asg(() => "x"));`,
  },
  {
    // `q?.get(k)!` was an internal error (SC9001): the link was typed past its `!`.
    id: "optional-receiver-method-links",
    src: `${PRE}
const m = (q?: Map<string, O>) => q?.get("z")!.v; const l = (q?: Map<string, string>) => q?.get("z")!.length;
const a = (q?: O[]) => q?.find((x) => x.v > 5)!.v; const p = (q?: R[]) => q?.pop()!.v; const i = (q?: S[]) => q?.[3]!.v;
say("m", () => m()); say("m", () => m(new Map<string, O>())); say("m", () => m(new Map<string, O>([["z", o1]])));
say("l", () => l()); say("l", () => l(new Map<string, string>())); say("l", () => l(new Map<string, string>([["z", "abc"]])));
say("a", () => a()); say("a", () => a([])); say("a", () => a([o1]));
say("p", () => p()); say("p", () => p([])); say("p", () => p([r1]));
say("i", () => i()); say("i", () => i([])); say("i", () => i([s1, s1, s1, s1]));
const md = new Map<string, R>(); say("md", () => md?.get("z")!.v);`,
  },
  {
    id: "array-links",
    src: `${PRE}
type L = { xs?: number[] | string[]; ys?: string[] };
const l = (a?: L) => a?.xs!.length, y = (a?: L) => a?.ys![0], yl = (a?: L) => a?.ys!.length;
for (const a of [undefined, {}, { xs: [4, 5], ys: ["p"] }, { xs: ["m"], ys: [] }] as (L | undefined)[]) { say("l", () => l(a)); say("y", () => y(a)); say("yl", () => yl(a)); }
const ek = (a?: { k?: () => S }) => a?.["k"]?.().v; say("ek", () => ek()); say("ek", () => ek({})); say("ek", () => ek({ k: () => s1 }));
const em = (a?: { k: () => S }) => a?.["k"]().v; say("em", () => em()); say("em", () => em({ k: () => s1 }));`,
  },
  {
    // Under `?.` these two reads were refused before.
    id: "array-union-and-record-union-element-links",
    src: `${PRE}
type E = { xs?: string[] | number[]; rec?: Record<string, number> | { [k: string]: string } };
const e = (a?: E) => a?.xs![0]; const k = (a: E | undefined, s: string) => a?.rec![s];
const ln = (a?: E) => a?.xs!["length"];
const pe = (a?: E) => (a?.xs!)[0];
say("e", () => e()); say("e", () => e({})); say("e", () => e({ xs: [5] })); say("e", () => e({ xs: ["p"] }));
say("k", () => k(undefined, "q")); say("k", () => k({}, "q")); say("k", () => k({ rec: { q: 1 } }, "q"));
say("ln", () => ln()); say("ln", () => ln({})); say("ln", () => ln({ xs: [5] }));
say("pe", () => pe()); say("pe", () => pe({})); say("pe", () => pe({ xs: [5] }));`,
  },
  {
    id: "bare-optional-call-links",
    src: `${PRE}
const gr = (g?: () => R | undefined) => g?.()!.v; const go = (g?: () => R | undefined) => g?.()!.on; const gs = (g?: () => S | undefined) => g?.()!.v;
const gn = (g?: () => S | null) => g?.()!.v;
say("gr", () => gr()); say("gr", () => gr(() => undefined)); say("gr", () => gr(() => r1));
say("go", () => go()); say("go", () => go(() => undefined)); say("go", () => go(() => r1));
say("gs", () => gs()); say("gs", () => gs(() => undefined)); say("gs", () => gs(() => s1));
say("gn", () => gn()); say("gn", () => gn(() => null)); say("gn", () => gn(() => s1));`,
  },
  {
    // A guarded receiver with several non-unit arms was refused (SC1090,
    // "the guarded receiver is a sub-union"): it binds as the whole union.
    id: "record-union-receivers",
    src: `${PRE}
type A = { tag: "a"; v: number; k: string[]; f?: () => A | B; n?: { w: number } };
type B = { tag: "b"; v: string; k: string[]; f?: () => A | B; n?: { w: number } };
const ua: A = { tag: "a", v: 1, k: ["x"], n: { w: 2 } };
const ub: B = { tag: "b", v: "s", k: [], f: () => ua };
let calls = 0; const side = (): number => { calls++; return 0; };
for (const u of [undefined, null, ua, ub] as (A | B | null | undefined)[]) {
  say("x", () => u?.v); say("tag", () => u?.tag.toUpperCase()); say("k", () => u?.k[side()]); say("k!", () => u?.k[0]!.length);
  say("ek", () => u?.["k"][0]); say("len", () => u?.k.length); say("join", () => u?.k.join("|"));
  say("call", () => u?.f?.().tag); say("call!", () => u?.f?.()!.v); say("nest", () => u?.f?.()?.n?.w); say("nest!", () => u?.f?.()!.n!.w);
  say("n", () => u?.n?.w); say("n!", () => u?.n!.w); say("paren", () => (u?.f)?.()?.tag);
  u?.k.push("z");
  say("or", () => String(u?.v ?? "none")); console.log("calls", calls);
}
const g1 = (g?: () => A | B) => g?.()?.tag; const g2 = (x?: { m?: A | B }) => x?.m?.tag; const g3 = (x?: { [k: string]: A | B }, s = "q") => x?.[s]?.v;
say("g1", () => g1()); say("g1", () => g1(() => ub)); say("g2", () => g2()); say("g2", () => g2({})); say("g2", () => g2({ m: ua }));
say("g3", () => g3()); say("g3", () => g3({})); say("g3", () => g3({ q: ub }));`,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a member read of null or undefined, and chains (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
