/* A tuple's length is a constant only where no array shares the tuple
 * (SEMANTICS.md S164; frontend tuple-length.ts, tuple-length-settle.ts):
 * every place that treats a literal specially (folds it, moves it, drops
 * it, reads it late) with a length that a call changes in between,
 * compared with Node on the wasm and wasm-native lanes (u3u4-rows.ts). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** One object under both types, a list, and calls that change its length. */
const SHARED = `const t: [number, number] = [1, 2];
const a: number[] = t;
const l: number[] = [0];
const push = (v = 9): number => { a.push(v); return v; };
const pop = (): number | undefined => a.pop();
`;
const ts = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};`, ...more });
const shared = (id: string, src: string, more: Partial<Row> = {}): Row => ts(id, SHARED + src, more);
const stops = (id: string, src: string, text: RegExp, stdout = ""): Row => shared(id, src, { fence: { text, stdout } });
const WHOLE = /reading a whole tuple of 2 elements whose length an array alias changed .*S164/;

const LITERAL: Row[] = [
  ts("L01 the negated length of a tuple held as an array", `const NAMES = ["a", "b", "c"] as const;
const L: readonly string[] = NAMES;
console.log(L.slice(-NAMES.length), -NAMES.length);`),
  ts("L02 the length of a result an array view opened", `declare function get(): [number, number];
(globalThis as any).get = (): [number, number] => [1, 2];
const l: number[] = [4];
const an: any = l;
console.log(an.length);
const t = get();
console.log(t.length, -t.length);`),
  shared("L03 BigInt of a length read earlier and of one read now", `a.push(3);
const n = t.length;
console.log(BigInt(n), BigInt(t.length) + 1n);`),
  shared("L04 BigInt of the length as the only later read", `a.push(3);
console.log(BigInt(t.length));`),
  shared("L05 negated bigints, a bigint radix", `a.push(3);
console.log(-BigInt(t.length), ~BigInt(t.length), BigInt(-t.length), -(-t.length), 255n.toString(t.length));`),
  shared("L06 a radix that changes in a loop, ten included", `console.log((255n).toString(t.length), push(), (255n).toString(t.length));
for (let i = 0; i < 7; i++) push();
console.log(t.length, (255n).toString(t.length));`),
  shared("L07 the negated length of an emptied array is -0", `a.length = 0;
console.log(-t.length, Object.is(-t.length, -0), 1 / -t.length, BigInt(-t.length), "ab"[-t.length]);`),
  shared("L08 a length as both bounds of a slice", `console.log(t.slice(0, t.length));
console.log(a.slice(t.length - 1, push()), a.slice(-t.length, t.length));`),
  shared("L09 a length as a string position and an index", `console.log("abcdef".substring(t.length, push(5)), "abcdef".charCodeAt(t.length), "abcdef"[t.length], push(), "abcdef"[t.length]);`),
  shared("L10 a string indexed by the length", `const s = "abcdef";
console.log(s[t.length], a.push(3), s[t.length], s[-t.length]);`),
  shared("L11 a length as a case and as the value switched on", `switch (t.length as number) { case push(2): console.log("two"); break; case 3: console.log("three"); break; default: console.log("d"); } switch (3 as number) { case t.length: console.log("len"); break; default: console.log("no"); }`),
  shared("L12 a length compared with its type's number", `if (t.length === 2) { console.log("two"); } push();
const isTwo = (t.length as number) === 2;
console.log(isTwo, t.length !== 2, 2 === t.length);`),
  shared("L13 the length of a call's result: the call still runs", `function f() { console.log("f"); return t; } console.log(f().length, -f().length, a.push(1), f().length, BigInt(f().length));`),
];

const ORDER: Row[] = [
  shared("L14 console.log", `console.log(l, t.length, a.push(3));`),
  shared("L15 util.format", `import { format } from "node:util";
console.log(format("%j %d %d", l, t.length, a.push(3)));`),
  shared("L16 String.raw and console.error", `console.log(String.raw\`\${l} \${t.length} \${a.push(3)}\`);
console.log(String.raw\`\${l} \${t.length} \${a.push(3)}\`);
console.error(l, t.length, a.push(3));`),
  shared("L17 the arguments of slice", `const u: [number, number, number, number] = [5, 6, 7, 8];
const p = () => { a.push(9); return 4; };
console.log(u.slice(t.length, p()));`),
  shared("L18 Math.max with a dynamic argument", `const d: any = JSON.parse("1");
console.log(Math.max(d, t.length, a.push(3) - 3));`),
  shared("L19 Math.max: the conversion runs after every length was read", `const d: any = { valueOf() { a.push(9); return 0; } };
console.log(Math.max(d, t.length), Math.max(d, -t.length), Math.max(t.length, d, t.length));`),
  shared("L20 Math.max and Math.min, lengths on both sides of the conversion", `const d: any = { valueOf() { a.push(9); return 0; } };
console.log(Math.max(t.length, d, l.length, t.length), t.length, Math.min(d, t.length, d));`),
  shared("L21 Math.max: a call that answers the converted value", `const d: any = { valueOf() { a.push(1); return 1; } };
const f = () => { a.push(2); return d; };
console.log(Math.max(f(), t.length), Math.max(t.length, f(), t.length, 3), t.length, Math.max("4" as any, t.length, push()));`),
  shared("L22 rest and negated arguments", `const f = (...x: number[]) => x.join();
console.log(f(t.length, push(), t.length), f(-t.length, pop()!, -t.length));`),
  shared("L23 the tuple variable is assigned between the arguments", `let u: [number, number] = t;
const other: [number, number] = [5, 6];
const f = (x: number, y: number, z: number) => console.log(x, y, z);
a.push(3);
f(u.length, (u = other, 0), u.length);`),
  shared("L24 an array literal", `const r = [t.length, push(), t.length, pop(), t.length];
console.log(r);`),
  shared("L25 an object literal", `const o = { a: t.length, b: push(), c: t.length, d: -t.length };
console.log(o);`),
  shared("L26 a dynamic concatenation", `const d: any = { toString() { a.push(1); return "d"; } };
console.log(\`\${d}\${t.length}\`, d + t.length, String(d) + t.length, t.length + d);`),
  shared("L27 dynamic arithmetic", `const d: any = { valueOf() { a.push(1); return 1; } };
console.log(d + t.length, d * t.length, t.length * d, t.length - d - t.length, t.length < d);`),
  shared("L28 a call's arguments", `const f = (x: number, y: number) => x * 10 + y;
console.log(f(t.length, push()), f(push(), t.length));`),
  shared("L29 Map and Set entries", `const m = new Map<number, string>([[t.length, "a"], [push(), "b"], [t.length, "c"]]);
console.log(m, m.get(t.length));
const s = new Set([t.length, push(), t.length]);
console.log(s, s.has(t.length));`),
  shared("L30 setTimeout's arguments", `setTimeout((...x: number[]) => console.log(x), t.length, t.length, a.push(3), t.length);`),
  shared("L31 hasOwnProperty and Reflect.get", `const r: Record<string, number> = { "2": 1, "3": 1 };
a.push(1);
console.log(r.hasOwnProperty(t.length), l.hasOwnProperty(t.length), Reflect.get(a, t.length - 1));`),
  shared("L32 an await between two reads", `const f = async () => { console.log(t.length, await Promise.resolve(push()), t.length); const r = t.length + (await Promise.resolve(push())) + t.length; console.log(r, -t.length); };
f();`),
  shared("L33 default parameters", `const f = (n: number = t.length, m: number = push(), k: number = -t.length) => [n, m, k];
console.log(f(), f(undefined, 1), f(1, 2, 3), f(t.length, push(), t.length));`),
  shared("L34 a typed array over a buffer: offset, then length", `const ab = new ArrayBuffer(16);
console.log(new Uint8Array(ab, t.length, push(4)).length, new Uint8Array(ab, t.length).length, new DataView(ab, t.length, push(3)).byteLength);`),
  shared("L35 splice, fill and the array's own length", `const a2 = [5, 4, 3, 2, 1];
a2.splice(t.length, push(1), t.length, -t.length);
console.log(a2);
a2.length = t.length;
console.log(a2);
a2.fill(t.length, push(1), t.length);
console.log(a2);`),
  shared("L36 a position read before a call that writes it", `const f = (x: number) => { a[0] = x; return x; };
console.log(t[0], f(8), t[0], t[0] + f(9) + t[0], [t[0], f(10), t[0]], { a: t[0], b: f(11), c: t[0] });`),
  shared("L37 a position as an operand", `const f = (x: number) => { a[0] = x; return x; };
console.log(Math.max(t[0], f(3), t[0]), -t[0], BigInt(t[0]), BigInt(t[0]) + BigInt(f(7)) + BigInt(t[0]), "abcdefghij"[t[0]]);`),
  shared("L38 a position beside a dynamic conversion", `const f = (x: number) => { a[0] = x; return x; };
const d: any = { valueOf() { a[0] = 50; return 0; } };
console.log(Math.max(d, t[0]), t[0]);
a[0] = 1;
console.log(Math.max(d, t[0] + 1, f(4)));`),
  shared("L39 a stream option ahead of an encoding a call answers", `import { Readable } from "node:stream";
const enc = (): "utf8" => { push(); return "utf8"; };
const r = new Readable({ highWaterMark: t.length, encoding: enc(), read() {} });
console.log(r.readableHighWaterMark, t.length);`),
  shared("L40 a Buffer's bounds beside an unproven encoding", `const e: { enc: "utf8" } = { enc: "utf8" };
const b = Buffer.from("abcdef");
const f = () => { push(); return 4; };
console.log(b.toString(e.enc, t.length, f()), b.indexOf("e", t.length, e.enc), b.toString(e.enc, t.length + 1, f() + 1));`),
  shared("L41 emit under an event name written between the arguments", `import { EventEmitter } from "node:events";
const em = new EventEmitter();
em.on("a", (...x: number[]) => console.log(x.join()));
let n: "a" = "a";
em.emit(n, t.length, push(), t.length);
em.emit(n, -t.length, ((n = "a"), push()), t.length * 2);`),
  shared("L42 reduce's first value", `const x = [1, 2].reduce((p, c) => p + c * push(1), t.length);
console.log(x, [1, 2].reduceRight((p, c) => p + c * push(1), -t.length), t.length);`),
  shared("L43 Buffer write and fill", `const d = Buffer.alloc(8);
const o: { e: "utf8" } = { e: "utf8" };
console.log(d.write("abcd", t.length, push(2), o.e), d.fill("z", t.length, push(5), o.e).toString(), d.write("q", t.length));`),
  shared("L44 the call that answers the tuple runs once each", `let c = 0;
const cnt = () => { c++; return t; };
console.log(cnt().length + push() + cnt().length, -cnt().length, BigInt(cnt().length), "abcdef"[cnt().length], c);
cnt().length;
console.log(c);`),
  { id: "L45 a surplus argument, in JavaScript", src: `/** @type {[number, number]} */
const t = [1, 2];
/** @type {number[]} */
const a = t;
function f(x) { return x; }
a.push(3);
console.log(f(t.length, t.length), a);` },
];

const PLACES: Row[] = [
  shared("L46 loop bounds, up and down", `for (let i = 0; i < t.length; i++) { if (i < 3) push(i); console.log(i, t.length); }
for (let i = t.length - 1; i >= 0; i--) { if (i === 2) pop(); console.log(a[i]); }`),
  shared("L47 while and do-while", `let n = 0;
while (n < t.length) { n++; if (n < 4) push(); } console.log(n);
do { pop(); } while (t.length > 2);
console.log(t.length, a);`),
  shared("L48 a bound read once, and a negative one", `for (let i = 0, n = t.length; i < n; i++) push();
console.log(t.length);
for (let i = -t.length; i < 0; i++) pop();
console.log(t.length, a.pop(), a);`),
  shared("L49 nested loops with continue", `const lbl = [] as number[];
outer: for (let i = 0; i < t.length; i++) { for (let j = 0; j < t.length; j++) { if (i + j === 3) continue outer; if (t.length < 4) push(j); lbl.push(i * 10 + j); } } console.log(lbl, t.length);`),
  shared("L50 bounds checks", `const at = (i: number) => (i < t.length ? a[i] : -1);
console.log(at(1), at(2), push(), at(2), at(3), pop(), at(2));
if (t.length > 2) console.log("more");
else console.log("two");`),
  shared("L51 a bounds check in an arrow and in an if", `const xs = [1, 2, 3];
const at = (i: number) => (i < t.length ? a[i] : -1);
console.log(at(2), push(), at(2), xs[t.length], xs[t.length - 1]);
if (t.length > 2 && a[2] !== undefined) console.log("ok");`),
  shared("L52 an index at and past the length", `console.log(a[t.length], push(), a[t.length], a[t.length - 1], a.at(-t.length), a[-t.length]);`),
  shared("L53 arrays spread beside the length", `const b = [0, ...a, t.length, ...a];
push();
const c = [t.length, ...a, -t.length];
console.log(b, c);
const f = (...x: number[]) => x.length;
console.log(f(...a), push(), f(...a, t.length));`),
  shared("L54 destructuring before the change, and of the array after it", `const { 0: x, 1: y } = t;
const [first, ...rest] = a;
push();
const [p, , r] = a;
console.log(x, y, first, rest, p, r, t.length);`),
  shared("L55 a rest pattern and defaults", `const [p, ...rest] = a;
push();
console.log(p, rest, t.length);
const [m = t.length, k = push(), j = t.length] = [undefined, undefined, undefined] as (number | undefined)[];
console.log(m, k, j);`),
  shared("L56 typed arrays over new ArrayBuffer(t.length)", `a.push(1);
console.log(new Uint8Array(new ArrayBuffer(t.length)).length, new DataView(new ArrayBuffer(t.length)).byteLength);`),
  shared("L57 a buffer sized by the length, before and after", `const show = (u: Uint8Array) => console.log(u.length, u.join());
show(new Uint8Array(t.length));
show(new Uint8Array(new ArrayBuffer(t.length)));
push();
show(new Uint8Array(new ArrayBuffer(t.length)));
console.log(new Uint8Array(t.length).length);`),
  shared("L58 the error of a write into an undefined array", `const q: number[][] = [];
const tr = (f: () => void) => { try { f(); } catch (e) { console.log((e as Error).message); } };
tr(() => { q[3]![t.length] = 1; });
push();
tr(() => { q[3]![t.length] = 1; });
tr(() => { q[3]![t.length] += 1; });
tr(() => { q[3]![-t.length] = 1; });`),
  shared("L59 keys of a record and of a dynamic object", `const o: { [k: number]: number } = { 1: 1 };
o[t.length] = push();
o[t.length] = push();
console.log(o);
const p2: any = {};
p2[t.length] = push();
p2["x" + t.length] = t.length;
console.log(p2);`),
  shared("L60 the error of an undefined string indexed by the length", `let s: string[] = [];
const e = s[4]!;
try { console.log(e[t.length]); } catch (x) { console.log((x as Error).message); } a.push(1);
try { console.log(e[t.length]); } catch (x) { console.log((x as Error).message); }`),
  shared("L61 the error of an undefined array indexed by the length", `const s: number[][] = [];
a.push(1);
const q = s[3]!;
try { console.log(q[t.length]); } catch (x) { console.log((x as Error).message); } const g = () => s[9]!;
try { console.log(g()[t.length]); } catch (x) { console.log((x as Error).message); }`),
  shared("L62 the same with a negated length and calls", `const q: string[] = [];
const bad = () => q[7]!;
a.push(4);
for (const g of [() => bad()[t.length], () => bad()[-t.length], () => q[7]![t.length]]) try { console.log(g()); } catch (e) { console.log((e as Error).message); }`),
  shared("L70 case tests of a switch over a union", `const f = (x: number | string | null): string => {
  switch (x) { case t.length: return "len"; case -t.length: return "neg"; case null: return "null"; default: return "?"; }
};
console.log(f(2), f(3), f(-2), f(null));
push();
console.log(f(2), f(3), f(-3), f("a"));`),
  stops("L63 spreading the grown tuple", `push();
console.log([...t]);`, WHOLE),
  stops("L64 destructuring the grown tuple", `push(); const [p, q] = t; console.log(p, q);`, WHOLE),
  stops("L65 Object.isExtensible of a grown tuple", `push();
console.log(Object.isExtensible(t));`, WHOLE),
  stops("L66 Object.isSealed of a grown tuple", `push();
console.log(Object.isSealed(t));`, WHOLE),
  stops("L67 Object.isFrozen of a grown tuple", `push();
console.log(Object.isFrozen(t));`, WHOLE),
  stops("L68 a typed array over a SharedArrayBuffer sized by a grown tuple", `push();
console.log(new Uint8Array(new SharedArrayBuffer(t.length)).length);`, /the byte length of new SharedArrayBuffer whose value is not .2.*S162/),
  stops("L69 a grown tuple in a union told apart by length", `const u: [number, number] | [number, number, number] = Math.random() < 2 ? t : [1, 2, 3];
push();
if (u.length === 2) console.log("two"); else console.log(u[2]);`, /a value narrowed to one member of a union holds another member/),
];

/** Tuples that stay copies of their arrays: `BigInt(t.length)` is a plain
 * literal there, and nothing that judges the copy (S125) or asks who else
 * holds the tuple sees a read of it. */
const UNREAD: Row[] = [
  ts("L80 BigInt of the length of a tuple its function returns", `function mk(): [number, number] { const t: [number, number] = [1, 2]; console.log(BigInt(t.length)); return t; }
const a: number[] | null = mk(); a!.push(3); console.log(a!.length, a);
const arrow = (): [number, string] => { const t: [number, string] = [1, "x"]; console.log(-BigInt(t.length)); return t; };
const b: (number | string)[] = arrow(); b[0] = 7; console.log(b);`),
  ts("L81 BigInt of a module tuple's length in a callback that runs after its declaration", `setTimeout(() => { console.log(BigInt(t.length), -BigInt(t.length)); }, 0);
const t: [number, number] = [1, 2];
const a: number[] | null = t; a![0] = 3; console.log(a);`),
  ts("L82 BigInt of the length of a tuple checked out of an any", `function go(d: any): void { const t: [number, number] = d; console.log(BigInt(t.length)); d[0] = 9; console.log(d); }
go([1, 2]);`),
];

/** A module tuple read before its declaration ran: Node's ReferenceError,
 * where the answer keeps no trace of the read. */
const EARLY: Row[] = [
  ts("L85 BigInt of the length", `const early = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };
const all = (): void => {
  early(() => BigInt(t.length)); early(() => -BigInt(t.length)); early(() => ~BigInt(t.length));
  early(() => BigInt(t.length).toString()); early(() => BigInt(t.length) + 1n);
};
all();
const t: [number, number] = [1, 2];
all();`),
  ts("L86 the length as a radix", `const text = (): string => 255n.toString(ten.length);
try { console.log(text()); } catch (e) { console.log((e as Error).name); }
const ten: [number, number, number, number, number, number, number, number, number, number] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
console.log(text());`),
  ts("L87 the radix is the length of a tuple that is also an array: read after the receiver", `type Ten = [number, number, number, number, number, number, number, number, number, number];
const big = (): bigint => { console.log("big"); return 255n; };
const text = (): string => big().toString(ten.length);
const last = (): string => first.toString(ten.length);
const show = async (p: Promise<bigint>): Promise<void> => {
  try { console.log((await p).toString(ten.length)); } catch (e) { console.log(String(e)); }
};
for (const f of [text, last, (): bigint => BigInt(ten.length)]) try { console.log(f()); } catch (e) { console.log(String(e)); }
void show(Promise.resolve(255n));
const first = 254n;
const ten: Ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
const xs: number[] = ten;
console.log(text(), last());
xs.push(11);
console.log(text(), last(), BigInt(ten.length));`),
  ts("L88 such a length beside another read, which leaves no trace", `type Ten = [number, number, number, number, number, number, number, number, number, number];
const big = (): bigint => { console.log("big"); return 255n; };
const both = (a: number | undefined, b: bigint | string): string => { console.log("both"); return String(a) + String(b); };
const no = [1].length > 1;
const after = (): string => both(void ten, big().toString(ten.length));
const untaken = (): string => both(void ten, no ? BigInt(ten.length) : 0n);
for (const f of [after, untaken]) try { console.log(f()); } catch (e) { console.log(String(e)); }
const ten: Ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
const xs: number[] = ten;
console.log(after(), untaken(), xs.length);`),
];

defineRows("S164 a length is no literal: negated, as a bigint, as an operand", LITERAL);
defineRows("S164 a length read before a call that changes it", ORDER);
defineRows("S164 loop bounds, bounds checks, spread, destructuring", PLACES);
defineRows("S164 a bigint made from a length that settled is no read of the tuple", UNREAD);
defineRows("S164 a module tuple read too early through a length that folds", EARLY);

/** The modules `srcs` compile to, all from one path (messages name it). */
async function wasmOf(...srcs: string[]): Promise<Buffer[]> {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-tuple-length-"));
  const out: Buffer[] = [];
  try {
    const entry = join(dir, "main.ts");
    for (const src of srcs) {
      writeFileSync(entry, `${src}\nexport {};\n`);
      const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
      if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
      out.push(readFileSync(join(dir, "p.wasm")));
    }
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("S164 a tuple no array shares", () => {
  const program = (n: string): string => `const t: [number, number] = [1, 2];
const l: number[] = [0];
const d: any = JSON.parse("1");
const f = (x: number, y: number): number => x - y;
console.log(t, -${n}, BigInt(${n}), -BigInt(${n}), "abc"[${n}], l.slice(-${n}, ${n}), (255n).toString(${n}));
console.log(l, ${n}, l.push(3), Math.max(d, ${n}, l.push(1)), f(${n}, l.push(2)), new Uint8Array(new ArrayBuffer(${n})).length);
for (let i = 0; i < ${n}; i++) l.push(${n});
switch (l.length) { case ${n}: console.log("two"); }
console.log(l, l[${n}], [${n}, l.push(4)], { n: ${n} });
class C { x = 1; }
const o: { n?: number } = l.length > 99 ? { n: 5 } : {};
const n1 = { n: ${n} as number };
console.log((${n} as unknown) instanceof C, { ...n1, ...o }, Reflect.get(l, ${n}), l.hasOwnProperty(${n}));`;
  test("its length compiles to the bytes of the number", async () => {
    const [length, number] = await wasmOf(program("t.length"), program("2"));
    expect(length!.equals(number!)).toBe(true);
  }, 120_000);
});
