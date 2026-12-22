/* GH #798: a call whose callee is an optional member step — `o?.m()`,
 * `o?.[k]()`, `o?.a.b()`, `o?.[k].m()`, `o?.m?.()` — is that step's chain.
 * A null or undefined `o` skips the key, the call and its arguments, and
 * the whole expression answers undefined; otherwise the call runs over the
 * guarded `o`, with `this` bound to it. `o?.[k]()` lowered as a call of
 * the finished `o?.[k]` instead, so a nullish `o` threw "is not a
 * function" (exprs/optional-chain.ts, calls/call-early.ts). The same holds
 * for an untyped value in a JavaScript source, whose receiver lowers as a
 * checked-dynamic value rather than an 'any' one. Both WasmGC
 * lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `let n = 0;
const side = (): "f" => { n++; return "f"; };
const say = (t: string, f: () => unknown): void => { try { console.log(t, f()); } catch (e) { console.log(t, e instanceof TypeError, (e as Error).message); } };
const k = "f";`;

/** The member-call forms over an untyped `o`, each named by its source. */
const FORMS = [
  "o?.[k](side())", 'o?.["f"](side())', "o?.[`${k}`](side())", "o?.[side()](side())", "o?.m()", "o?.a.b()", "o?.a[k]()",
  'o?.["a"][k]()', "o?.[ka].m()", "o?.a?.[k]()", "o?.[k](1).length", "o?.[1](side())", "o?.[i](side())", 'o?.["nf"]()', "o?.nf()",
  "o?.[kz]()", "o?.zz()", "o?.a.zz()", 'o?.["slice"](1).length', "o?.slice(1).length", "typeof o?.[k](1)", 'o?.[k](1) ?? "d"',
];

/** A JavaScript program running every form over nullish and present
 * receivers: a record whose methods read `this`, an array of functions, a
 * number and a string. */
const JS_FORMS = `let n = 0;
const side = () => { n++; return "f"; };
const k = "f", ka = "a", kz = "zz", i = 1;
/** @returns {any} */
function make(w) {
  if (w === "undefined") return undefined;
  if (w === "null") return null;
  if (w === "number") return 5;
  if (w === "string") return "abc";
  if (w === "array") return [(x) => "z" + x, (x) => "y" + x];
  const a = { x: 9, b() { return "AB" + this.x; }, f() { return "AF" + this.x; }, m() { return "AM" + this.x; } };
  return { x: 3, f(p) { return "LF" + this.x + p; }, a, m() { return "LM" + this.x; }, nf: 5 };
}
for (const w of ["undefined", "null", "record", "array", "number", "string"]) {
  const o = make(w);
${FORMS.map((f) => `  n = 0; try { console.log(w, ${JSON.stringify(f)}, ${f}, n); } catch (e) { console.log(w, ${JSON.stringify(f)}, e instanceof TypeError, e.message, n); }`).join("\n")}
}`;

const ROWS: Row[] = [
  { id: "js-receivers", entry: "main.js", src: JS_FORMS },
  {
    // The receiver as an untyped parameter, called with a record of
    // functions, an array of functions, and nullish values.
    id: "js-parameters",
    entry: "main.js",
    src: `const handlers = { a: (x) => "A" + x, b: (x) => "B" + x };
function lit(h, x) { return h?.["a"](x); }
/** @param {string} k */
function str(h, k, x) { return h?.[k](x); }
function num(h, x) { return h?.[0](x); }
console.log(lit(handlers, 1), lit(undefined, 1), lit(null, 1));
console.log(str(handlers, "a", 1), str(handlers, "b", 2), str(undefined, "b", 2));
console.log(num([(x) => "z" + x], 4), num(null, 4));`,
  },
  {
    // `o?.m?.()` and `o?.[k]?.()` over an untyped value stop by name.
    id: "js-optional-method-call",
    entry: "main.js",
    src: `/** @param {any} o */
function f(o) { return o?.m?.(); }
console.log("before");
console.log(f({ m: () => 1 }));`,
    fence: { text: /optional chaining on 'unknown' values/, stdout: "before\n" },
  },
  {
    // A literal key names the method, as in the dotted spelling.
    id: "any-builtin-members",
    src: `const s: any = JSON.parse('"a1b2"'), b: any = JSON.parse("true"), n: any = JSON.parse("5"), l: any = JSON.parse("[1,2]");
console.log(s?.["toString"](), b?.["toString"](), n?.["toString"](), l?.["toString"](), s["toString"](), b["toString"]());
console.log(s?.["charAt"](1), s?.["slice"](1), l?.["join"]("-"), n?.["toFixed"](1));`,
  },
  {
    // A String method the dispatch has no arm for stops by name; it
    // must not claim the method is missing.
    id: "any-string-method-fence",
    src: `const s: any = JSON.parse('" a "');
console.log("before");
try { console.log(s?.["trim"]()); } catch (e) { console.log((e as Error).message); }`,
    fence: { text: /'String\.prototype\.trim' on a dynamic value/, stdout: "before\n" },
  },
  {
    // 'any' holding a number, an array of functions, or a string.
    id: "any-non-record-receivers",
    src: `${PRE}
const i: number = 1;
for (const o of [5, [(x: string) => "z" + x, (x: string) => "y" + x], "abc"] as any[]) {
  say("[k]()", () => o?.[k]());
  say("[side()](side())", () => o?.[side()](side()));
  say("[1]()", () => o?.[1](side()));
  say("[i]()", () => o?.[i](side()));
  say(".m()", () => o?.m());
  say(".slice", () => o?.["slice"](1).length);
  console.log("n", n);
}`,
  },
  {
    // 'any' receivers: nullish ones, a record, and a class instance whose
    // method reads 'this'.
    id: "any-receivers",
    src: `${PRE}
const ka = "a";
class Q { tag = "q"; f(): string { return "Q:" + this.tag; } m(): string { return "m:" + this.tag; } }
const live: any = { f: () => "LF", a: { b: () => "AB" }, m: () => "LM", nf: 5 };
for (const o of [undefined, null, live, new Q()] as any[]) {
  say("[k]()", () => o?.[k]());
  say("[side()]()", () => o?.[side()]());
  say(".m()", () => o?.m());
  say("[k](side())", () => o?.[k](side()));
  say("[side()]().length", () => o?.[side()]().length);
  say(".a.b()", () => o?.a.b());
  say("[ka].b()", () => o?.[ka].b());
  console.log("n", n);
}
const q: any = new Q();
say("this", () => q?.[k]() + q?.["m"]());
say("not a function", () => live?.nf());
say("not a function, computed", () => live?.["nf"]());
say("missing", () => live?.["zz"]());`,
  },
  {
    // Static receivers: one record arm, several record arms, and a class
    // instance, each behind undefined or null.
    id: "static-receivers",
    src: `${PRE}
type R = { tag: string; f: () => string; g?: () => string; a: { b: () => string } };
type A = { kind: "a"; f: () => string }; type B = { kind: "b"; f: () => string };
class C { tag: string; inner: C | undefined; constructor(t: string, i?: C) { this.tag = t; this.inner = i; } m(): string { return "m:" + this.tag; } }
const mk = (t: string, g: boolean): R => g ? { tag: t, f: () => "F" + t, g: () => "G" + t, a: { b: () => "B" + t } } : { tag: t, f: () => "F" + t, a: { b: () => "B" + t } };
const gr = (b: number): R | undefined => b === 0 ? undefined : mk("r" + b, b > 1);
const gn = (b: number): R | null => b === 0 ? null : mk("n" + b, b > 1);
const gu = (b: number): A | B | undefined => b === 0 ? undefined : b === 1 ? { kind: "a", f: () => "A" } : { kind: "b", f: () => "B" };
const gc = (b: number): C | null => b === 0 ? null : new C("c" + b, b > 1 ? new C("in") : undefined);
for (const b of [0, 1, 2]) {
  say("r.f()", () => gr(b)?.f()); say("r[k]()", () => gr(b)?.[k]()); say("r[side()]()", () => gr(b)?.[side()]());
  say("n[side()]()", () => gn(b)?.[side()]()); say("r.a.b()", () => gr(b)?.a.b()); say("r[k]().length", () => gr(b)?.[k]().length);
  say("r.g?.()", () => gr(b)?.g?.()); say("n.g?.()", () => gn(b)?.g?.());
  say("u.f()", () => gu(b)?.f()); say("u[side()]()", () => gu(b)?.[side()]());
  say("c.m()", () => gc(b)?.m()); say("c.inner?.m()", () => gc(b)?.inner?.m()); say("c.inner!.m()", () => gc(b)?.inner!.m());
  console.log("n", n);
}`,
  },
  {
    // `o?.m?.()` over 'any' binds `o` first, then reaches the engine's
    // optional method call, which the WasmGC backend refuses by name. It
    // was refused as a computed member value.
    id: "any-optional-method-call",
    src: `${PRE}
const o: any = Math.random() > 2 ? {} : undefined;
console.log(o?.m?.());`,
    refuses: /SC3001/,
    refusesText: /expr:jsOp/,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a call of an optional member step (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
