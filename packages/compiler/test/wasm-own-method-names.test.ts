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

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`own methods named like built-in ones (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
