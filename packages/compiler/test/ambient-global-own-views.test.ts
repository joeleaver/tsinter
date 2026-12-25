/* An ambient global's record, array or class-instance use takes only the
 * own-view exit (SEMANTICS.md S115, ambient-global note): the program's own
 * shared value comes back by reference (corpus 3061 runs that end to end; AGV-02, -03, -05),
 * and anything else stops at S115's named fence, never a copy. In a union
 * with scalars, those cross by value beside it (AGV-09..15, GH #1001), and that crossing is used
 * only in a program it makes no less whole than the one without it (AGV-16 on). */
import { describe, expect, test } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildAmbientUnions } from "../src/driver/ambient-union-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { analyze } from "../src/index.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-global-own-views");

const SLOT_DTS = "interface Slot { name: string; count: number }\ndeclare const slotG: Slot;\ndeclare const slotsG: Slot[];\n";
const FENCE = "Cannot store object into a '{ name: string; count: number }' slot";

const PARSED: Row = {
  id: "AGV-01 a record global that dynamic code built (JSON.parse) stops by name where the program would hold it",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotG = JSON.parse('{"name":"x","count":1}');
console.log("before");
const s: Slot = slotG;
console.log(s.name);
`,
  },
};

const OWN: Row = {
  id: "AGV-02 the program's own record and array come back as themselves: writes and identity are shared",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
const mine: Slot = { name: "x", count: 1 };
const list: Slot[] = [mine];
const G = globalThis as unknown as Record<string, unknown>;
G.slotG = mine;
G.slotsG = list;
const s: Slot = slotG;
s.count = 5;
list.push({ name: "y", count: 2 });
const again: Slot[] = slotsG;
again[1]!.count = 9;
console.log(s === mine, mine.count, again === list, again.length, list[1]!.count, slotsG[0] === mine);
`,
  },
};

const UNITS: Row = {
  id: "AGV-03 a record global or a record-or-unit union global: undefined and null take their arms, the program's record itself",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare const slotG: Slot | undefined;\ndeclare const slotH: Slot;\ndeclare const slotN: Slot | null;\n",
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
G.slotG = undefined;
G.slotH = undefined;
G.slotN = null;
const a = slotG;
const b: Slot = slotH;
console.log(a === undefined, b === undefined, typeof b, slotN === null, slotN);
const mine: Slot = { name: "n", count: 4 };
G.slotN = mine;
G.slotG = mine;
const n = slotN;
const g = slotG;
if (n !== null) n.count++;
console.log(n === mine, g === mine, mine.count, slotG?.name);
`,
  },
};

const UNION_PARSED: Row = {
  id: "AGV-04 a record-or-null union global holding a value dynamic code built stops by name",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare const slotN: Slot | null;\n",
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotN = { name: "x", count: 1 } as unknown;
console.log("before");
const n = slotN;
console.log(n === null ? "none" : n.name);
`,
  },
};

const CLASSES: Row = {
  id: "AGV-05 class-instance globals and class-or-unit unions: the instance itself, undefined and null in their places",
  files: {
    "g.ts": `export class Cnt {
  n = 0;
  bump(): number {
    return ++this.n;
  }
}
export class Sub extends Cnt {}
declare global {
  const one: Cnt;
  const maybe: Cnt | null;
  const opt: Cnt | undefined;
}
`,
    "main.ts": `import { Cnt, Sub } from "./g.ts";
const G = globalThis as unknown as Record<string, unknown>;
const c = new Cnt();
const s = new Sub();
G.one = undefined;
G.maybe = null;
G.opt = undefined;
const u: Cnt = one;
console.log(u === undefined, maybe === null, opt === undefined);
G.one = c;
G.maybe = s;
G.opt = c;
one.bump();
const m = maybe;
if (m !== null) m.bump();
console.log(one === c, m === s, m !== null && m instanceof Sub, opt === c, c.n, s.n);
`,
  },
};

const OTHER_TYPE: Row = {
  id: "AGV-06 a record global holding the program's record of another type stops by name, never reads through it",
  files: {
    "g.d.ts": SLOT_DTS,
    "main.ts": `/// <reference path="./g.d.ts" />
const other: { label: string } = { label: "z" };
(globalThis as unknown as Record<string, unknown>).slotG = other;
console.log("before");
const s: Slot = slotG;
console.log(s.name, s.count);
`,
  },
};

// A call's result used directly as a receiver lands in its declared type
// exactly as a local binding of it does (corpus 3170 runs the shared case).
const CALL_PARSED: Row = {
  id: "AGV-07 a record-array result dynamic code built, used directly as a receiver, stops by name as a binding of it does",
  files: {
    "g.d.ts": "interface Slot { name: string; count: number }\ndeclare function slotsF(): Slot[];\n",
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).slotsF = () => JSON.parse('[{"name":"x","count":1}]') as unknown;
console.log("before");
console.log(slotsF().length);
`,
  },
};

const CALL_CLASS: Row = {
  id: "AGV-08 a class-instance result used directly as a receiver: its methods and fields on the instance itself",
  files: {
    "g.ts": `export class Cnt {
  n = 0;
  bump(): number {
    return ++this.n;
  }
}
declare global {
  function cntF(): Cnt;
}
`,
    "main.ts": `import { Cnt } from "./g.ts";
const c = new Cnt();
(globalThis as unknown as Record<string, unknown>).cntF = (): Cnt => c;
cntF().bump();
console.log(cntF().bump(), cntF().n, cntF() === c, c.n);
`,
  },
};

// GH #1001: a declared union of one record, array or tuple with scalars.
// The scalars cross by value; the object is still the program's own.
const SCALARS: Row = {
  id: "AGV-09 a union of a record or array with scalars: each scalar by value, the object itself, shared and written on both sides",
  files: {
    "g.d.ts": `interface Slot { name: string; count: number }
declare function slotOr(i: number): Slot | string | number | boolean | null | undefined;
declare function listOr(i: number): number[] | false | null;
declare const slotG: Slot | number;
declare const api: { find(i: number): Slot | "none"; cur: number[] | string };
`,
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
const mine: Slot = { name: "x", count: 1 };
const list: number[] = [];
const all: (Slot | string | number | boolean | null | undefined)[] = [null, undefined, NaN, -0, 0, "", "s", false, true, mine];
G.slotOr = (i: number): Slot | string | number | boolean | null | undefined => all[i];
G.listOr = (i: number): number[] | false | null => (i > 0 ? list : i < 0 ? null : false);
for (let i = 0; i < 10; i++) {
  const v = slotOr(i);
  console.log(v, typeof v, v === null, v === undefined, Object.is(v, -0));
}
const a = slotOr(9);
const b = slotOr(9);
if (typeof a === "object" && a !== null) a.count = 7;
mine.name = "y";
console.log(a === b, a === mine, mine.count, b);
const l = listOr(1);
const m = listOr(1);
if (l !== false && l !== null) l.push(3);
list.push(4);
console.log(l === m, l === list, m, listOr(0), listOr(-1));
G.slotG = mine;
const s = slotG;
if (typeof s !== "number") s.count++;
console.log(s === mine, mine.count);
G.slotG = 4;
console.log(slotG);
G.api = { find: (i: number): Slot | "none" => (i > 0 ? mine : "none"), cur: list };
console.log(api.find(1) === mine, api.find(0), api.cur === list);
`,
  },
};

const SCALAR_USES: Row = {
  id: "AGV-10 such a result narrowed, destructured, passed on, awaited and returned through a wider union, fresh each time",
  files: {
    "g.d.ts": `interface Mesh { positions: Float32Array; triangles: Uint32Array }
declare function socket(i: number): { ref: string; kind: "2d" | "3d" } | number;
declare function action(i: number): boolean | number | [number, number] | null;
declare function mesh(i: number): Mesh | "model" | null;
declare function cut(i: number): [Mesh | null, Mesh | null] | string;
declare function build(i: number): Mesh | string;
declare function shut(i: number): Mesh | string;
`,
    "main.ts": `/// <reference path="./g.d.ts" />
const G = globalThis as unknown as Record<string, unknown>;
const made = (n: number): Mesh => ({ positions: new Float32Array([n, n + 0.5]), triangles: new Uint32Array([n]) });
G.socket = (i: number): { ref: string; kind: "2d" | "3d" } | number => (i < 0 ? i : { ref: "r" + i, kind: "2d" });
G.action = (i: number): boolean | number | number[] | null => (i === 0 ? null : i === 1 ? true : i === 2 ? 0.5 : [i, -1]);
G.mesh = (i: number): Mesh | "model" | null => (i === 0 ? null : i === 1 ? "model" : made(i));
G.cut = (i: number): [Mesh | null, Mesh | null] | string => (i === 0 ? "no mesh" : [null, made(i)]);
G.build = (i: number): Mesh | string => (i === 0 ? "bad" : i === 1 ? "" : made(i));
G.shut = (): never => { throw new Error("not here"); };
const under = (i: number): string => {
  const found = socket(i);
  if (typeof found === "number") throw new Error("no socket " + found);
  const { ref, kind } = found;
  return ref + kind;
};
class Reader {
  get(i: number): string | number | boolean | [number, number] | [number, number, number] | null {
    return action(i);
  }
}
const built = (got: Mesh | string): number => {
  if (typeof got === "string") throw new RangeError(got);
  return got.positions[1]!;
};
const said = (f: () => unknown): void => {
  try {
    console.log(f());
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
};
for (let i = 0; i < 4; i++) {
  said(() => under(i - 1));
  said(() => new Reader().get(i));
  said(() => built(build(i)));
  const m = mesh(i);
  console.log(m === null ? "none" : m === "model" ? m : m.triangles[0]);
  const c = cut(i);
  console.log(typeof c === "string" ? c : c[1] === null ? "?" : c[1].positions[0]);
}
said(() => built(shut(1)));
const later = async (): Promise<void> => {
  const got = await socket(5);
  console.log(typeof got === "number" ? got : got.ref, socket(1) === socket(1));
};
void later();
`,
  },
};

const SCALAR_NEVER: Row = {
  id: "AGV-11 a never-defined name of such a type still throws Node's ReferenceError",
  files: {
    "g.d.ts": `declare function f(i: number): { n: number } | false;
declare const g: number[] | string;
`,
    "main.ts": `/// <reference path="./g.d.ts" />
for (const use of [(): unknown => f(1), (): unknown => g]) {
  try {
    console.log(use());
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}
console.log(typeof f, typeof g);
`,
  },
};

/** A result the declared union does not admit as it is: `value` stops at
 * `fence`, after the lines before the call. */
const scalarStop = (id: string, type: string, value: string, fence: string): { row: Row; fence: string } => ({
  row: {
    id,
    files: {
      "g.d.ts": `declare function f(i: number): ${type};\n`,
      "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).f = (i: number): unknown => ${value};
console.log("before");
const r = f(0);
console.log("after", typeof r);
`,
    },
  },
  fence,
});

const SCALAR_STOPS = [
  scalarStop("AGV-12 a union with scalars: an object dynamic code built stops by name", "{ n: number } | number", `JSON.parse('{"n":1}')`, "Cannot store object into a '{ n: number }' slot"),
  scalarStop("AGV-13 a union with scalars: a scalar of a kind the type does not list stops by name", "{ n: number } | number", `"text"`, "Cannot store string into a '{ n: number }' slot"),
  scalarStop("AGV-14 a union with scalars and no null arm: null stops by name", "number[] | string", "null", "Cannot store null into a 'number[]' slot"),
  scalarStop("AGV-15 a union with scalars and no undefined arm: undefined stops by name", "{ n: number } | false", "undefined", "Cannot store undefined into a '"),
];

// With that crossing, the code around a use is compiled: its arguments and
// what reads its result. A program that never defines the name never runs
// that code, so nothing in it may change the program
// (src/frontend/lowering/ambient-union-rounds.ts). Each row builds and runs
// like Node without the crossing; with it alone, it is refused, stops, or
// prints something else.
const neverRow = (id: string, dts: string, body: string, main: "main.ts" | "main.js" = "main.ts"): Row => ({
  id,
  files: { "g.d.ts": dts, [main]: `/// <reference path="./g.d.ts" />\n${body}` },
});
const SAID = `catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
console.log("end");
`;
const SAID_JS = SAID.replaceAll("(e as Error)", "e");
const TAKES_ANY = "declare function f(x: unknown): { n: number } | number;\n";

/** A generic function as a value in an `any` field (GH #870). */
const GENERIC = `const o: { a: any } = { a: <T,>(x: T): T => x };
console.log(typeof o.a, o.a(3), o.a("s"));
`;

const NEVER_DEFINED: Row[] = [
  neverRow("AGV-16 never defined, behind typeof: an unsupported method on the union a member read gives", "declare const pw: { cur: number[] | string };\n", `if (typeof pw !== "undefined") {
  const c = pw.cur;
  c.slice(1);
}
console.log("end");
`),
  neverRow("AGV-17 never defined, in try/catch: an unsupported method on the union a member call gives", "declare const pw: { at(i: number): { n: number } | false };\n", `try {
  const c = pw.at(1);
  c.toString();
} ${SAID}`),
  neverRow("AGV-18 never defined: an unsupported method on a union the global itself is", "declare const g: { n: number } | number;\n", `try {
  const r = g;
  r.toString();
} ${SAID}`),
  neverRow("AGV-19 never defined: an unsupported method on a union with a record of typed arrays", "interface Mesh { positions: Float32Array; triangles: Uint32Array }\ndeclare function f(i: number): Mesh | string;\n", `try {
  const r = f(1);
  r.toString();
} ${SAID}`),
  neverRow("AGV-20 never defined: an argument with no lowering", TAKES_ANY, `const src = { a: 1 };
try {
  const r = f(Object.getOwnPropertyDescriptors(src));
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-21 never defined: a function argument whose result S125 does not copy", "declare function f(cb: () => { n: number }): { n: number } | false;\n", `const o: { n: number } = { n: 1 };
const mk = (() => () => o)();
if (typeof f !== "undefined") {
  const r = f(mk);
  console.log(r === false);
}
o.n = 4;
const q = mk();
q.n = 5;
console.log(o.n, q === o);
`),
  neverRow("AGV-22 never defined: an argument the backend refuses, after the lowering", TAKES_ANY, `try {
  const r = f((() => {
    const e = new DOMException("m", "AbortError");
    e.name = "Other";
    return 1;
  })());
  console.log(typeof r);
} ${SAID_JS}`, "main.js"),
  neverRow("AGV-23 never defined, in JavaScript, where a refused method is a stop at run time in a module that builds", TAKES_ANY, `class K {
  x = 1;
  go() {
    return f(Object.getOwnPropertyDescriptors(this));
  }
}
try {
  console.log(new K().go());
} ${SAID_JS}`, "main.js"),
  neverRow("AGV-24 never defined: a copy only its argument makes, which would stop a keyed write elsewhere", TAKES_ANY, `const wide = { a: 1, b: 2, zz: 3 };
function take(o: { a: number; b: number }): number {
  return o.a + o.b;
}
const r: { a: number; b: number } = { a: 1, b: 2 };
const k = JSON.parse('"b"') as "a";
r[k] = 9;
console.log(r.a, r.b);
try {
  const v = f(take({ ...wide }));
  console.log(typeof v);
} ${SAID}`),
  neverRow("AGV-29 never defined, in a program lowered twice for its generic function values too", TAKES_ANY, `${GENERIC}try {
  const r = f(new Proxy({ a: 1 }, {}));
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-31 never defined: an argument whose class cannot hold a generic function leaves the program's other ones", TAKES_ANY, `class K {
  a = <T,>(x: T): T => x;
  b = 1;
}
${GENERIC}try {
  const r = f(new K());
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-32 never defined: an argument whose lowering throws inside the compiler", TAKES_ANY, `const q = { x: 1 };
const g: () => void = () => q;
try {
  const r = f(((): number => {
    const z: { v: any } = { v: g() };
    return z.v === q ? 1 : 2;
  })());
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-33 never defined: an argument the emitter throws on", TAKES_ANY, `try {
  const r = f(Object.keys({ "\\uD800": 1 }).length);
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-34 never defined: an argument that listens to stdin gives the program no event loop", TAKES_ANY, `setTimeout(() => console.log("t"), 1);
void Promise.resolve(1).then((v) => console.log("p", v));
try {
  const r = f(((): number => {
    process.stdin.on("data", () => {});
    return 1;
  })());
  console.log(typeof r);
} ${SAID}`),
  neverRow("AGV-35 never defined: a value its argument checks does not make a key of the program's own objects optional", TAKES_ANY, `interface P {
  a: number | undefined;
  b: number;
}
const own: P = { a: undefined, b: 1 };
console.log(Object.keys(own).join(), "a" in own);
try {
  const r = f(((): number => {
    const p: P = JSON.parse('{"b":2}');
    return p.b;
  })());
  console.log(typeof r);
} ${SAID}`),
];

const GENERIC_KEEPS = neverRow("AGV-30 the crossing with generic function values: both hold in one program", TAKES_ANY, `${GENERIC}(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? { n: x } : x);
const r = f(2);
console.log(typeof r === "number" ? r : r.n, f(-1));
`);

/** A checked value stored under a computed key, in a field it lacks a key of. */
const KEYED = `interface Q { a: number; b: string }
interface R { q: Q; [k: string]: unknown }
const rec: R = { q: { a: 0, b: "x" } };
const k: string = ["q"][0]!;
const v: unknown = JSON.parse('{"a":1}');
rec[k] = v;
console.log(rec.q.a);
`;
const EXPLICIT = `const arr: number[] = [1];
const e = { x: arr[5]!, y: 2 };
console.log(e);
`;
/** A use whose argument alone checks a parsed record: with the crossing only,
 * the module marks a missing key (S119 (i)). */
const CHECKS = `if (typeof f !== "undefined") {
  const q = f(((): number => { const p: Q = JSON.parse('{"a":1,"b":"x"}'); return p.a; })());
  console.log(typeof q);
}
`;
const AFTER = neverRow("AGV-43 once a use has crossed, such a program stops at S119 (i)'s fence", TAKES_ANY, `(globalThis as unknown as Record<string, unknown>).f = (x: unknown): number => (x === null ? 0 : 7);
${KEYED}${CHECKS}${EXPLICIT}`);

/** A use whose argument is the program's only function value that throws. */
const THROWS = `if (typeof f !== "undefined") {
  const q = f(() => { throw new Error("t"); });
  console.log(typeof q);
}
`;

/** The crossing turns on a setting of the emitter that the program without it
 * has off (driver/ambient-union-build.ts MAY_GROW), and is kept. */
const SETTING_KEEPS: Row[] = [
  neverRow("AGV-37 the crossing is kept where only its code makes a function value that throws, in a program that calls others", "declare const g: { n: number } | number;\ndeclare function h(x: () => number): { n: number } | number;\n", `(globalThis as unknown as Record<string, unknown>).g = 5;
const fns = [(n: number): number => n + 1, (n: number): number => n * 2];
let sum = 0;
for (const f of fns) sum += f(3);
const r = g;
console.log(sum, typeof r === "number" ? r : r.n);
if (typeof h !== "undefined") {
  const q = h(() => { throw new Error("t"); });
  console.log(typeof q === "number" ? q : q.n);
}
`),
  neverRow("AGV-38 the crossing is kept where only its code makes a view, in a program that hands process.env to a listener", TAKES_ANY, `import { EventEmitter } from "node:events";
const ee = new EventEmitter();
process.env["AGV_38"] = "1";
ee.on("e", (o: typeof process.env) => console.log(typeof o, o["AGV_38"]));
ee.emit("e", process.env);
(globalThis as unknown as Record<string, unknown>).f = (x: unknown): number => (x === null ? 0 : 7);
const own = { n: 1 };
const r = f(own);
console.log(typeof r === "number" ? r : r.n);
`),
  neverRow("AGV-39 the crossing is kept where only its code checks a parsed record, in a program whose generator returns an any", `declare const g: { n: number } | number;\n${TAKES_ANY}`, `(globalThis as unknown as Record<string, unknown>).g = 5;
interface Q {
  a: number;
  b: string;
}
function* gen(): Generator<Q> {
  yield { a: 0, b: "b" };
  const v: any = { a: 1, b: "c" };
  return v;
}
const it = gen();
it.next();
const last: Q = it.next().value;
const r = g;
console.log(last.a, typeof r === "number" ? r : r.n);
if (typeof f !== "undefined") {
  const q = f(((): number => {
    const p: Q = JSON.parse('{"a":1,"b":"x"}');
    return p.a;
  })());
  console.log(typeof q);
}
`),
  neverRow("AGV-40 a parsed record stored under a computed key lacks a key, and an explicit undefined is printed, in a program that never defines the name", TAKES_ANY, `${KEYED}${EXPLICIT}console.log("end");
${CHECKS}`),
  neverRow("AGV-41 the crossing is kept in a program with such a write: another global crosses, and the missing key is absent", `declare const g: { n: number } | number;\n${TAKES_ANY}`, `(globalThis as unknown as Record<string, unknown>).g = 5;
${KEYED}console.log(rec.q, Object.keys(rec.q).length, "b" in rec.q);
const r = g;
console.log(typeof r === "number" ? r : r.n);
${CHECKS}`),
  neverRow("AGV-42 a WeakSet's refusal of a value stays with its own try, where only the crossing makes a function value that throws", TAKES_ANY, `const ws = new WeakSet<object>();
const bad: any = JSON.parse("1");
function add(): void {
  ws.add(bad);
}
const o = { m(n: number): number { return n + 1; } };
try {
  add();
  try {
    o.m(3);
  } catch {
    console.log("inner");
  }
  JSON.parse("1");
} catch {
  console.log("outer");
}
console.log("end");
if (typeof f !== "undefined") {
  const q = f(() => { throw new Error("t"); });
  console.log(typeof q);
}
`),
  neverRow("AGV-44 process.emitWarning's refusals stay with their own try, where only the crossing makes a function value that throws", TAKES_ANY, `const bad: any = JSON.parse("1");
const o = { m(n: number): number { return n + 1; } };
function warning(): void { process.emitWarning(bad); }
function type(): void { process.emitWarning("w", bad); }
function code(): void { process.emitWarning("w", "T", bad); }
for (const which of [0, 1, 2]) {
  try {
    if (which === 0) warning();
    else if (which === 1) type();
    else code();
    try { o.m(3); } catch { console.log("inner"); }
    JSON.parse("1");
    console.log("no throw");
  } catch (x) { console.log("outer", which, (x as Error).name); }
}
console.log("end");
${THROWS}`),
  neverRow("AGV-45 a WeakSet's refusal inside a function value is raised at its call, where only the crossing makes one that throws", TAKES_ANY, `const ws = new WeakSet<object>();
const bad: any = JSON.parse("1");
const o = { m(): void { ws.add(bad); } };
try {
  o.m();
  console.log("no throw");
} catch (x) { console.log("at the call", (x as Error).name); }
console.log("end");
${THROWS}`),
  neverRow("AGV-46 a WeakSet's refusal stays with its own try, where the next one calls a function that holds the use", TAKES_ANY, `const ws = new WeakSet<object>();
const bad: any = JSON.parse("1");
function add(): void { ws.add(bad); }
function use(on: boolean): void {
  if (on && typeof f !== "undefined") console.log(typeof f(1));
}
try {
  add();
  try { use(false); } catch { console.log("inner"); }
  JSON.parse("1");
  console.log("no throw");
} catch (x) { console.log("outer", (x as Error).name); }
console.log("end");
use(true);
`),
];

const LEFT_OUT: Row = {
  id: "AGV-25 a program refused with the crossing is compiled without it: every use stops by name once defined, a supported one too",
  files: {
    "g.d.ts": "declare function f(i: number): { n: number } | false;\ndeclare const pw: { cur: number[] | string };\n",
    "main.ts": `/// <reference path="./g.d.ts" />
(globalThis as unknown as Record<string, unknown>).f = (i: number): { n: number } | false => (i > 0 ? { n: i } : false);
console.log("before");
if (typeof pw !== "undefined") {
  const c = pw.cur;
  c.slice(1);
}
const r = f(1);
console.log(r === false ? "no" : r.n);
`,
  },
};

const OTHER_REFUSAL = neverRow("AGV-26 a program refused without the crossing too has only that refusal's diagnostics", "declare const pw: { at(i: number): { n: number } | false };\n", `try {
  const r = pw.at(1);
  r.toString();
} catch {}
console.log(new Proxy({ a: 1 }, {}).a);
`);

const JS_KEEPS: Row = {
  id: "AGV-27 JavaScript whose own refused statement stops with or without the crossing keeps the crossing",
  files: {
    "g.d.ts": TAKES_ANY,
    "main.js": `/// <reference path="./g.d.ts" />
globalThis.f = (i) => (i > 0 ? 5 : 6);
if (globalThis.unset) {
  console.log(new Proxy({ a: 1 }, {}).a);
}
const r = f(1);
console.log(r, f(0));
`,
  },
};

describe("ambient globals of heap types take the own-view exit", () => {
  test(CALL_PARSED.id, async () => {
    await checkFenced(scratch, CALL_PARSED, "wasm-native", "before\n", "Cannot store object into a '{ count: number; name: string }[]' slot");
  });
  test(PARSED.id, async () => {
    await checkFenced(scratch, PARSED, "wasm-native", "before\n", FENCE);
  });
  test(UNION_PARSED.id, async () => {
    await checkFenced(scratch, UNION_PARSED, "wasm-native", "before\n", FENCE);
  });
  test(OTHER_TYPE.id, async () => {
    await checkFenced(scratch, OTHER_TYPE, "wasm-native", "before\n", "Cannot store object into a '{ name: string; count: number }' slot");
  });
  for (const { row, fence } of SCALAR_STOPS) {
    test(row.id, async () => {
      await checkFenced(scratch, row, "wasm", "before\n", fence);
      await checkFenced(scratch, row, "wasm-native", "before\n", fence);
    });
  }
  test(LEFT_OUT.id, async () => {
    await checkFenced(scratch, LEFT_OUT, "wasm", "before\n", "using the ambient global 'f' here once the global object defines it");
    await checkFenced(scratch, LEFT_OUT, "wasm-native", "before\n", "using the ambient global 'f' here once the global object defines it");
  });
  test(OTHER_REFUSAL.id, async () => {
    await checkRefuses(scratch, OTHER_REFUSAL, "'new Proxy'", "toString");
    await checkRefuses(scratch, OTHER_REFUSAL, "'new Proxy'", "toString", "wasm-native");
  });
  test(AFTER.id, async () => {
    for (const backend of ["wasm", "wasm-native"] as const) await checkFenced(scratch, AFTER, backend, "1\nnumber\n", "telling a missing record key from a field holding an explicit undefined");
  });
  test("AGV-28 coverage reports what a build compiles, and no refusal only the crossing has in code nothing reaches", () => {
    const dts = "declare const pw: { at(i: number): { n: number } | false };\n";
    const report = (name: string, body: string) => {
      const dir = join(scratch, name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "g.d.ts"), dts);
      writeFileSync(join(dir, "main.ts"), `/// <reference path="./g.d.ts" />\n${body}`);
      const c = analyze(join(dir, "main.ts"), { backend: "wasm" }).coverage;
      return { refused: c.diagnostics, unreached: c.unreached?.diagnostics, stops: (c.runtimeFences ?? []).length };
    };
    const use = "try {\n  const r = pw.at(1);\n  r.toString();\n} catch {}\n";
    const reached = report("AGV-28-reached", use);
    expect([reached.refused, reached.unreached]).toEqual([[], []]);
    expect(reached.stops).toBeGreaterThan(0);
    expect(report("AGV-28-unreached", `const r = pw.at(1);\nconsole.log(typeof r);\nfunction unused(): void {\n${use}}\n`)).toEqual({ refused: [], unreached: [], stops: 0 });
  });
  test("AGV-36 a build with the crossing that fails after the lowering is built again without it, and no other is", async () => {
    const ok: CompileResult = { ok: true, binaryPath: "p", cPath: "p", backend: "wasm" };
    const refused: CompileResult = { ok: false, diagnostics: [], sourceTexts: new Map() };
    /** What each build was allowed, and the outcome. */
    const run = async (crosses: boolean, first: () => CompileResult) => {
      const allowed: boolean[] = [];
      const outcome = await buildAmbientUnions(async (unions) => {
        allowed.push(unions.allowed);
        if (!unions.allowed) return ok;
        unions.crossed = crosses;
        return first();
      }).catch((e: unknown) => String(e));
      return { allowed, outcome };
    };
    const dies = (): CompileResult => {
      throw new Error("in the emitter");
    };
    expect(await run(true, () => ok)).toEqual({ allowed: [true], outcome: ok });
    expect(await run(true, () => refused)).toEqual({ allowed: [true, false], outcome: ok });
    expect(await run(true, dies)).toEqual({ allowed: [true, false], outcome: ok });
    expect(await run(false, () => refused)).toEqual({ allowed: [true], outcome: refused });
    expect(await run(false, dies)).toEqual({ allowed: [true], outcome: "Error: in the emitter" });
  });
  for (const row of [OWN, UNITS, CLASSES, CALL_CLASS, SCALARS, SCALAR_USES, SCALAR_NEVER, ...NEVER_DEFINED, JS_KEEPS, GENERIC_KEEPS, ...SETTING_KEEPS]) {
    test(row.id, async () => {
      await checkRow(scratch, row, "wasm");
      await checkRow(scratch, row, "wasm-native");
    });
  }
});
