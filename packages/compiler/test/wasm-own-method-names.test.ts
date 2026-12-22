/* GH #859: a method call on an untyped or 'any' value whose method is named
 * like a built-in one. The value decides, as in Node: an object's own or
 * inherited member is called with `this` bound and the arguments given,
 * and the built-in method applies only to a real string or array
 * (calls/own-or-builtin.ts). `o.trim()` threw "o.trim is not a function",
 * and `v["split"](",")` called the member without its arguments. Both
 * WasmGC lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const STRING_NAMES = [
  "trim", "trimStart", "split", "replace", "replaceAll", "match", "matchAll", "search", "startsWith", "endsWith", "padStart", "repeat",
  "charAt", "charCodeAt", "codePointAt", "toUpperCase", "toLowerCase", "substring", "normalize", "localeCompare", "at",
];
const OTHER_NAMES = ["map", "filter", "flatMap", "push", "join", "get", "has", "set", "then", "call", "bind", "toFixed", "toString", "valueOf", "getTime", "exec", "test"];

/** Every call form over an object that owns a method `m`, then one whose
 * `m` is a number. */
function grid(names: readonly string[], lang: "js" | "ts"): string {
  const any = lang === "ts" ? ": any" : "";
  const body = lang === "ts" ? '(a: any, b: any) { return "T:" + String(a) + "|" + String(b); }' : '(...a) { return (this ? this.tag : "nothis") + ":" + a.join("|"); }';
  const forms = (m: string): string[] => [
    `o.${m}("a", 1)`, `o["${m}"]("a", 1)`, `o[id("${m}")]("a", 1)`, `o?.${m}("a", 1)`, `o.${m}(...["a", 1])`, `o["${m}"](...["a", 1])`,
    `o[id("${m}")](...["a", 1])`, `later(o.${m})`,
  ];
  return `"use strict";
function id(x${any})${any} { return x; }
function later(f${any}) { return f("a", 1); }
function show(n${any}, f${any}) { try { console.log(n, String(f())); } catch (e${any}) { console.log(n, e.name, e.message); } }
${names.map((m) => `{ const o${any} = id({ tag: "T", ${m}${body} }); const bad${any} = id({ ${m}: 5 });
${forms(m).map((f) => `show(${JSON.stringify(f)}, () => ${f});`).join("\n")}
show("${m} bad", () => bad.${m}("a")); }`).join("\n")}`;
}

const ROWS: Row[] = [
  { id: "js-string-names", entry: "main.js", src: grid(STRING_NAMES, "js") },
  { id: "any-string-names", src: grid(STRING_NAMES, "ts") },
  { id: "js-other-names", entry: "main.js", src: grid(OTHER_NAMES, "js") },
  {
    // Classes (own and inherited methods), Object.create, JSON.parse and
    // receivers of other kinds: `this`, argument order, Node's TypeErrors.
    id: "js-receivers",
    entry: "main.js",
    src: `"use strict";
function show(n, f) { try { console.log(n, f()); } catch (e) { console.log(n, e.name, e.message); } }
let hits = 0;
class Base { constructor() { this.t = "base"; } trim(a, b, c) { return (this ? this.t : "nothis") + a + b + c; } split(s, l) { return [this.t, s, l]; } replace(a, f) { return typeof f === "function" ? f(this.t) : a; } }
class Kid extends Base { constructor() { super(); this.t = "kid"; } startsWith(x) { return this.t + x; } match(x) { hits++; return this.t + x; } }
const nul = Object.create(null); nul.t = "nul"; nul.trim = function (x) { return String(this ? this.t : "nothis") + x; };
const inh = Object.create({ padStart(n) { return String(this.t) + n; }, codePointAt() { return this.t; } }); inh.t = "inh";
const js = JSON.parse('{"trim":5,"split":"s","replace":null,"codePointAt":{"a":1}}');
function run(o, k) {
  show("trim", () => o.trim()); show("trim1", () => o.trim(1)); show("elem", () => o["trim"](1, 2)); show("key", () => o[k](1)); show("opt", () => o?.trim(3));
  show("split", () => String(o.split(",", 2))); show("splitre", () => String(o.split(/a/g))); show("rep", () => o.replace("a", (x) => x + "!"));
  show("sw", () => o.startsWith("q")); show("match", () => o.match("m")); show("ps", () => o.padStart({ a: 1 })); show("cpa", () => o.codePointAt(0));
  show("sp", () => o.trim(...[1, 2, 3])); show("spk", () => o[k](...[1, 2])); show("spe", () => o["trim"](7, ...[1, 2])); show("ospk", () => o?.[k](...[1, 2]));
  show("read", () => typeof o.trim); show("call", () => { if (o instanceof Base) return "-"; const f = o.trim; return f(9); });
  show("order", () => { let l = 0; try { return o.search(l++, l++); } finally { console.log("args", l); } });
}
run(new Base(), "trim"); run(new Kid(), "trim"); run(nul, "trim"); run(inh, "padStart"); run(js, "trim"); run(5, "trim"); run([1], "trim"); run(null, "trim");
console.log(hits);
show("strfn", () => " x,y ".trim().split(",").length);`,
  },
  {
    // The same over 'any', with results entering typed slots.
    id: "any-receivers",
    src: `function show(n: string, f: () => any): void { try { console.log(n, f()); } catch (e: any) { console.log(n, e.name, e.message); } }
class Base { t = "base"; trim(a?: string): string { return this.t + (a ?? ""); } split(s: string): string[] { return [this.t, s]; } codePointAt(i: number): number { return i + 1; } }
class Kid extends Base { constructor() { super(); this.t = "kid"; } startsWith(x: string): boolean { return x === this.t; } }
function run(o: any, k: string): void {
  show("trim", () => o.trim()); show("elem", () => o["trim"]("z")); show("key", () => o[k]("z")); show("opt", () => o?.trim("q"));
  show("split", () => o.split(",").length); show("splite", () => o["split"](";")[1]); show("sw", () => o.startsWith("kid")); show("cpa", () => o.codePointAt(4) + 1);
  show("sp", () => o.trim(...["s"])); show("spe", () => o["trim"](...["s"])); show("spk", () => o[k](...["s"])); show("ospk", () => o?.[k](...["s"]));
  show("typed", () => { const xs: any = o.split(","); return xs.join("|"); }); show("typeds", () => { const s: string = o.trim("m"); return s.length; });
  show("typedn", () => { const n: number = o.codePointAt(1); return n * 2; }); show("typedb", () => { const b: boolean = o.startsWith("kid"); return !b; });
  show("cond", () => o.startsWith("kid") ? "y" : "n"); show("tpl", () => \`\${o.trim("w")}\`); show("chain", () => o.trim("AB").toLowerCase().split("b").length);
}
run(new Base(), "trim"); run(new Kid(), "trim");  run(JSON.parse('{"trim":1,"split":"x"}'), "trim"); run(7, "trim"); run(undefined, "trim");
run({ trim: (x: any) => "arrow" + x, split: (x: any) => ["l", x, "r"], startsWith: (x: any) => true, codePointAt: (x: any) => 3 }, "trim");

const ff: any = { filter(f: any): any { return ["own", String(f("a"))]; }, flatMap(f: any): any { return ["fm", f("a")]; } };
show("filter", () => { const xs: string[] = ff.filter((x: any) => x === "a"); return xs.join(); });
show("flatMap", () => ff.flatMap((x: unknown) => [String(x) + "1"])); show("flatMap5", () => ff.flatMap);
const ar: any = JSON.parse('["a","b"]'); show("arr", () => { const xs: string[] = ar.filter((x: any) => x !== "a"); xs.push("z"); return xs.join(); });
show("arrfm", () => ar.flatMap((x: unknown) => [String(x), x + "2"]).join()); show("nofm", () => (5 as any).flatMap((x: unknown) => [String(x)]));`,
  },
  {
    // One call site, an own member and a real string: the typed slot.
    id: "any-typed-slot",
    src: `const o: any = { split(x: any): any { return ["S", x]; } }, s: any = JSON.parse('"a,b"');
for (const v of [o, s]) { const xs: string[] = v.split(","); console.log(xs.join("|"), xs.length); }`,
  },
  {
    // An untyped callback given to an own flatMap and filter; a radix.
    id: "any-callbacks",
    src: `const o: any = { flatMap(f: any) { return "FM" + typeof f; }, filter(f: any) { return ["x", "y"]; } };
try { console.log(o.flatMap((x: any) => [x])); } catch (e: any) { console.log(e.message); }
try { const r: string[] = o.filter((x: any) => true); console.log(r); } catch (e: any) { console.log(e.message); }
const p: any = { filter: 5, flatMap: 5 };
try { console.log(p.flatMap((x: any) => [x])); } catch (e: any) { console.log(e.message); }
try { const r: string[] = p.filter((x: any) => true); console.log(r); } catch (e: any) { console.log(e.message); }
for (const v of [{ toString(r: any) { return "own" + r; } }, 255, true] as any[]) console.log(v.toString(16));`,
  },
  {
    // An optional step over an unknown-rooted value (JSON.parse's result).
    id: "unknown-optional-step",
    src: `const u: unknown = JSON.parse('{"s":"a1,b","n":5,"o":{"trim":7}}');
const j = u as { s?: unknown; n?: unknown; o?: unknown; z?: unknown };
const own: { v: unknown } = { v: { trim: (x: string) => "own" + x, match: (x: string) => ["m", x] } };
const say = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).message); } };
const m = JSON.parse('{"s":"a1,b","n":5,"o":{"trim":7}}');
say(() => m.s?.match(/x/)); say(() => m.s?.split(",").length); say(() => m.z?.trim()); say(() => m.n?.trim()); say(() => m.o?.trim());
say(() => (own.v as any)?.trim("q")); say(() => (own.v as any)?.match("q")); say(() => (j.s as any)?.trim().split("1")[0]);`,
  },
  {
    // Real strings keep the string methods, in and out of typed slots.
    id: "any-strings",
    src: `const J: any = JSON.parse('{"s":" a,b,c ","n":5,"name":"foo-1.2.3","arr":[1,2]}');
function show(n: string, f: () => any): void { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, e.name, e.message); } }
const parts: string[] = J.s.trim().split(",");
console.log(parts.length, parts);
function joinAll(xs: string[]): string { return xs.join("+"); }
console.log(joinAll(J.s.split(",")));
const up: string = J.s.trim().toUpperCase();
console.log(up, up.length, J.s.trim().length);
const m = J.name.match(/(\\w+)-(\\d+)\\.(\\d+)/);
if (m) console.log(m[1], m.index, m.length, m[2] + "x");
for (const x of J.s.split(",")) console.log("it", x);
for (const mm of J.name.matchAll(/\\d/g)) console.log("ma", mm[0]);
console.log([...J.name.matchAll(/\\d/g)].length);
console.log(J.name.search(/\\d/) + 1, J.name.charCodeAt(1) * 2, J.name.codePointAt(0) > 5);
console.log(J.name.replace(/o/g, "0"), J.name.replace("foo", "bar"), J.name.replaceAll("o", "u"));
if (J.name.startsWith("foo") && !J.name.endsWith("x")) console.log("ok");
const flag: boolean = J.name.startsWith("f"); console.log(flag);
const nn: number = J.name.search(/z/); console.log(nn);
console.log(\`\${J.name.padStart(12, ".")}|\${J.name.padEnd(12)}|\${J.name.substring(1, 3)}|\${J.name.charAt(2)}|\${J.name.repeat(2)}\`);
show("n.trim", () => J.n.trim()); show("undef", () => J.zz.trim()); show("arr", () => J.arr.trim());
console.log(J.s.split(",").map((x: string) => x.trim()).filter((x: string) => x.length > 0).join("/"));
const [p0, p1] = J.s.trim().split(","); console.log(p0, p1);
const seen = new Set<string>(J.s.trim().split(",")); console.log(seen.size);
const mp = J.s.trim().split(",").map((s: any) => s.toUpperCase()); console.log(mp);
const obj = { t: J.s.trim() as string, l: J.s.split(",").length as number }; console.log(obj);
let acc = ""; acc += J.s.trim(); console.log(acc);
console.log(J.name.split("-")[1].split(".").map(Number));
console.log(J.name.split("-")[1] === "1.2.3", typeof J.name.trim(), J.name.trim() === "foo-1.2.3");
const rx = /(?<a>o+)/.exec(J.name); console.log(rx?.index);
const g = J.name.match(/(?<a>o+)/); console.log(g.groups?.a, g.input);`,
  },
  {
    // An element call evaluates and passes its arguments on every kind.
    id: "any-element-arguments",
    src: `const s: any = JSON.parse('"a,undefined"'), o: any = { split(x: string) { return x; }, toUpperCase(x: string) { return "U" + x; } };
let n = 0; const g = () => { n++; return "z"; };
console.log(o["split"](g()), o["toUpperCase"](g()), s["toUpperCase"](g()), n);
console.log(s["split"](), s["split"](undefined), s["split"](","));`,
  },
  {
    // A string form the typed lowering refuses stops where a string meets
    // it, and not for an own method called the same way.
    id: "js-string-form-fence",
    entry: "main.js",
    src: `function f(o) { return o.trim(1); }
console.log(f({ trim: (x) => "own" + x }));
console.log(f(" a "));`,
    fence: { text: /\.trim with 1 argument on strings/, stdout: "own1\n" },
  },
];

type Lang = "js" | "ts";
/** One program as a JavaScript source and as a TypeScript one: `§` marks
 * where TypeScript annotates `: any`, `‡` where
 * `: Record<string, number>`, `¶` where `: string[]`. */
const both = (id: string, src: string, fence?: Row["fence"]): Row[] => (["js", "ts"] as const).map((lang: Lang) => ({
  id: `${lang === "js" ? "js" : "any"}-${id}`,
  ...(lang === "js" ? { entry: "main.js" } : {}),
  src: `${lang === "js" ? '"use strict";\n' : ""}${src.replaceAll("§", lang === "ts" ? ": any" : "")
    .replaceAll("‡", lang === "ts" ? ": Record<string, number>" : "").replaceAll("¶", lang === "ts" ? ": string[]" : "")}`,
  ...(fence !== undefined ? { fence } : {}),
}));

/** Each construct whose lowering wants a static type, over the result of a
 * string method on an untyped value: a real string's answers. */
const CONSUMERS = `const S§ = JSON.parse('" ob "'), C§ = JSON.parse('"a,b"'), W§ = JSON.parse('"abc"');
const rec‡ = { ob: 7, a: 1, b: 2 }, nums = [1, 2, 3], strs = ["x"];
function sum(...a¶) { return a.join("+"); }
function cap(s§) { return s.charAt(0).toUpperCase() + s.substring(1); }
function twice(s§) { return s.toUpperCase() + s.toLowerCase(); }
console.log(cap(W), cap("x"), twice(W), W.charAt(0) + W.charAt(1), W.charAt(0) < W.charAt(1));
console.log(S.trim() + 1, 1 + S.trim(), S.search(/b/) + 1, S.search(/b/) * 2, S.search(/b/) - 1);
console.log(W.charCodeAt(0) & 15, W.charCodeAt(0) | 0, W.charCodeAt(0) ^ 1, W.charCodeAt(0) >>> 1, W.charCodeAt(0) << 2);
console.log(rec[S.trim()], nums[S.search(/o/)], strs.indexOf(S.trim()), nums.slice(S.search(/b/)));
strs.push(...C.split(",")); strs.push(S.trim()); console.log(strs, sum(...C.split(",")), sum("q", ...C.split(",")));
console.log({ [S.trim()]: 1 }, "a-b".split(W.charAt(0)), "xobx".split(S.trim()), decodeURIComponent(S.trim()), S.split(W.charAt(5)));
console.log(C.split(",").map((x§) => x.length).reduce((a§, b§) => a + b, 0), C.split(",").at(-1));
console.log(S.trim() == "ob", S.trim().isWellFormed(), S.trim().toWellFormed(), S.trimLeft().length);
rec[S.trim()] = 8; rec[S.trim()] += 4; rec[S.trim()]++; nums[S.search(/o/)] += 5; console.log(rec, nums);
switch (S.trim()) { case "ob": console.log("case ob"); break; default: console.log("default"); }
for (const x of C.split(",")) { rec[x]++; console.log(rec[x], x + x); }
for (const c of S.trim()) console.log(c, c.charCodeAt(0) & 7);
if (S.startsWith(" ") && !S.endsWith("q")) console.log(S.search(/b/) ? "yes" : "no");
(async () => { const w = await S.trim(); console.log(w, S?.trim() + "z"); })();`;

/** The same through JavaScript variables, which take their initializer's
 * type: what a later statement needs reaches back to the call. */
const THROUGH_VARIABLES = `const rec = { ob: 7, a: 1, b: 2 }, nums = [1, 2, 3];
function key(v) { const k = v.trim(); return rec[k]; }
function index(v) { const n = v.search(/o/); const m = n + 1; return [nums[n], nums[m]]; }
function bits(v) { const n = v.charCodeAt(1); return n & 15; }
function concat(v) { const a = v.charAt(0), b = v.charAt(1); return [a + b, a < b, "x-y".split(a).length]; }
function grow(v) { let s = v.trim(); s += v.trim(); return s; }
function inner(v) { const k = v.trim(); const f = () => rec[k]; { const j = k; return [f(), rec[j]]; } }
function hash(v) { let h = 0; for (let i = 0; i < v.length; i++) { h = (h << 5) - h + v.charCodeAt(i); h |= 0; } return h; }
function each(v) { const p = v.split(","); const out = []; for (let i = 0; i < p.length; i++) { const q = p[i]; out.push(rec[q], q + q); } return out; }
function late(v) { const k = v.trim(); console.log("once", k); return nums[rec[k] - 6]; }
const S = JSON.parse('" ob "');
console.log(key(S), index(S), bits(S), concat("ab"), grow(S), inner(S), hash(S), each("a,b"), late(S));
const own = { trim: () => 5, charAt: (i) => i * 2 };
console.log(grow(own), own.trim() + 1);`;

/** A result held in a variable that a later construct needs typed, beside
 * declarations the function hoists: a function, a `var`, a closure
 * over a later `const`; and inside a loop, a `try`, a method, a generator. */
const HELD_AND_HOISTED = `const nums§ = [1, 2, 3], rec§ = { ob: 7, a: 1, b: 2 }, S§ = JSON.parse('" ob "');
function pick(v§) { const n = v.search(/o/); const r = nums[n]; return add(r, n); function add(a§, b§) { return a + b; } }
function late(v§) { x = 5; const n = v.search(/o/); const r = nums[n]; var x§; return [x, r, n]; }
function before(v§) { const k = v.trim(); const r = help(); function help() { return rec[k]; } return [r, help()]; }
function looped(v§) { const out§ = []; for (const p of v.split(" ")) { const n = p.length; out.push(tag(nums[n])); } var t§ = "t"; function tag(q§) { return "t" + q; } return [out, t]; }
function forward(v§) { const get = () => later + 1; const n = v.search(/o/); const later = 10; return get() + nums[n]; }
function tried(v§) { try { const n = v.search(/o/); if (nums[n] === 2) throw new Error(say(n)); } catch (e§) { return e.message; } finally { done(); } function say(q§) { return "n" + q; } function done() { console.log("done"); } }
function nested(v§) { const k = v.trim(); const f = (i§) => { const j = i; return two(rec[k], j); function two(a§, b§) { return a * b; } }; return [f(1), f(2)]; }
function* gen(v§) { const n = v.search(/o/); yield nums[n]; yield more(); function more() { return n; } }
function drawn(v§) { const out§ = []; for (const x of gen(v)) out.push(x); return out; }
class Holder { constructor(v§) { const k = v.trim(); this.r = rec[k]; this.f = own(); function own() { return k + "!"; } } r§; f§; read(v§) { const n = v.search(/o/); return up(nums[n]); function up(q§) { return q + 1; } } }
function counted(v§) { let c = 0; const next = () => ++c; next(); const n = v.search(/o/); next(); const r = nums[n]; return [r, c, next()]; }
console.log(pick(S), late(S), before(S), looped(S), forward(S), tried(S), nested(S), drawn(S), counted(S));
const h§ = new Holder(S); console.log(h.r, h.f, h.read(S));
const o§ = { search: () => 2 }; console.log(pick(o), late(o), forward(o));`;

/** The answer of an awaited call where a construct reads it at once, for a
 * string and for an object's own method. */
const AWAITED = `const id = (x§) => x;
const S§ = JSON.parse('" ob "'), rec§ = { ob: 7 }, nums§ = [1, 2, 3], o§ = id({ trim: () => 5, split: () => ["own", 1, 2], search: async () => "found" });
async function run(v§) {
  if (await v.trim() === "ob") console.log("yes"); else console.log("no");
  console.log((await v.trim()).length, (await v.split("o"))[0], (await v.split("o")).length, typeof await v.trim());
  console.log((await v.trim()).toString(), (await v.split("o")).map((x§) => x + "."));
  console.log(await v.trim() !== "ob", "ob" === await v.trim(), await v.trim() === await v.trim(), !(await v.trim()), [await v.trim(), 1]);
  try { if (await v.search(/b/) === 2) console.log("two"); } catch (e§) { console.log("caught"); } finally { console.log(await v.trim() === "ob"); }
  for (let i = 0; i < 2; i++) { const t = await v.trim(); console.log(i, t, (await v.trim()) === t); }
  const f = async () => (await v.trim()) === "ob"; console.log(await f());
  return await v.search(/b/);
}
async function typed(v§) { const k = await v.trim(); const n = await v.search(/o/); return [rec[k], nums[n], after(n)]; function after(q§) { return q + 1; } }
class Reader { async read(v§) { if (await v.trim() === "ob") return (await v.trim()).length; return "other"; } }
(async () => { console.log(await run(S)); console.log(await run(o)); console.log(await typed(S)); console.log(await new Reader().read(S), await new Reader().read(o)); })();`;

/** What an awaited dynamic value meets runs in Node's order: a receiver
 * before its key, a member read before the arguments. */
const AWAIT_ORDER = `const S = JSON.parse('" ob "'), o = { trim: () => 5, split: (x) => ["q", x], a: { s: " z " }, nil: null };
const p = async (v) => { await null; console.log("p", v); return v; };
const cases = {
  key: async () => o.split(",")[await p("0")],
  eq: async () => (await p(S)).trim() === (await p("ob")), eqm: async () => S.trim() === await p("ob"),
  nullkey: async () => (await p(null))[await p("k")], inn: async () => "length" in (await o.split(",")), des: async () => { const [a, b] = await S.split("o"); return [a, b]; },
  arr: async () => [S.trim(), await p(1), await p(2)], getter: async () => { const g = {}; Object.defineProperty(g, "trim", { get() { console.log("get"); return () => 1; } }); return g.trim(await p("arg")); },
  inv: async () => (await S.split("o")).join("+"), inva: async () => o.split(await p("late")).length, neq: async () => (await p(NaN)) !== (await p(NaN)), tr: async () => { if (await o.trim()) return "T"; return "F"; },
  recmut: async () => { const h = { v: S.trim() }; return h.v === (await (h.v = "changed", p("ob"))); }, tmpl: async () => \`\${await S.trim()}|\${await o.trim()}\`,
};
(async () => { for (const k of Object.keys(cases)) { try { console.log(k, await cases[k]()); } catch (e) { console.log(k, e.name, e.message); } } })();`;

/** GH #859: a lowering that typed a held result by taking statements back
 * lost what they hoisted, and an awaited dynamic result had no reader. */
const REVIEWED: Row[] = [
  {
    id: "js-hoisted-function-after-typed-result",
    entry: "main.js",
    src: `const nums = [1, 2, 3];
function pick(v) { const n = v.search(/o/); const r = nums[n]; return add(r, n);
  function add(a, b) { return a + b; } }
console.log(pick(JSON.parse('" ob "')));`,
  },
  {
    id: "js-hoisted-var-after-typed-result",
    entry: "main.js",
    src: `const nums = [1, 2, 3];
function pick(v) { const n = v.search(/o/); x = 5; const r = nums[n]; const y = x + r; var x; return y; }
console.log(pick(JSON.parse('" ob "')));`,
  },
  {
    id: "js-awaited-result-compared",
    entry: "main.js",
    src: `const S = JSON.parse('" ob "');
async function main() { if (await S.trim() === "ob") console.log("yes"); }
main();`,
  },
];

/** An object's own method answers what it likes: nothing takes its result
 * for the built-in method's type. */
const OWN_RESULTS = `const id = (x§) => x;
const kept§ = id([1, 2]), o§ = id({}), F§ = id([]); let i = 0;
F.push(0); F.push(""); F.push(null); F.push(undefined); F.push(NaN); F.push(false); F.push([]); F.push({}); F.push("x"); F.push(1);
o.trim = function () { return 5; }; o.split = function (s§) { return kept; }; o.search = function (r§) { return { x: 1 }; };
o.startsWith = function (s§) { return F[i++]; }; o.charAt = function (n§) { return n * 2; };
console.log(o.trim(), typeof o.trim(), o.trim() + 1, o.trim() + o.trim(), o.trim() < 6, o.trim() * 2, o.charAt(1) + o.charAt(2));
let n = o.trim(); n += o.trim(); console.log(n, o.trim() === 5, \`\${o.trim()}\`, o.search(/x/).x, o.trim() || 1, !o.trim());
console.log(o.split(",") === kept, o.split(",").map((x§) => x), o.split(",").length);
const p = o.split(","); p.push(9); console.log(kept);
for (const x of o.split(",")) console.log(x);
for (const f of F) console.log(o.startsWith("a") ? "T" : "F");
i = 0; for (const f of F) if (!o.startsWith("a")) console.log("not", i);`;

/** Node reads the member first: a getter runs, and a nullish receiver
 * throws, before the arguments; what they do to the member is too late. */
const LOOKUP_FIRST = `const log = (n§, v§) => { console.log("arg", n); return v; };
const show = (n§, f§) => { try { console.log(n, f()); } catch (e§) { console.log(n, e.name, e.message); } };
const mk = (f§) => { const o§ = {}; for (const k of ["trim", "split", "filter"]) Object.defineProperty(o, k, { get() { console.log("getter", k); return f; } }); return o; };
const trim = (o§) => o.trim(log("a", 1), log("b", 2));
const split = (o§) => o.split((console.log("arg sep"), ","));
const maybe = (o§) => o?.split((console.log("arg sep"), ","));
const filter = (o§, not§) => o.filter(log("cb", (e§) => e !== not));
show("trim", () => trim(mk((x§, y§) => x + y)));
show("split", () => split(mk((x§) => "S" + x))); show("split string", () => split("a,b"));
show("maybe", () => maybe(mk((x§) => "S" + x))); show("maybe undefined", () => maybe(undefined)); show("maybe string", () => maybe("a,b"));
show("filter", () => filter(mk((g§) => String(g(1)) + g(2)), 1)); show("filter array", () => filter([1, 2, 3], 1));
show("undefined", () => split(undefined)); show("null", () => split(null)); show("number", () => split(5)); show("missing", () => split({}));
show("throwing getter", () => { const o§ = {}; Object.defineProperty(o, "trim", { get() { throw new Error("G"); } }); return trim(o); });
const during = (o§, g§) => o.split(g());
const o§ = { split: (x§) => "old" + x };
show("replaced", () => during(o, () => { o.split = () => "new"; return 1; })); show("then", () => during(o, () => 1));
show("deleted", () => during(o, () => { delete o.split; return 1; })); show("gone", () => during(o, () => 1));
show("added", () => { const late§ = {}; return during(late, () => { late.split = () => "late"; return 1; }); });
const waits = async (v§) => v.split(String(await log("p", Promise.resolve(","))));
(async () => { console.log(await waits(mk((x§) => "A" + x))); console.log(await waits("a,b")); })();`;

/** Kinds that have none of the string methods: Node's catchable TypeError. */
const NOT_A_STRING = `const show = (n§, f§) => { try { console.log(n, f()); } catch (e§) { console.log(n, e.name, e.message); } };
const each = (u§) => {
  show("trim", () => u.trim()); show("split", () => u.split(",")); show("codePointAt", () => u.codePointAt(0)); show("search", () => u.search(/b/));
  show("replace", () => u.replace("a", "b")); show("upper", () => u["toUpperCase"]()); show("element", () => u["split"](","));
};
each(new Uint8Array(2)); each(Buffer.from("ab")); each(new Float64Array(1)); each(10n); each(Symbol("s")); each(5); each(true); each([1]); each({}); each(() => 1);`;

const RESULT_ROWS: Row[] = [
  ...both("consumers", CONSUMERS),
  { id: "js-through-variables", entry: "main.js", src: THROUGH_VARIABLES },
  ...REVIEWED,
  ...both("held-and-hoisted", HELD_AND_HOISTED),
  ...both("awaited", AWAITED),
  { id: "js-await-order", entry: "main.js", src: AWAIT_ORDER },
  ...both("own-results", OWN_RESULTS),
  ...both("lookup-first", LOOKUP_FIRST),
  ...both("not-a-string", NOT_A_STRING),
  // Where only the built-in's type compiles, an own method's result of
  // another type stops by name.
  ...both("own-result-type", `const id = (x§) => x; const o§ = id({}), nums = [1, 2, 3];
const at = (v§) => nums[v.search(/b/)];
console.log(at("ab")); o.search = () => 2; console.log(at(o)); o.search = () => "1"; console.log(at(o));`, { text: /expected number at \$, got string/, stdout: "2\n3\n" }),
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`own methods named like built-in ones (${backend})`, () => {
    for (const row of [...ROWS, ...RESULT_ROWS]) test(row.id, () => check(row, backend), 120_000);
  });
}
