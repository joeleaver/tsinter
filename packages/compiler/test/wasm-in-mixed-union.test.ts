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

/** The receiver is a field of a value that is computed: evaluated once,
 * whichever arms have the key and whether the union has a primitive. */
const onceRows: Row[] = [
  {
    id: "field of a call, null in the union",
    src: `${TOKENS}
function next(): { tok: Tok | null } { return { tok: n < 4 ? toks[n++]! : (n++, null) }; }
for (let i = 0; i < 5; i++) attempt(() => "v" in next().tok!);
console.log(n);`,
  },
  {
    id: "field of a call, no primitive",
    src: `${TOKENS}
function next(): { tok: Tok } { return { tok: toks[n++]! }; }
for (let i = 0; i < 4; i++) console.log("v" in next().tok, n);`,
  },
  {
    id: "index with ++, both unions",
    src: `${TOKENS}
const some: { tok: Tok | null }[] = [...toks.map((tok) => ({ tok })), { tok: null }];
const all: { tok: Tok }[] = toks.map((tok) => ({ tok }));
let i = 0;
for (let k = 0; k < 5; k++) { attempt(() => "v" in some[i++]!.tok!); console.log(i); }
i = 0;
for (let k = 0; k < 4; k++) console.log("v" in all[i++]!.tok, i);`,
  },
  {
    id: "pop, both unions",
    src: `${TOKENS}
const some: { tok: Tok | null }[] = [{ tok: null }, ...toks.map((tok) => ({ tok }))];
const all: { tok: Tok }[] = toks.map((tok) => ({ tok }));
for (let k = 0; k < 5; k++) { attempt(() => "v" in some.pop()!.tok!); console.log(some.length); }
for (let k = 0; k < 4; k++) console.log("v" in all.pop()!.tok, all.length);`,
  },
  {
    id: "class field, both unions",
    src: `${TOKENS}
class Some { constructor(public tok: Tok | undefined) {} }
class All { constructor(public tok: Tok) {} }
function some(): Some { console.log("some"); return new Some(toks[n++]); }
function all(): All { console.log("all"); return new All(toks[n++]!); }
for (let k = 0; k < 5; k++) { attempt(() => "v" in some().tok!); console.log(n); }
n = 0;
for (let k = 0; k < 4; k++) console.log("v" in all().tok, n);`,
  },
  {
    id: "cast receiver, both unions",
    src: `${TOKENS}
type Loose = Tok | string;
const words: Loose[] = [...toks, "word"];
function some(): { tok: Loose } { return { tok: words[n++]! }; }
function all(): { tok: Tok } { return { tok: toks[n++]! }; }
for (let k = 0; k < 5; k++) { attempt(() => "v" in (some().tok as Tok)); console.log(n); }
n = 0;
for (let k = 0; k < 4; k++) console.log("v" in (all().tok as Tok), n);`,
  },
  {
    id: "getter with a side effect on the way, both unions",
    src: `${TOKENS}
class Some { get cur(): { tok: Tok | null } { return { tok: toks[n++] ?? null }; } }
class All { get cur(): { tok: Tok } { return { tok: toks[n++]! }; } }
const some = new Some();
const all = new All();
for (let k = 0; k < 4; k++) { attempt(() => "v" in some.cur.tok!); console.log(n); }
n = 0;
for (let k = 0; k < 4; k++) console.log("v" in all.cur.tok, n);`,
  },
  {
    id: "getter that answers the field itself, both unions",
    src: `${TOKENS}
interface Some { tok: Tok | null }
interface All { tok: Tok }
const some: Some = { get tok(): Tok | null { return toks[n++] ?? null; } };
const all: All = { get tok(): Tok { return toks[n++]!; } };
const plain: [Some, All] = [{ tok: toks[3]! }, { tok: toks[1]! }];
for (let k = 0; k < 4; k++) { attempt(() => "v" in some.tok!); console.log(n); }
n = 0;
for (let k = 0; k < 4; k++) console.log("v" in all.tok, n);
attempt(() => "v" in plain[0].tok!);
console.log("v" in plain[1].tok);`,
  },
  {
    id: "arms that all answer alike, and a receiver that throws",
    src: `${TOKENS}
function next(): { tok: Num | Str } { n++; return { tok: { v: n } }; }
function some(): { tok: Num | Str | null } { n++; return { tok: n > 6 ? null : { v: n } }; }
console.log("v" in next().tok, n);
console.log("zz" in next().tok, n);
for (let k = 0; k < 3; k++) { attempt(() => "v" in some().tok!); attempt(() => "zz" in some().tok!); console.log(n); }
function bad(): { tok: Tok } { n++; throw new RangeError("bad " + n); }
attempt(() => "v" in bad().tok);
console.log(n);`,
  },
  {
    id: "record receiver, a field it always has",
    src: `${TOKENS}
interface Rec { id: number; name: string; more?: string }
const lax = JSON.parse('{"name":"lax"}') as Rec; // reads of a key ask whether it is missing
console.log("id" in lax, "name" in lax);
function next(): { rec: Rec; pair: [number, string] } { n++; return { rec: { id: n, name: "r" }, pair: [n, "p"] }; }
console.log("id" in next().rec, n);
console.log("name" in next().rec, n);
console.log("more" in next().rec, n);
console.log("zz" in (next().rec as object as Rec), n);
console.log("0" in next().pair, n);
const none: { rec: Rec }[] = [];
attempt(() => "id" in none[n]!.rec);`,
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
