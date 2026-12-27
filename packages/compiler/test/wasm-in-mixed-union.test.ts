/* GH #1104: `"k" in x` where x's declared union has a primitive arm. The
 * test answers by the arm the value really has: a record or class arm as a
 * union without the primitive does, a primitive one with Node's TypeError
 * (tsc's narrowing keeps it out, which a write it does not track undoes). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const TYPES = `interface Ledger { wanted: boolean }
interface Found { readonly at: Ledger; readonly handle: number }
const now: Ledger = { wanted: true };
const found: Found = { at: now, handle: 7 };
`;

// `pick` keeps an assignment from narrowing the variable to what was assigned.
const CATCH = `function show(e: unknown): void { if (e instanceof Error) console.log(e instanceof TypeError, e.name, e.message); }
function attempt(f: () => unknown): void {
  try { console.log(f()); }
  catch (e) { show(e); }
}
`;

const rows: Row[] = [
  {
    id: "typeof then in, parameter, both branches",
    src: `${TYPES}
function live(home: Ledger | Found | number): string {
  if (typeof home === "object") {
    if ("at" in home) return "found " + home.handle;
    return "ledger " + home.wanted;
  }
  return "number " + home;
}
console.log(live(now));
console.log(live(found));
console.log(live(3));
console.log(live(found));`,
  },
  {
    id: "a let reassigned inside the branch",
    src: `${TYPES}
let home: Ledger | Found | number = now;
let n = 0;
for (let i = 0; i < 4; i++) {
  if (typeof home === "object" && "at" in home) {
    n = home.handle;
    home = 1;
  } else if (typeof home === "object") {
    console.log(home.wanted);
    home = found;
  }
}
console.log(home, n);`,
  },
  {
    id: "a primitive the narrowing does not see throws, each kind",
    src: `${TYPES}${CATCH}
type Home = Ledger | Found | number | string | boolean | bigint | symbol | null | undefined;
const pick = (v: Home): Home => v;
let home: Home = pick(now);
function put(v: Home): void { home = v; }
function probe(v: Home): string {
  home = pick(now);
  if (typeof home === "object" && home !== null) {
    put(v);
    if ("at" in home) return "found " + home.handle;
    return "ledger " + home.wanted;
  }
  return "other";
}
const values: Home[] = [3, -0, 1.5, 1e21, NaN, -Infinity, "abc", "", "a b'c", "x".repeat(3000), true, false,
  10n, -(2n ** 300n), Symbol("d"), Symbol(), null, undefined, found, now, 0];
for (const v of values) attempt(() => probe(v));`,
  },
  {
    id: "a key every arm has, no arm has, and several arms each side",
    src: `${CATCH}
interface A { k: 1; a: number }
interface B { k: 2; a: number }
interface C { k: 3; c: number }
interface D { k: 4; d: number }
type U = A | B | C | D | string;
const pick = (v: U): U => v;
let u: U = pick("s");
function put(v: U): void { u = v; }
function probe(v: U): void {
  u = pick({ k: 1, a: 1 });
  if (typeof u === "object") {
    put(v);
    try { console.log("k" in u, "nope" in u); }
    catch (e) { show(e); }
  }
  u = pick({ k: 1, a: 1 });
  if (typeof u === "object") {
    put(v);
    if ("a" in u) console.log("a", u.a);
    else console.log("not a");
  }
}
for (const v of [{ k: 1, a: 10 }, { k: 2, a: 20 }, { k: 3, c: 30 }, { k: 4, d: 40 }] as U[]) probe(v);
function all(x: A | B | number): void {
  if (typeof x === "object") console.log("k" in x, "nope" in x, "c" in x);
}
all({ k: 2, a: 1 });
function late(): void {
  u = pick({ k: 3, c: 1 });
  if (typeof u === "object") {
    put("late");
    try { console.log("a" in u); }
    catch (e) { show(e); }
  }
}
late();`,
  },
  {
    id: "null in the union, a field, an element, early return",
    src: `${TYPES}${CATCH}
type Home = Ledger | Found | number | null;
function field(box: { home: Home }): string {
  if (typeof box.home === "object" && box.home !== null && "at" in box.home) return "found " + box.home.handle;
  return "no";
}
function early(home: Home): string {
  if (typeof home !== "object" || !home) return "early";
  return "at" in home ? "found " + home.at.wanted : "ledger " + home.wanted;
}
const list: Home[] = [now, found, 2, null];
for (const home of list) {
  console.log(field({ home }), early(home));
  if (typeof home === "object" && home && "at" in home) console.log(home.handle);
}
const box: { home: Home } = { home: now };
function drop(): void { box.home = null; }
attempt(() => {
  if (typeof box.home === "object" && box.home) {
    drop();
    return "at" in box.home!;
  }
  return "other";
});`,
  },
  {
    id: "the key and the receiver evaluate once, in order, before the throw",
    src: `${TYPES}${CATCH}
type Home = Ledger | Found | number;
const pick = (v: Home): Home => v;
let value: Home = pick(now);
let reads = 0;
class Box {
  get home(): Home { reads++; console.log("read"); return value; }
}
const box = new Box();
let key = "at" as const;
let loose: Home = pick(now);
function put(v: Home): void { loose = v; }
function probe(v: Home): void {
  value = pick(now);
  if (typeof box.home !== "number") {
    value = v;
    try { console.log("at" in box.home); }
    catch (e) { show(e); }
  }
  loose = pick(now);
  if (typeof loose === "object") {
    put(v);
    try { console.log(key in loose); }
    catch (e) { show(e); }
  }
}
probe(found);
probe(now);
probe(4);
console.log(reads);`,
  },
  {
    id: "arms where only one has the key, direct and from a list",
    src: `interface Open { at: number; n: number }
interface Shut { m: number }
function has(x: Open | Shut | string): boolean {
  return typeof x === "object" && "at" in x;
}
const list: (Open | Shut | string)[] = [{ m: 3 }, { at: 1, n: 2 }, "t"];
for (const x of list) console.log(has(x));
console.log(has({ at: 0, n: 1 }), has({ m: 2 }), has("s"));`,
  },
  {
    id: "a class arm beside a record and a primitive",
    src: `${CATCH}
class Seat { at = 1; }
interface Ledger { wanted: boolean }
type Home = Seat | Ledger | string;
const pick = (v: Home): Home => v;
let home: Home = pick("s");
function put(v: Home): void { home = v; }
for (const v of [new Seat(), { wanted: false }, "gone"] as Home[]) {
  home = pick(new Seat());
  if (typeof home === "object") {
    put(v);
    try { console.log("at" in home ? "at " + home.at : "wanted " + home.wanted); }
    catch (e) { show(e); }
  }
}`,
  },
  {
    id: "an Object.prototype name: the primitive's TypeError, then the records' stop",
    src: `${CATCH}
type Home = { a: number } | { b: number } | number;
const pick = (v: Home): Home => v;
let home: Home = pick(0);
function put(v: Home): void { home = v; }
function probe(v: Home): void {
  home = pick({ a: 1 });
  if (typeof home === "object") {
    put(v);
    try { console.log("toString" in home); }
    catch (e) { show(e); }
  }
}
probe(3);
probe({ b: 1 });`,
    fence: { text: /Object\.prototype/, stdout: "true TypeError Cannot use 'in' operator to search for 'toString' in 3\n" },
  },
  {
    id: "control: no primitive in the union",
    src: `${TYPES}
function live(home: Ledger | Found): string {
  return "at" in home ? "found " + home.handle : "ledger " + home.wanted;
}
console.log(live(now), live(found));`,
  },
  {
    id: "still refused: an array arm",
    src: `function f(x: number[] | { a: number } | number): boolean {
  return typeof x === "object" && "a" in x;
}
console.log(f([1]), f({ a: 1 }), f(1));`,
    refuses: /SC1090/,
    refusesText: /'in' on '.*' receivers/,
  },
  {
    id: "still refused: an optional field",
    src: `function f(x: { a?: number } | { b: number } | number): boolean {
  return typeof x === "object" && "a" in x;
}
console.log(f({}), f({ b: 1 }), f(1));`,
    refuses: /SC1090/,
    refusesText: /'in' on '.*' receivers/,
  },
];

const TOKENS = `${CATCH}
interface Num { v: number }
interface Str { v: string }
interface Op { op: string }
interface End { end: true }
type Tok = Num | Str | Op | End;
const toks: Tok[] = [{ op: "+" }, { v: 1 }, { end: true }, { v: "a" }];
let n = 0;
`;

/** The union has a primitive arm and the receiver is a field of a value that
 * is computed: evaluated once, whichever arms have the key. */
const onceRows: Row[] = [
  {
    id: "field of a call, null in the union",
    src: `${TOKENS}
function next(): { tok: Tok | null } { return { tok: n < 4 ? toks[n++]! : (n++, null) }; }
for (let i = 0; i < 5; i++) attempt(() => "v" in next().tok!);
console.log(n);`,
  },
  {
    id: "index with ++",
    src: `${TOKENS}
const some: { tok: Tok | null }[] = [...toks.map((tok) => ({ tok })), { tok: null }];
let i = 0;
for (let k = 0; k < 5; k++) { attempt(() => "v" in some[i++]!.tok!); console.log(i); }`,
  },
  {
    id: "pop",
    src: `${TOKENS}
const some: { tok: Tok | null }[] = [{ tok: null }, ...toks.map((tok) => ({ tok }))];
for (let k = 0; k < 5; k++) { attempt(() => "v" in some.pop()!.tok!); console.log(some.length); }`,
  },
  {
    id: "class field",
    src: `${TOKENS}
class Some { constructor(public tok: Tok | undefined) {} }
function some(): Some { console.log("some"); return new Some(toks[n++]); }
for (let k = 0; k < 5; k++) { attempt(() => "v" in some().tok!); console.log(n); }`,
  },
  {
    id: "cast receiver",
    src: `${TOKENS}
type Loose = Tok | string;
const words: Loose[] = [...toks, "word"];
function some(): { tok: Loose } { return { tok: words[n++]! }; }
for (let k = 0; k < 5; k++) { attempt(() => "v" in (some().tok as Tok)); console.log(n); }`,
  },
  {
    id: "getter with a side effect on the way",
    src: `${TOKENS}
class Some { get cur(): { tok: Tok | null } { return { tok: n < 4 ? toks[n++]! : (n++, null) }; } }
const some = new Some();
for (let k = 0; k < 5; k++) { attempt(() => "v" in some.cur.tok!); console.log(n); }`,
  },
  {
    id: "control: getter that answers the field itself",
    src: `${TOKENS}
interface Some { tok: Tok | null }
const some: Some = { get tok(): Tok | null { return n < 4 ? toks[n++]! : (n++, null); } };
const plain: Some[] = [{ tok: toks[3]! }];
for (let k = 0; k < 5; k++) { attempt(() => "v" in some.tok!); console.log(n); }
attempt(() => "v" in plain[0]!.tok!);`,
  },
  {
    id: "control: arms that all answer alike, and a receiver that throws",
    src: `${TOKENS}
function some(): { tok: Num | Str | null } { n++; return { tok: n > 4 ? null : { v: n } }; }
for (let k = 0; k < 3; k++) { attempt(() => "v" in some().tok!); attempt(() => "zz" in some().tok!); console.log(n); }
function bad(): { tok: Tok | null } { n++; throw new RangeError("bad " + n); }
attempt(() => "v" in bad().tok!);
console.log(n);`,
  },
];

const CELLS = `${TOKENS}
interface Cell { tok: Tok }
interface Rec { id: number; name: string }
interface Row { rec: Rec }
interface WideCell { tok: Tok; line: number }
`;

/** No primitive arm, or no union: a wider array passed where the element
 * type is narrower, whose field is also written. The receiver has to stay
 * out of a local: held in one, the width copy refuses the build (S125). */
const wideRows: Row[] = [
  {
    id: "wide-param: a wider array as a parameter, its field written",
    src: `${CELLS}
const wide: WideCell[] = toks.map((tok, line) => ({ tok, line }));
function count(cells: Cell[]): number { let c = 0; for (let i = 0; i < cells.length; i++) if ("v" in cells[i]!.tok) c++; return c; }
console.log(count(wide)); wide[0]!.tok = { v: 9 }; console.log(count(wide), wide[0]!.line);`,
  },
  {
    id: "wide-record: the same with a record receiver",
    src: `${CELLS}
interface WideRow { rec: Rec; line: number }
const wide: WideRow[] = [{ rec: { id: 1, name: "a" }, line: 1 }, { rec: { id: 2, name: "b" }, line: 2 }];
function count(rows: Row[]): number { let c = 0; for (let i = 0; i < rows.length; i++) if ("id" in rows[i]!.rec) c++; return c; }
console.log(count(wide)); wide[0]!.rec = { id: 7, name: "z" }; console.log(count(wide), wide[0]!.rec.id);`,
  },
  {
    id: "wide-method: the same with a method's parameter",
    src: `${CELLS}
class Counter { total = 0; add(cells: Cell[]): void { for (let i = 0; i < cells.length; i++) if ("v" in cells[i]!.tok) this.total++; } }
const wide: WideCell[] = toks.map((tok, line) => ({ tok, line })); const c = new Counter();
c.add(wide); wide.push({ tok: { v: 3 }, line: 9 }); wide[2]!.tok = { v: 4 }; c.add(wide); console.log(c.total);`,
  },
];

describe.each(["wasm", "wasm-native"] as const)("in over a union with a primitive arm (%s)", (lane) => {
  test.each(rows)("$id", async (row) => {
    await check(row, lane);
  }, 120_000);
});

describe.each(["wasm", "wasm-native"] as const)("in over a field of a computed value (%s)", (lane) => {
  test.each(onceRows)("$id", async (row) => {
    await check(row, lane);
  }, 120_000);
});

describe.each(["wasm", "wasm-native"] as const)("in without a primitive arm, over a wider array (%s)", (lane) => {
  test.each(wideRows)("$id", async (row) => {
    await check(row, lane);
  }, 120_000);
});
