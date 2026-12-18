/* The builtin conversion functions as values. In JavaScript sources:
 * String, Number and Boolean read as a VALUE where no builtin-token use
 * covers the site are the conversion function itself — on the WasmGC
 * lanes, the ONE interned function the tier answers for a primitive's
 * `constructor`, so identity holds across every read (`JSON.parse('""').constructor ===
 * String`). Held dynamically (an untyped object's member, an `any` slot,
 * a value read back from a dynamic table), a call follows JS argument
 * count: `String()` is "", `Number()` is 0, `Boolean()` is false; with an
 * argument, the conversion of the first one (ToString with a symbol's
 * description rule, ToNumber with Number's BigInt rule, ToBoolean); extra
 * arguments are ignored. `name` and `length` are Node's ("String", 1).
 * A binding the checker types as the constructor itself
 * (`const f = mk()` with `mk = () => String`) keeps the typed coercion
 * closure's one signature `(value: string) => primitive` (types.ts): a
 * one-string-argument call is exact and other arities refuse by name.
 * `new` through the value refuses by name (Node builds a wrapper object). picocolors
 * returns `String` itself as its no-color formatter (`() => String`). Rows
 * run under Node and on both WasmGC lanes.
 * A TypeScript source's value is the typed closure; boxed into an `any` it
 * is the same one conversion function, and it unboxes to the closure again
 * (GH #623, CONV-07 on). */
import { describe, test } from "vitest";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("builtin-conv-fn");

const ROWS: Row[] = [
  {
    id: "CONV-01 String held dynamically: argc, conversions, name, length, identity",
    files: {
      "main.js": `const h = JSON.parse("{}");
h.s = String;
console.log(JSON.stringify([h.s("x"), h.s(), h.s(12), h.s(-0), h.s(null), h.s(undefined), h.s(true), h.s([1, [2, 3]]), h.s({}), h.s(10n)]));
console.log(h.s.name, h.s.length, typeof h.s, h.s === String, h.s === JSON.parse('""').constructor, h.s === Number);
h.o = { toString() { return "custom"; } };
console.log(h.s(h.o), h.s("a", "b"));`,
    },
  },
  {
    id: "CONV-02 Number and Boolean held dynamically",
    files: {
      "main.js": `const h = JSON.parse("{}");
h.n = Number;
h.b = Boolean;
console.log(JSON.stringify([h.n(), h.n("12"), h.n(" 7 "), h.n("12px"), h.n(null), h.n(true), h.n([]), h.n(["5"]), h.n(10n), h.n("0x1f")]));
console.log(String(h.n(undefined)), String(h.n({})));
console.log(JSON.stringify([h.b(), h.b(0), h.b(""), h.b("0"), h.b({}), h.b(NaN), h.b(null), h.b([])]));
console.log(h.n.name, h.n.length, h.b.name, h.b.length, h.n === Number, h.b === Boolean, h.n !== h.b);`,
    },
  },
  {
    id: "CONV-03 the picocolors no-color formatter and the constructor read",
    files: {
      "main.js": `let formatter = (open, close) => (input) => open + ("" + input) + close;
let createColors = (enabled) => {
  let f = enabled ? formatter : () => String;
  return { red: f("<r>", "</r>"), bold: f("<b>", "</b>") };
};
const plain = createColors(process.argv.length > 99), rich = createColors(true);
console.log(plain.red("x"), plain.bold(3), rich.red("x"));
const five = JSON.parse("5");
console.log(five.constructor === Number, five.constructor(" 9 "), JSON.parse('"s"').constructor(4) + "!", JSON.parse("true").constructor());`,
    },
  },
  {
    id: "CONV-04 the typed binding: one string argument",
    files: {
      "main.js": `let mk = () => String;
const s = mk();
console.log(s("x"), s("12"));
let num = () => Number;
console.log(num()("  4 "), num()("x"));`,
    },
  },
  {
    id: "CONV-07 String called through an any variable (GH #623)",
    files: {
      "main.ts": `const S: any = String;
console.log(S(Symbol("desc")), S(Symbol()), S(), S(12, 3), S(null), S({ toString() { return "custom"; } }), S("x"));
console.log(S.name, S.length, S === String);`,
    },
  },
  {
    id: "CONV-08 the typed closure boxed from a binding, a field and a parameter, and unboxed",
    files: {
      "main.ts": `const t = String;
const viaTyped: any = t;
const rec = { type: Number };
const viaField: any = rec;
const call = (f: any, v: any): any => f(v);
console.log(viaTyped(1), typeof viaField.type("2"), call(Boolean, 0));
const back: (s: string) => string = viaTyped;
console.log(back === String, viaField.type === Number, viaTyped === viaField.type);
const user: any = (s: string): string => s + "!";
console.log(user("x"), user === String);`,
    },
  },
  {
    id: "CONV-10 a key the function does not have: absent members, a promise's then, instanceof",
    files: {
      "main.ts": `const S: any = String;
const opt: any = { type: Number, flag: Boolean };
console.log(S.displayName || S.name, opt.type._name === undefined, opt.flag.isInteger, S.MAX_VALUE);
const v: any = {};
console.log(v instanceof S, v instanceof opt.type, v instanceof opt.flag, opt.type("5") instanceof opt.type);
S.parse = (x: string): string => "parsed " + x;
console.log(S.parse("p"), S.parse === undefined);
async function get(): Promise<any> { return S; }
Promise.resolve(S).then((x: any) => console.log(typeof x, x(1)));
get().then((x: any) => console.log(typeof x, x === S));`,
    },
  },
  {
    id: "CONV-15 a user error class of the same name is another constructor",
    files: {
      "main.js": `export class Number extends Error {}
const h = JSON.parse("{}");
h.e = new Number("x");
console.log(h.e.constructor === JSON.parse("5").constructor, h.e.constructor.name, JSON.parse("5").constructor("7"));`,
    },
  },
  {
    id: "CONV-12 a constant read, whole and destructured",
    files: {
      "main.ts": `const S: any = Number;
console.log(S.MAX_SAFE_INTEGER, S["EPSILON"], S.NaN);
const { MIN_SAFE_INTEGER } = S;
console.log(MIN_SAFE_INTEGER);`
    }
  },
  {
    id: "CONV-14 the prototype read",
    files: {
      "main.ts": `const S: any = Number;
console.log(typeof S.prototype, S.prototype === Number.prototype, S.prototype);`
    }
  },
  {
    // Sloppy code (a CommonJS file): a refused write or delete is silent.
    id: "CONV-17 writes and deletes in a sloppy CommonJS file",
    files: {
      "main.js": `const N = JSON.parse("1").constructor;
N.name = "x"; N.length = 7; N.prototype = 1; N.NaN = 1;
console.log(N.name, N.length, typeof N.prototype, N.NaN);
console.log(delete N.prototype, delete N.MAX_VALUE, delete N.absent, N.MAX_VALUE);
N.isInteger = 5; N.extra = 1;
console.log(N.isInteger, Object.keys(N), N);
try { Object.assign(N, { name: "x" }); } catch (e) { console.log(e.message); }
console.log("isNaN" in N, "call" in N, N.hasOwnProperty("isNaN"), N.hasOwnProperty("call"), N instanceof Function);`
    }
  },
  {
    id: "CONV-18 a program's own function: instanceof, in, writes",
    files: {
      "main.ts": `const f: any = function named(a: any) { return a; };
const F: any = Function;
console.log(f instanceof F, "call" in f, "name" in f, "nope" in f, Object.hasOwn(f, "call"));
f.extra = 1; Object.assign(f, { more: 2 });
console.log(Object.keys(f), f.propertyIsEnumerable("extra"), f.propertyIsEnumerable("name"), f);`
    }
  },
  {
    id: "CONV-11 the same keys in a JavaScript source",
    files: {
      "main.js": `const h = JSON.parse("{}");
h.s = String;
console.log(h.s.displayName, h.s.parse === undefined, JSON.parse("5").constructor._name);
Promise.resolve(h.s).then((x) => console.log(typeof x, x(1)));`,
    },
  },
  {
    id: "CONV-29 the keys of the other built-in constructors (PR #688 review)",
    files: {
      "main.js": `const h = JSON.parse("{}");
h.a = [];
h.b = new Error("b");
h.t = new TypeError("t");
h.d = new DOMException("d");
const keys = ["isArray", "fromAsync", "captureStackTrace", "stackTraceLimit", "ABORT_ERR", "m", "zip", "call", "prototype", "name", "length"];
for (const v of [h.a, h.b, h.t, h.d]) {
  const C = v.constructor;
  console.log(C.name, keys.filter((k) => k in C), keys.filter((k) => Object.hasOwn(C, k)), keys.filter((k) => C.hasOwnProperty(k)));
}
h.a.constructor.zip = 1;
console.log(Object.hasOwn(h.a.constructor, "zip"), "zip" in h.a.constructor);`,
    },
  },
  {
    id: "CONV-30 a static method's attributes redefined (PR #688 review)",
    files: {
      "main.ts": `const N: any = Number;
const S: any = String;
N.extra = 1;
Object.defineProperty(N, "isNaN", { enumerable: true });
console.log(Object.keys(N), "isNaN" in N, N.propertyIsEnumerable("isNaN"), N);
console.log(N.isNaN === N.isNaN, N.isNaN.name, N.isNaN.length, typeof N.isNaN, String(N.isNaN), "prototype" in N.isNaN);
console.log(Object.getOwnPropertyDescriptor(S, "raw"), (Object.getOwnPropertyDescriptor(N, "parseInt") as any).value.length);
Object.defineProperty(S, "raw", { writable: false });
try { S.raw = 1; } catch (e: any) { console.log(e.message); }
Object.defineProperty(S, "raw", { value: 5, enumerable: true });
console.log(S.raw, Object.keys(S));
Object.defineProperty(N, "isInteger", { get: () => 9 });
Object.defineProperty(N, "fresh", { value: 1 });
console.log(N.isInteger, Object.getOwnPropertyNames(N).slice(-3));`,
    },
  },
  {
    id: "CONV-31 listeners and bound functions through an any",
    files: {
      "main.ts": `import { EventEmitter } from "node:events";
const e = new EventEmitter();
const f: any = (x: string): void => { console.log("got", x); };
const g: (x: string) => void = f;
const g2: (x: string) => unknown = f;
e.on("a", g);
console.log(e.listenerCount("a", g));
e.off("a", g2);
console.log(e.listenerCount("a"));
e.on("a", g2);
console.log(e.emit("a", "1"));
e.removeListener("a", g);
console.log(e.emit("a", "2"));
const own = function (a: string): any { return a + "!"; };
const bound: any = (own as any).bind(null, "B");
const typed: (a: string) => any = bound;
console.log((typed as any) === bound, (typed as any) === own, typed("c"));
let n: any = own;
for (let i = 0; i < 100000; i++) { const t: (s: string) => any = n; n = t; }
console.log(n === own, n("four"));`,
    },
  },
  {
    id: "CONV-32 a function of any arity, cast out and back",
    files: {
      "main.ts": `const three: any = (a: any, b: any, c: any) => [a, b, c];
const one: (a: string) => any = three;
const back: any = one;
console.log(back === three, back.length, back.name, back(1, 2, 3), one("x"));`,
    },
  },
  {
    id: "CONV-34 an object rest over a function",
    files: {
      "main.ts": `const N: any = Number; const S: any = String; const s = Symbol("k");
{ const { ...r } = N; const { name, ...q } = S; console.log(r, name, q); }
N.extra = 1; N[s] = 2; N.also = { a: 1 };
Object.defineProperty(N, "isNaN", { enumerable: true });
Object.defineProperty(N, "hid", { value: 4 });
Object.defineProperty(N, "got", { enumerable: true, get() { console.log("ran"); return 7; } });
{ const { extra, ...r } = N; console.log(extra, r, r.isNaN === N.isNaN, "prototype" in r); }
{ const { got, length, MAX_SAFE_INTEGER, ...r } = N; console.log(got, length, MAX_SAFE_INTEGER, Object.keys(r)); }
Object.defineProperty(S, "name", { enumerable: true }); S.m = 1;
{ const { ...r } = S; console.log(r); }
const own: any = (a: string): any => a; own.x = 1; const w: (a: string) => any = own; const wa: any = w;
{ const { x, ...r } = wa; console.log(x, r); } own.y = 2;
{ const { x, ...r } = wa; console.log(x, r, { ...wa }); }`,
    },
  },
  {
    id: "CONV-35 the own keys of Array and Error follow deletes, writes and additions",
    files: {
      "main.js": `const h = JSON.parse("{}");
h.a = JSON.parse("[]"); h.e = new Error("b"); h.t = new TypeError("t");
const A = h.a.constructor, E = h.e.constructor, T = h.t.constructor;
const asked = (c, k) => [k in c, Object.hasOwn(c, k), c.hasOwnProperty(k), c.propertyIsEnumerable(k)].map(Number).join("");
console.log(asked(A, "from"), asked(E, "captureStackTrace"), asked(T, "captureStackTrace"), asked(E, "stackTraceLimit"));
const d = Object.getOwnPropertyDescriptor(A, "from");
console.log(d.writable, d.enumerable, d.configurable, d.value.name, d.value.length, Object.getOwnPropertyDescriptor(A, "nope"));
A.isArray = 1;
console.log(asked(A, "isArray"), Object.keys(A), JSON.stringify(Object.getOwnPropertyDescriptor(A, "isArray")));
console.log(delete A.from, asked(A, "from"), Object.getOwnPropertyDescriptor(A, "from"), delete A.isArray, asked(A, "isArray"));
A.from = 2;
console.log(asked(A, "from"), Object.keys(A), { ...A }, Object.assign({}, A));
E.mine = 1;
console.log(asked(T, "mine"), delete E.mine, asked(T, "mine"));
console.log(delete E.captureStackTrace, asked(E, "captureStackTrace"), asked(T, "captureStackTrace"));
T.isError = 3;
console.log(asked(T, "isError"), Object.keys(T), delete T.isError, asked(T, "isError"));
console.log(delete E.stackTraceLimit, Object.keys(E), asked(E, "stackTraceLimit"));
E.z = 1;
console.log(Object.keys(E), { ...E });`,
    },
  },
];

describe("builtin conversion functions as values (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm");
  });
});

describe("builtin conversion functions as values (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm-native");
  }, 600_000);
});

describe("conversion-function shapes that stop by name", () => {
  test("CONV-05 a typed binding called with no argument", async () => {
    const row: Row = {
      id: "CONV-05",
      files: { "main.js": `let mk = () => String;\nconsole.log("before");\nconst s = mk();\nconsole.log(s());` },
    };
    await checkFenced(scratch, row, "wasm-native", "before\n", "calls omitting a non-optional parameter of the callee's type");
  }, 600_000);
  test("CONV-06 new through the value", async () => {
    const row: Row = {
      id: "CONV-06",
      files: { "main.js": `const h = JSON.parse("{}");\nh.S = String;\nconsole.log("before");\nconsole.log(typeof new h.S("x"));` },
    };
    await checkFenced(scratch, row, "wasm-native", "before\n", "constructing a builtin read as a function value");
  }, 600_000);
  test("CONV-09 new through an any variable of a TypeScript source", async () => {
    const row: Row = {
      id: "CONV-09",
      files: { "main.ts": `const S: any = String;\nconsole.log("before");\nconsole.log(typeof new S("x"));` },
    };
    await checkFenced(scratch, row, "wasm-native", "before\n", "constructing a builtin read as a function value");
  }, 600_000);
  test.for([
    ["CONV-13 a static method called", "S.isInteger(5)", "calling 'Number.isInteger' through a dynamic value that holds Number"],
    ["CONV-21 a static method read", "S.isInteger", "reading 'isInteger' of a constructor read from a dynamic value"],
    ["CONV-22 an inherited method read", "S.call", "'Function.prototype.call' on an island value"],
    ["CONV-23 a method read off the prototype", "S.prototype.toFixed", "reading a member of String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-24 `in` on the prototype", `"toFixed" in S.prototype`, "'in' on String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-25 a member assigned on the prototype", "(S.prototype.extra = 1)", "assigning a member of String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-26 the prototype to JSON", "JSON.stringify(S.prototype)", "reading a member of String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-27 %s of the prototype", `"%s", S.prototype`, "util.format's %s over String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-28 %o of the prototype", `"%o", S.prototype`, "util.format %o of String.prototype, Number.prototype or Boolean.prototype"],
    ["CONV-33 a static method off its descriptor called", "(Object.getOwnPropertyDescriptor(S, \"isNaN\") as any).value(5)", "calling 'Number.isNaN' through a dynamic value"],
  ] as const)("%s", async ([id, expr, fence]) => {
    const row: Row = { id, files: { "main.ts": `const S: any = Number;\nconsole.log("before");\nconsole.log(${expr});` } };
    await checkFenced(scratch, row, "wasm-native", "before\n", fence);
  }, 600_000);
  test.for([
    ["CONV-36 Error's enumerable stackTraceLimit listed", "Object.keys(h.e.constructor)", "listing the enumerable properties of the Error constructor"],
    ["CONV-37 for-in over an error subclass", "(() => { const ks = []; for (const k in h.t.constructor) ks.push(k); return ks; })()", "for-in over an error constructor"],
    ["CONV-38 the descriptor of stackTraceLimit", `Object.getOwnPropertyDescriptor(h.e.constructor, "stackTraceLimit")`, "the descriptor of 'stackTraceLimit' on a constructor"],
    ["CONV-39 a static method called after its delete", "(delete h.a.constructor.from, h.a.constructor.from([1]))", "reading 'from' of a constructor read from a dynamic value"],
  ] as const)("%s", async ([id, expr, fence]) => {
    const row: Row = {
      id,
      files: { "main.js": `const h = JSON.parse("{}");\nh.a = JSON.parse("[]"); h.e = new Error("b"); h.t = new TypeError("t");\nconsole.log("before");\nconsole.log(${expr});` },
    };
    await checkFenced(scratch, row, "wasm-native", "before\n", fence);
  }, 600_000);
  test("CONV-16 a static of a user error class named Number", async () => {
    const row: Row = {
      id: "CONV-16",
      files: { "main.js": `export class Number extends Error { static code = 7 }\nconst h = JSON.parse("{}");\nh.e = new Number("x");\nconsole.log("before");\nconsole.log(h.e.constructor.code);` },
    };
    await checkFenced(scratch, row, "wasm-native", "before\n", "reading 'code' of a constructor read from a dynamic value");
  }, 600_000);
});
