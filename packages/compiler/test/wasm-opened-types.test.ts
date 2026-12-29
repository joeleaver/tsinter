/* Library-made objects through an interface and back (GH #1055 part 3, #1173):
 * the interface as a union of the record types that pass through it
 * (frontend/types/opened-types.ts, lowering/opened-choice.ts). Each program
 * is refused by develop's own rounds: by itself, or by a generic interface member. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** Refuses the program in develop's own rounds. */
const GENERIC = `interface Gen { get<T extends string>(k: T): { n: number }; v: number }
const gen: Gen = { get(k: string) { return { n: k.length }; }, v: 1 };
console.log(gen.get("ab").n);
`;

const RIGHT: readonly Row[] = [
  { id: "opened-s1", src: `${GENERIC}// playweft shape
interface Token { readonly shape: "sphere" | "capsule" | "box"; }
type Real =
  | Readonly<{ shape: "sphere"; radius: number; }>
  | Readonly<{ shape: "capsule"; radius: number; height: number; }>
  | Readonly<{ shape: "box"; size: readonly number[]; }>;
const madeShapes = new WeakSet<object>();
const made = <S extends Real>(s: S): S => { madeShapes.add(s); return s; };
const isMade = (s: unknown): s is Real => typeof s === "object" && s !== null && madeShapes.has(s);
const SHAPES = {
  sphere(radius: number): Real { return made(Object.freeze({ shape: "sphere", radius: radius })); },
  capsule(radius: number, height: number): Real { return made(Object.freeze({ shape: "capsule", radius: radius, height: height })); },
  box(size: readonly [number, number, number]): Real { return made(Object.freeze({ shape: "box", size: Object.freeze(size.slice()) })); },
};
const dimsOf = (s: Real): number[] => {
  if (s.shape === "sphere") return [s.radius];
  if (s.shape === "capsule") return [s.radius, s.height];
  return s.size.slice();
};
const need: (s: unknown, verb: string) => asserts s is Real = (s, verb) => { if (!isMade(s)) throw new TypeError(verb + " asks about a shape"); };
interface Pw { sphere(r: number): Token; capsule(r: number, h: number): Token; box(s: readonly [number, number, number]): Token }
const pw: Pw = { sphere: SHAPES.sphere, capsule: SHAPES.capsule, box: SHAPES.box };
interface Physics { overlap(shape: Token): string }
const physics: Physics = { overlap(shape: Token): string { need(shape, "overlap"); return shape.shape + ":" + dimsOf(shape).join(); } };
const ball = pw.sphere(2);
console.log(physics.overlap(ball), physics.overlap(pw.capsule(1, 3)), physics.overlap(pw.box([1, 2, 3])));
console.log(Object.isFrozen(ball), ball.shape);
try { physics.overlap({ shape: "sphere" }); } catch (e) { console.log((e as Error).message); }
` },
  { id: "opened-t1", src: `${GENERIC}// compare interface with union, no WeakMap
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
let last: Real | null = null;
interface Bank { coin(c: number): Token; same(t: Token): boolean }
const bank: Bank = { coin(c: number): Real { const r: Real = { kind: "coin", cents: c }; last = r; return r; }, same(t: Token): boolean { return t === last; } };
const a = bank.coin(5), b = bank.coin(6);
console.log(bank.same(a), bank.same(b));
` },
  { id: "opened-t2", src: `${GENERIC}// WeakMap and compare as the interface
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
const seen = new WeakMap<object, number>(); seen.set(a, 1);
const list: Token[] = [a, b];
console.log(seen.get(a), seen.has(b), list[0] === a, list.includes(b), list.indexOf(b), new Set<Token>([a, a, b]).size, a === b);
` },
  { id: "opened-t4", src: `// writes both ways
interface Token { kind: "coin" | "note"; count: number }
type Real = { kind: "coin"; count: number; cents: number } | { kind: "note"; count: number; serial: string };
const all: Real[] = [];
const need: (t: unknown) => asserts t is Real = (t) => { if (t === null) throw new TypeError("no"); };
interface Bank { coin(c: number): Token; bump(): void; up(t: Token): void }
const bank: Bank = {
  coin(c: number): Real { const r: Real = { kind: "coin", count: 1, cents: c }; all.push(r); return r; },
  bump(): void { for (const r of all) r.count += 10; },
  up(t: Token): void { need(t); if (t.kind === "coin") { t.cents = 7; t.count += 100; } },
};
const a = bank.coin(5); a.count += 1; bank.bump(); bank.up(a);
console.log(a.count, all[0]!.count, JSON.stringify(all));
` },
  { id: "opened-t5", src: `${GENERIC}// another interface of the same structure
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
interface Other { readonly kind: "coin" | "note" }
const o: Other = { kind: "coin" };
const f = (x: Other): string => x.kind;
console.log(f(o), f(a));
` },
  { id: "opened-t7", src: `${GENERIC}// a lying assertion, only the shared field read
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const f = (t: Token): number => { need(t); return t.kind === "coin" ? 1 : 2; };
const p: Token = { kind: "coin" }; console.log(f(p));
` },
  { id: "opened-t8", src: `// optional and array of the interface
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
const amount = (r: Real): number => (r.kind === "coin" ? r.cents : r.serial.length);
const sum = (ts: readonly Token[], extra?: Token): number => { let n = 0; for (const t of ts) { need(t); n += amount(t); } if (extra) { need(extra); n += amount(extra); } return n; };
console.log(sum([a, b]), sum([a], b), sum([]));
` },
  { id: "opened-s7", src: `// containers, optional, generic
interface Token { readonly kind: "coin" | "note"; }
type Real = Readonly<{ kind: "coin"; cents: number; }> | Readonly<{ kind: "note"; cents: number; serial: string; }>;
const same = <T>(x: T): T => x;
const isReal = (t: Token): t is Real => "cents" in t || t.kind === "coin";
interface Bank { coin(c: number): Token; maybe(c: number): Token | undefined }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, maybe(c: number): Real | undefined { return c > 0 ? { kind: "note", cents: c, serial: "z" } : undefined; } };
const by = new Map<string, Token>();
by.set("a", same(bank.coin(1)));
const m = bank.maybe(2);
if (m !== undefined) by.set("b", m);
console.log(bank.maybe(0) === undefined, by.size);
let sum = 0;
for (const t of by.values()) if (isReal(t)) sum += t.cents;
console.log(sum, by.get("b") === m);
` },
  { id: "opened-s8", src: `// casts
interface Token { readonly kind: "coin" | "note"; }
type Real = Readonly<{ kind: "coin"; cents: number; }> | Readonly<{ kind: "note"; cents: number; serial: string; }>;
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const r = bank.coin(4) as Real;
console.log(r.cents, (bank.coin(5) as unknown as Real).cents);
` },
  { id: "opened-s10", src: `// nested record, tuple, method in a member
interface Token { readonly kind: "a" | "b" | "c"; }
interface Pos { x: number; y: number }
type Real = { kind: "a"; pos: Pos } | { kind: "b"; at: readonly [number, number] } | { kind: "c"; go(n: number): number };
const made = new WeakSet<object>();
interface Bank { a(p: Pos): Token; b(): Token; c(): Token; use(t: Token): number }
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null || !made.has(t)) throw new TypeError("no"); };
const keep = <T extends Real>(t: T): T => { made.add(t); return t; };
const bank: Bank = {
  a(p: Pos): Real { return keep({ kind: "a", pos: p }); }, b(): Real { return keep({ kind: "b", at: [3, 4] }); }, c(): Real { return keep({ kind: "c", go(n: number) { return n * 2; } }); },
  use(t: Token): number { need(t); if (t.kind === "a") return t.pos.x; if (t.kind === "b") return t.at[1]; return t.go(21); },
};
const p: Pos = { x: 1, y: 2 };
const a = bank.a(p); p.x = 9;
console.log(bank.use(a), bank.use(bank.b()), bank.use(bank.c()));
` },
];

/** Stops by the name it had before: a plain object is none of the members. */
const STOPS: Row = { id: "opened-s6", src: `${GENERIC}interface Token { readonly kind: "coin" | "note"; }
type Real = Readonly<{ kind: "coin"; cents: number; }> | Readonly<{ kind: "note"; cents: number; serial: string; }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const weight = (r: Real): number => (r.kind === "coin" ? 1 : 2);
const weigh = (t: Token): number => { need(t); return weight(t); };
const plain: Token = { kind: "coin" };
console.log(weigh(plain));
`, fence: { text: /is not representable in the target union/, stdout: "2\n" } };

describe("an opened interface gives Node's answer", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.each(RIGHT)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    });
    test(`a plain object used as a member stops (${backend})`, () => check(STOPS, backend));
  }
});
