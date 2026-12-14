/* S125-M (SEMANTICS.md S125 amendment (M)): copies census item 8 showed
 * no program can observe. Part B: GH #118's fresh-result rule (a copy of a
 * value nothing else holds once the call returns) reaches a call through a
 * `const` binding of an arrow or function expression, which can only ever
 * run that one function (width-fresh-callee.ts). Every binding that could
 * hold another function at the call, and every function that hands out an
 * array something else still holds, keeps the copy's refusal by name.
 * Part A: an array literal at the head of a `const` for-of, holding the
 * dynamic arrays a boxed typed function was passed, is built as the island
 * array Node builds (dyn-arm-forof.ts), under a plain or destructuring
 * binding; a typed or nested element (also a typed operand of `?:`, `??`
 * or `||`), a spread, a held literal and a `let` binding keep the
 * elements' refusal.
 * Part C: a JavaScript object literal's method answering a dynamic value
 * (Playweft stdlib.js:796's `Object.freeze` of a fresh literal) answers
 * that value itself, frozen as in Node (dyn-arm-method.ts); the result
 * stored in an array, a typed Map's value or a literal's field the program
 * writes through, and an async method, keep the copy's refusal; a
 * receiver that is either of two literals whose methods differ stops by
 * name where the call runs.
 * Amendment (P): GH #118's fresh-result rule also takes a return that is
 * a union of fresh values, scalars and units (`i === 0 ? null : … : {…}`),
 * and a narrowing test of the binding (its arm, a unit or a scalar) is no
 * use that could tell its copy from the original (Playweft mesh.ts:208's
 * shape, with a program function in place of the host call).
 * Each row runs against Node on both lanes. */
import { defineRows } from "./u3u4-rows.js";

/** The width copy's refusal (S125 (b)), whose type is written elsewhere. */
const COPY = /SC1090 a '\[number, number, number\]' value where 'number\[\]' is expected: the slot would hold a COPY where JavaScript shares the object, and the program writes to values of the slot's type.*SEMANTICS\.md S125/;

/** The iterated conditional of coin-rush physics.ts:68, `call` standing for
 * the tuple-returning call under test. */
const enc = (call: string): string => `function enc(overlap: boolean): number[] {
  const out: number[] = [];
  for (const v of overlap ? [0, 0, 0] : ${call}) out.push(v);
  return out;
}`;

defineRows("S125-M (B): a const arrow's fresh result", [
  { id: "S125-M-B01 a module-level const arrow answering a fresh tuple: the conditional's copy is exact (physics.ts:68)", entry: "main.ts",
    src: `type V3 = [number, number, number];
const vec3 = (q: Record<string, unknown>, k: string): V3 => {
  const v = (q[k] as number[] | undefined) ?? [];
  return [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN];
};
function enc(q: Record<string, unknown>, overlap: boolean): number[] {
  const out: number[] = [];
  for (const v of overlap ? [0, 0, 0] : vec3(q, "dir")) out.push(v);
  return out;
}
const scratch: number[] = [0, 0];
scratch[1] = 4;
console.log(enc({ dir: [1, 2, 3] }, false), enc({}, true), scratch);` },
  { id: "S125-M-B02 a local const arrow capturing a parameter, and a const function expression filling a local it returns", entry: "main.ts",
    src: `type V3 = [number, number, number];
const fill = function (n: number): V3 {
  const t: V3 = [0, 0, 0];
  t[2] = n;
  return t;
};
function enc(q: number[], overlap: boolean): number[] {
  const out: number[] = [];
  const at = (i: number): V3 => [q[i] ?? 0, q[i + 1] ?? 0, q[i + 2] ?? 0];
  for (const v of overlap ? [0, 0, 0] : at(1)) out.push(v);
  for (const v of overlap ? [9] : fill(out.length)) out.push(v);
  return out;
}
const xs = [5, 6, 7, 8];
xs.push(9);
const c: number[] = Math.random() < 2 ? fill(4) : [1];
c.push(1);
console.log(enc(xs, false), enc(xs, true), c, fill(4));` },
  { id: "S125-M-B03 a let arrow, never reassigned, keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
let mk = (): V3 => [1, 2, 3];
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B04 a let arrow reassigned to one answering a shared tuple keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const shared: V3 = [1, 2, 3];
let mk = (): V3 => [1, 2, 3];
if (Math.random() < 2) mk = (): V3 => shared;
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
  { id: "S125-M-B05 a const arrow answering a module-level tuple keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const shared: V3 = [1, 2, 3];
const mk = (): V3 => shared;
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), shared);` },
  { id: "S125-M-B06 a const arrow answering a tuple it captured from its enclosing function keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
function run(): void {
  const held: V3 = [1, 2, 3];
  const mk = (): V3 => held;
  const out: number[] = [];
  for (const v of Math.random() > 2 ? [0, 0, 0] : mk()) out.push(v);
  held[1] = 7;
  console.log(out, held);
}
run();
const scratch: number[] = [0];
scratch[0] = 4;` },
  { id: "S125-M-B07 a const arrow that keeps the tuple it returns (stored in a module array) keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const kept: V3[] = [];
const mk = (): V3 => {
  const r: V3 = [1, 2, 3];
  kept.push(r);
  return r;
};
${enc("mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), kept);` },
  { id: "S125-M-B08 an exported let arrow another module replaces keeps the copy's refusal", entry: "main.ts", refused: COPY,
    files: {
      "mk.ts": `export type V3 = [number, number, number];
export let mk = (): V3 => [1, 2, 3];
export function setMk(f: () => V3): void { mk = f; }`,
      "other.ts": `import { setMk, type V3 } from "./mk.ts";
export const shared: V3 = [4, 5, 6];
setMk(() => shared);`,
    },
    src: `import { mk } from "./mk.ts";
import { shared } from "./other.ts";
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
  { id: "S125-M-B09 an arrow held in a record field keeps the copy's refusal", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
const o = { mk: (): V3 => [1, 2, 3] };
${enc("o.mk()")}
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B10 a module-level const arrow called from a function that runs before its declaration keeps the copy's refusal (Node: the early call throws a ReferenceError, a later one succeeds)", entry: "main.ts", refused: COPY,
    src: `type V3 = [number, number, number];
${enc("vec3()")}
try {
  enc(false);
} catch (e) {
  console.log((e as Error).name);
}
const vec3 = (): V3 => [1, 2, 3];
const scratch: number[] = [0];
scratch[0] = 4;
console.log(enc(false), scratch);` },
  { id: "S125-M-B11 a const arrow answering a module-level tuple, imported through a re-export, keeps the copy's refusal", entry: "main.ts", refused: COPY,
    files: {
      "mk.ts": `export type V3 = [number, number, number];
export const shared: V3 = [1, 2, 3];
export const mk = (): V3 => shared;`,
      "re.ts": `export { mk } from "./mk.ts";`,
    },
    src: `import { mk } from "./re.ts";
import { shared } from "./mk.ts";
${enc("mk()")}
const r = enc(false);
shared[0] = 9;
console.log(r, shared);` },
]);

/** S125 (c)'s refusal of a dynamic value's judged copy into `number[]`. */
const DYN = /SC1090 a dynamic \('unknown', 'any' or 'object'\) value checked into 'number\[\]': it would be a COPY where JavaScript shares the object.*SEMANTICS\.md S125/;

/** A typed function dynamic code calls (its `number[]` parameters are
 * dynamic values on the arm), as in Playweft bridge.ts:60; `body` is its
 * body, `tail` the program after it. The program writes dynamic values. */
const reg = (body: string, tail = ""): string => `const G = globalThis as any;
G.reg = (name: string, reads: number[], writes: number[], contacts?: number[]): number => {
${body}
};
const box: any = { ids: [1, 2] };
box.ids.push(5);
${tail}`;

defineRows("S125-M (A): a for-of head array literal on the dynamic arm", [
  { id: "S125-M-A01 the literal of bridge.ts:60 (dynamic params, a fresh [] and a ?? of a param and []) is the island array the loop reads", entry: "main.ts",
    src: reg(`  const decl: number[] = [0];
  for (const sec of [reads, writes, [], contacts ?? []]) {
    decl.push(sec.length);
    for (const id of sec) decl.push(id);
  }
  console.log(name, decl.join(","));
  return decl.length;`, `console.log(G.reg("a", box.ids, [3]));
console.log(G.reg("b", [], [4], [7, 8]));`) },
  { id: "S125-M-A02 writes through the loop binding reach the caller's arrays, and identity is Node's", entry: "main.ts",
    src: reg(`  let n = 0;
  for (const sec of [reads, writes, [9]]) {
    sec.push(n++);
    sec[0] = sec[0]! * 10;
    console.log(sec === reads, sec === writes, sec === box.ids, sec.length);
  }
  return n;`, `const w: any = [4];
console.log(G.reg("a", box.ids, w), box.ids, w);`) },
  { id: "S125-M-A03 break, continue and return out of the loop", entry: "main.ts",
    src: reg(`  let seen = 0;
  for (const sec of [reads, writes, contacts ?? []]) {
    if (sec.length === 0) continue;
    if (sec[0] === 99) break;
    for (const id of sec) {
      if (id < 0) return -seen;
      seen += id;
    }
  }
  console.log(name, seen);
  return seen;`, `console.log(G.reg("a", box.ids, [], [3]));
console.log(G.reg("b", box.ids, [99], [3]));
console.log(G.reg("c", [], [1, -1], [3]));`) },
  { id: "S125-M-A04 the loop binding escaping into dynamic storage is the caller's array itself", entry: "main.ts",
    src: reg(`  G.kept = [];
  for (const sec of [reads, writes]) G.kept.push(sec);
  return G.kept.length;`, `const w: any = [4];
console.log(G.reg("a", box.ids, w));
G.kept[0].push(6);
console.log(G.kept[0] === box.ids, G.kept[1] === w, box.ids);`) },
  { id: "S125-M-A05 the loop binding escaping into a typed number[][] keeps the copy's refusal (J4)", entry: "main.ts", refused: DYN,
    src: reg(`  const kept: number[][] = [];
  for (const sec of [reads, writes]) kept.push(sec);
  kept[0]!.push(6);
  return kept.length;`, `console.log(G.reg("a", box.ids, [3]), box.ids);`) },
  { id: "S125-M-A06 a literal mixing a typed array binding with the dynamic ones keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  const own: number[] = [7];
  own.push(8);
  for (const sec of [reads, own]) sec.push(0);
  console.log(own);
  return own.length;`, `console.log(G.reg("a", box.ids, [3]), box.ids);`) },
  { id: "S125-M-A07 a dynamic value in a literal nested in the head keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  let n = 0;
  for (const pair of [[reads, writes]]) for (const sec of pair) n += sec.length;
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A08 a head literal with a spread keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  const more: number[][] = [[1]];
  more[0]!.push(2);
  let n = 0;
  for (const sec of [...more, reads]) n += sec.length;
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A09 a held literal (bound, then iterated) keeps the copy's refusal (J4)", entry: "main.ts", refused: DYN,
    src: reg(`  const all = [reads, writes];
  G.all = all;
  let n = 0;
  for (const sec of all) n += sec.length;
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A10 a let loop binding keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  let n = 0;
  for (let sec of [reads, writes]) { n += sec.length; sec = []; }
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A11 the head literal spread into another literal keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  let n = 0;
  for (const sec of [...[reads, writes]]) n += sec.length;
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A12 a typed array binding as a branch of a conditional element keeps the copy's refusal", entry: "main.ts", refused: DYN,
    src: reg(`  const own: number[] = [7];
  own.push(8);
  for (const sec of [reads, name === "a" ? own : writes]) { sec.push(0); console.log(sec === own); }
  console.log(own);
  return own.length;`, `console.log(G.reg("a", box.ids, [3]), box.ids);`) },
  { id: "S125-M-A13 an array-destructuring loop binding reads the caller's arrays", entry: "main.ts",
    src: reg(`  let n = 0;
  for (const [first, second] of [reads, writes, contacts ?? []]) {
    console.log(first, second);
    n += (first ?? 0) + (second ?? 0);
  }
  return n;`, `console.log(G.reg("a", box.ids, [3], [7, 8]));
console.log(G.reg("b", [], [4]));`) },
  { id: "S125-M-A14 an object-destructuring loop binding reads the caller's arrays", entry: "main.ts",
    src: reg(`  let n = 0;
  for (const { length } of [reads, writes, []]) {
    console.log(length);
    n += length;
  }
  return n;`, `console.log(G.reg("a", box.ids, [3]));`) },
  { id: "S125-M-A15 a typed array binding as the left operand of ?? keeps the copy's refusal (when set, it is the element itself)", entry: "main.ts", refused: DYN,
    src: reg(`  const own: number[] | undefined = name === "a" ? [7] : undefined;
  for (const sec of [reads, own ?? writes]) { sec.push(0); console.log(sec === own, sec === writes); }
  console.log(own);
  return reads.length;`, `const w: any = [4];
console.log(G.reg("a", box.ids, w), box.ids, w);
console.log(G.reg("b", box.ids, w), box.ids, w);`) },
  { id: "S125-M-A16 a typed array binding as the left operand of || keeps the copy's refusal (when set, it is the element itself)", entry: "main.ts", refused: DYN,
    src: reg(`  const own: number[] | undefined = name === "a" ? [7] : undefined;
  for (const sec of [reads, own || writes]) { sec.push(0); console.log(sec === own, sec === writes); }
  console.log(own);
  return reads.length;`, `const w: any = [4];
console.log(G.reg("a", box.ids, w), box.ids, w);
console.log(G.reg("b", box.ids, w), box.ids, w);`) },
]);

/** The record copy's refusal (S125 (c)) of a frozen result
 * `{ t, distance, point, offset }`. */
const HIT = /SC1090 a dynamic \('unknown', 'any' or 'object'\) value checked into '\{ distance: number; offset: number; point: number\[\]; t: number \}': it would be a COPY where JavaScript shares the object.*SEMANTICS\.md S125/;

/** Playweft stdlib.js:796: an object literal's method answering
 * `Object.freeze` of a fresh literal built from a host tuple. `method` is
 * the method's source (named `closest`), `extra` goes before the literal. */
const curve = (method: string, tail: string, extra = ""): string => `"use strict";
/** @returns {[number, number, number, number, number, number] | undefined} */
function closestRaw(x) { return x > 0 ? [x, x * 2, x + 1, x + 2, x + 3, x / 4] : undefined; }
${extra}const curve = {
  ${method}
};
${tail}`;
const FROZEN = `closest(point) {
    const c = closestRaw(point[0]);
    if (!c) throw new Error("no curve");
    return Object.freeze({ t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] });
  },`;

defineRows("S125-M (C): a JavaScript literal method's dynamic result", [
  { id: "S125-M-C01 the frozen result is the object itself: frozen, a shallow freeze, a strict write throws (stdlib.js:796)", entry: "main.js",
    src: curve(FROZEN, `const r = curve.closest([1, 0, 0]);
console.log(r.t, r.distance, r.point, r.offset, Object.isFrozen(r), Object.isFrozen(r.point));
r.point[0] = 42;
try { r.t = 5; } catch (e) { console.log(e instanceof TypeError, e.message); }
try { r.more = 1; } catch (e) { console.log(e instanceof TypeError, e.message); }
console.log(r.t, r.point, "more" in r);
const scratch = [1];
scratch.push(r.t);
console.log(scratch);`) },
  { id: "S125-M-C02 a fresh result per call; a shared frozen object is the same object every call", entry: "main.js",
    src: curve(`${FROZEN}
  origin() { return ORIGIN; },`, `const a = curve.closest([2, 0, 0]);
const b = curve.closest([2, 0, 0]);
console.log(a === b, a.point === b.point, JSON.stringify(a));
const o1 = curve.origin();
const o2 = curve.origin();
o1.point[1] = 9;
console.log(o1 === o2, o1 === ORIGIN, Object.isFrozen(o2), ORIGIN.point);
try { o2.offset = 1; } catch (e) { console.log(e.constructor.name, ORIGIN.offset); }`, `const ORIGIN = Object.freeze({ t: 0, distance: 0, point: [0, 0, 0], offset: 0 });
`) },
  { id: "S125-M-C03 a typed fresh return beside the frozen one, and a typed parameter writing through the result", entry: "main.js",
    src: curve(`closest(point) {
    const c = closestRaw(point[0]);
    if (!c) return { t: -1, distance: 0, point: [0, 0, 0], offset: 0 };
    return Object.freeze({ t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] });
  },`, `/** @param {{ t: number, distance: number, point: number[], offset: number }} hit */
function nudge(hit) { hit.point[0] = hit.point[0] + 1; return hit.point[0]; }
const a = curve.closest([1, 0, 0]);
const b = curve.closest([-1, 0, 0]);
b.t = 7;
console.log(Object.isFrozen(a), Object.isFrozen(b), b.t, b.distance);
console.log(nudge(a), a.point, nudge(b), b.point);`) },
  { id: "S125-M-C04 a method answering a plain fresh literal keeps its typed result", entry: "main.js",
    src: curve(`closest(point) {
    const c = closestRaw(point[0]);
    if (!c) throw new Error("no curve");
    return { t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] };
  },`, `const r = curve.closest([1, 0, 0]);
r.t = 8;
r.point.push(1);
console.log(r.t, r.point);`) },
  { id: "S125-M-C05 the TypeScript form keeps its typed result", entry: "main.ts",
    src: `type Raw = [number, number, number, number, number, number];
function closestRaw(x: number): Raw | undefined { return x > 0 ? [x, 1, 2, 3, 4, 5] : undefined; }
const curve = {
  closest(point: number[]) {
    const c = closestRaw(point[0] ?? 0);
    if (!c) throw new Error("no curve");
    return Object.freeze({ t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] });
  },
};
const r = curve.closest([1, 0, 0]);
r.point[0] = 42;
console.log(r.t, r.distance, r.point, r.offset);` },
  { id: "S125-M-C06 the frozen result pushed into an array the program writes through keeps the copy's refusal (J4)", entry: "main.js", refused: HIT,
    src: curve(FROZEN, `const hits = [curve.closest([1, 0, 0])];
hits.push(curve.closest([2, 0, 0]));
hits[0].point[0] = 7;
console.log(hits.length, hits[0].point);`) },
  { id: "S125-M-C07 the frozen result stored as a typed Map's value keeps the copy's refusal (J4)", entry: "main.js", refused: HIT,
    src: curve(FROZEN, `/** @type {Map<string, { t: number, distance: number, point: number[], offset: number }>} */
const seen = new Map();
const r = curve.closest([1, 0, 0]);
seen.set("a", r);
seen.get("a").point[0] = 9;
console.log(r.point, seen.get("a") === r);`) },
  { id: "S125-M-C08 the frozen result held in an object literal's field and written through it refuses by name (J4)", entry: "main.js",
    refused: /SC1090 a '\{ distance: number; offset: number; point: number\[\]; t: number \}' value converted to a dynamic \('unknown', 'any' or 'object'\) value: it would be a COPY where JavaScript shares the object.*SEMANTICS\.md S125/,
    src: curve(FROZEN, `const r = curve.closest([1, 0, 0]);
const holder = { hit: r };
holder.hit.point[0] = 7;
console.log(r.point);`) },
  { id: "S125-M-C09 an async method keeps the copy's refusal", entry: "main.js", refused: HIT,
    src: curve(`async closest(point) {
    const c = closestRaw(point[0]);
    if (!c) throw new Error("no curve");
    return Object.freeze({ t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] });
  },`, `curve.closest([1, 0, 0]).then((r) => {
  r.point[0] = 3;
  console.log(r.t, r.point, Object.isFrozen(r));
});`) },
  { id: "S125-M-C10 a call through either of two literals whose methods differ stops by name where it runs", entry: "main.js",
    fence: { text: /method calls like 'pick\.closest'/, stdout: "" },
    src: curve(FROZEN, `const plain = {
  closest(point) { return { t: point[0], distance: 0, point: [1, 2, 3], offset: 0 }; },
};
const pick = process.argv.length > 99 ? plain : curve;
const r = pick.closest([1, 0, 0]);
r.point[0] = 5;
console.log(r.t, r.point);`) },
  { id: "S125-M-C11 a literal whose method reads this is the dynamic object: its result, held in a field and written through it, is shared", entry: "main.js",
    src: curve(`scale: 10,
  closest(point) {
    const c = closestRaw(point[0]);
    if (!c) throw new Error("no curve");
    return Object.freeze({ t: c[0], distance: c[1] * this.scale, point: [c[2], c[3], c[4]], offset: c[5] });
  },`, `const r = curve.closest([1, 0, 0]);
const holder = { hit: r };
holder.hit.point[0] = 7;
holder.hit.point[holder.hit.point.length] = 8;
console.log(r.point, r.distance, holder.hit === r, Object.isFrozen(r));`) },
  { id: "S125-M-C12 a method answering a module-level object answers that object at every call, frozen or not", entry: "main.js",
    src: `"use strict";
const shared = { a: 1, p: [0] };
const sealed = Object.freeze({ a: 2, p: [0] });
const o = {
  get() { return shared; },
  frozen() { return sealed; },
};
const x = o.get();
x.p[0] = 5;
x.a = 3;
console.log(o.get() === o.get(), x === shared, shared);
const y = o.frozen();
y.p.push(1);
console.log(y === o.frozen(), y === sealed, Object.isFrozen(y), sealed);` },
]);


/** The record copy's refusal (S125 (b)) the amendment (P) rows keep. */
const REC = /SC1090 a '\{ normals: number\[\]; positions: number\[\] \}' value where '\{ normals: number\[\] \| undefined; positions: number\[\] \}' is expected: the slot would hold a COPY where JavaScript shares the object.*SEMANTICS\.md S125/;

/** A program function answering a record, null or "model" (mesh.ts:208's
 * `meshRead` shape), `take` writing through the wider slot it is copied
 * into, and `body` the caller under test. */
const meshRead = (ret: string, body: string): string => `interface R { positions: number[]; normals?: number[] }
type Found = { positions: number[]; normals: number[] };
const take = (r: R): number => { r.normals = undefined; return r.positions.length + (r.normals === undefined ? 10 : 0); };
${ret}
${body}`;

defineRows("S125-M (P): a fresh result beside scalar and unit arms", [
  { id: "S125-P01 a const arrow answering null, \"model\" or a fresh record; the caller narrows, then copies (mesh.ts:208)", entry: "main.ts",
    src: meshRead(`const read = (i: number): Found | null | "model" => i === 0 ? null : i === 1 ? "model" : { positions: [i, i], normals: [1] };`,
      `const c = (i: number): number => { const found = read(i); if (found === null || found === "model") return 0; return take(found); };
console.log(c(0), c(1), c(2));`) },
  { id: "S125-P02 a function declaration with statement returns; truthiness and typeof narrowing; the scalar arm returned", entry: "main.ts",
    src: meshRead(`function read(i: number): Found | null | "model" {
  if (i === 0) return null;
  if (i === 1) return "model";
  return { positions: [i], normals: [i, i] };
}`, `function c(i: number): number {
  const found = read(i);
  if (!found || typeof found === "string") return -1;
  return take(found);
}
const d = (i: number): string => { const found = read(i); if (found !== null && found !== "model") return "n" + take(found); return found === null ? "null" : found; };
console.log(c(0), c(1), c(3), d(0), d(1), d(4));`) },
  { id: "S125-P03 a narrowing test after the copy cannot see it either", entry: "main.ts",
    src: meshRead(`const read = (i: number): Found | null | "model" => i === 0 ? null : i === 1 ? "model" : { positions: [i], normals: [] };`,
      `const c = (i: number): string => { const found = read(i); const n = found === null || found === "model" ? -1 : take(found); return n + ":" + (found === null) + (found !== "model") + !found; };
console.log(c(0), c(1), c(2));`) },
  { id: "S125-P04 the narrowed binding read after the copy keeps the copy's refusal (the read would show the write missing)", entry: "main.ts", refused: REC,
    src: meshRead(`const read = (i: number): Found | null | "model" => i === 0 ? null : i === 1 ? "model" : { positions: [i], normals: [1] };`,
      `const c = (i: number): number => { const found = read(i); if (found === null || found === "model") return 0; take(found); return found.normals.length; };
console.log(c(2));`) },
  { id: "S125-P05 a return arm the function shares (a module-level record) keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`const shared: Found = { positions: [7], normals: [7] };
const read = (i: number): Found | null | "model" => i === 0 ? null : i === 1 ? shared : { positions: [i], normals: [1] };`,
      `const c = (i: number): number => { const found = read(i); if (found === null || found === "model") return 0; return take(found); };
console.log(c(1), shared.normals, c(2));`) },
  { id: "S125-P06 an identity compare with another record keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`const other: Found = { positions: [7], normals: [7] };
const read = (i: number): Found | null | "model" => i === 0 ? null : i === 1 ? "model" : { positions: [i], normals: [1] };`,
      `const c = (i: number): number => { const found = read(i); if (found === null || found === "model" || found === other) return 0; return take(found); };
console.log(c(2), other.normals);`) },
  { id: "S125-P07 a read of a field the record arms share (unionDisc) after the copy keeps the copy's refusal (review of PR 3)", entry: "main.ts", refused: REC,
    src: meshRead(`type Other = { positions: number[]; normals: number[]; tag: string };
const read = (i: number): Found | Other => i === 0 ? { positions: [0], normals: [0], tag: "o" } : { positions: [i], normals: [1] };`,
      `const c = (i: number): string => { const found = read(i); const n = "tag" in found ? 0 : take(found); return n + ":" + found.normals; };
console.log(c(1));`) },
  { id: "S125-P08 an `in` test after the copy (a record arm's tag test, which reads keys) keeps the copy's refusal (review of PR 3)", entry: "main.ts",
    refused: /SC1090 a '\{ positions: number\[\] \}' value where '\{ positions: number\[\]; tag: string \| undefined \}' is expected: the slot would hold a COPY where JavaScript shares the object.*SEMANTICS\.md S125/,
    src: `interface R { positions: number[]; tag?: string }
type Found = { positions: number[] };
type Other = { positions: number[]; tag: string };
const take = (r: R): number => { r.tag = "x"; return 1; };
const read = (i: number): Found | Other => i === 0 ? { positions: [0], tag: "o" } : { positions: [i] };
const c = (i: number): string => { const found = read(i); const n = "tag" in found ? 0 : take(found); return n + ":" + ("tag" in found); };
console.log(c(1));` },
  { id: "S125-P09 the copy inside a loop its binding's declaration is outside of keeps the copy's refusal (it would copy one original twice)", entry: "main.ts", refused: REC,
    src: meshRead(`function read(i: number): Found | null | "model" { if (i === 0) return null; if (i === 1) return "model"; return { positions: [i], normals: [1] }; }`,
      `function main(): void {
  const found = read(5);
  if (!found || typeof found === "string") return;
  for (let k = 0; k < 2; k++) console.log(take(found));
}
main();`) },
  { id: "S125-P10 a module-level binding copied in a function called twice keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(i: number): Found | null | "model" { if (i === 0) return null; if (i === 1) return "model"; return { positions: [i], normals: [1] }; }`,
      `const found = read(5);
function go(): void { if (!found || typeof found === "string") return; console.log(take(found)); }
go(); go();`) },
  { id: "S125-P11 a plain fresh result copied in a loop keeps the copy's refusal (GH #118 counted the one copy site, not its runs)", entry: "main.ts", refused: REC,
    src: meshRead(`function read(): Found { return { positions: [1], normals: [1] }; }`,
      `function main(): void {
  const found = read();
  for (let k = 0; k < 2; k++) console.log(take(found));
}
main();`) },
  { id: "S125-P12 a plain fresh module-level result copied in a function called twice keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(): Found { return { positions: [1], normals: [1] }; }`,
      `const found = read();
function go(): void { console.log(take(found)); }
go(); go();`) },
  { id: "S125-P13 a binding declared inside the loop, copied once per iteration, shares as Node does", entry: "main.ts",
    src: meshRead(`function read(i: number): Found | null | "model" { if (i === 0) return null; if (i === 1) return "model"; return { positions: [i, i], normals: [1] }; }`,
      `const out: number[] = [];
for (let k = 0; k < 4; k++) {
  const found = read(k);
  if (!found || typeof found === "string") { out.push(-1); continue; }
  out.push(take(found));
}
console.log(out.join(" "));`) },
  { id: "S125-P14 an assignment only some loop passes run (`if (k === 0) found = read()`) keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(): Found { return { positions: [1], normals: [1] }; }`,
      `function main(): void {
  let found!: Found;
  for (let k = 0; k < 2; k++) { if (k === 0) found = read(); console.log(take(found)); }
}
main();`) },
  { id: "S125-P15 a 'var' declared inside an 'if' and copied after it keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(): Found { return { positions: [1], normals: [1] }; }`,
      `function main(): void {
  for (let k = 0; k < 2; k++) {
    if (k === 0) { var found = read(); }
    console.log(take(found!));
  }
}
main();`) },
  { id: "S125-P16 a module-level binding a function assigns, re-entered by a recursive call before the copy, keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(i: number): Found | null | "model" { if (i === 0) return null; if (i === 1) return "model"; return { positions: [i], normals: [i, i] }; }`,
      `let found: Found | null | "model";
function c(i: number, deep: boolean): string {
  found = read(i);
  const inner = deep ? c(i, false) : "";
  if (!found || typeof found === "string") return "x";
  return inner + take(found);
}
console.log(c(3, true));`) },
  { id: "S125-P17 a binding a nested function captures and assigns, re-entered by a recursive call before the copy, keeps the copy's refusal", entry: "main.ts", refused: REC,
    src: meshRead(`function read(i: number): Found | null | "model" { if (i === 0) return null; if (i === 1) return "model"; return { positions: [i], normals: [i, i] }; }`,
      `function outer(): string {
  let found: Found | null | "model";
  function c(i: number, deep: boolean): string {
    found = read(i);
    const inner = deep ? c(i, false) : "";
    if (!found || typeof found === "string") return "x";
    return inner + take(found);
  }
  return c(3, true);
}
console.log(outer());`) },
]);
