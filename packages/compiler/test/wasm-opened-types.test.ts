/* Library-made objects through an interface and back (GH #1055 part 3, #1173):
 * the interface as a union of the record types that pass through it
 * (frontend/types/opened-types.ts, lowering/opened-choice.ts). Each program
 * is refused by develop's own rounds: by itself, or by a generic interface member. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { OpenedChoice } from "../src/frontend/lowering/opened-choice.js";
import { compile } from "../src/index.js";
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
  { id: "opened-t6", src: `// with a generic member, so the plain lowering is refused
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
interface Field { readonly name: string; readonly width: number }
interface Bank { choice<Names extends string>(name: string): Field & { readonly names?: Names }; coin(c: number): Token; cents(t: Token): number }
const made = new WeakSet<object>();
const keep = <T extends Real>(t: T): T => { made.add(t); return t; };
const real = (t: unknown): t is Real => typeof t === "object" && t !== null && made.has(t);
const amount = (r: Real): number => (r.kind === "coin" ? r.cents : r.serial.length);
const bank: Bank = {
  choice(name: string) { return { name, width: 5 }; },
  coin(c: number): Real { return keep(Object.freeze({ kind: "coin", cents: c })); },
  cents(t: Token): number { if (!real(t)) throw new TypeError("not made here"); return amount(t); },
};
console.log(bank.choice<"red" | "blue">("team").width);
const a = bank.coin(5);
console.log(bank.cents(a), made.has(a));
try { bank.cents({ kind: "coin" }); } catch (e) { console.log((e as Error).message); }
` },
  { id: "opened-t6-generic", src: `${GENERIC}// with a generic member, so the plain lowering is refused
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
interface Field { readonly name: string; readonly width: number }
interface Bank { choice<Names extends string>(name: string): Field & { readonly names?: Names }; coin(c: number): Token; cents(t: Token): number }
const made = new WeakSet<object>();
const keep = <T extends Real>(t: T): T => { made.add(t); return t; };
const real = (t: unknown): t is Real => typeof t === "object" && t !== null && made.has(t);
const amount = (r: Real): number => (r.kind === "coin" ? r.cents : r.serial.length);
const bank: Bank = {
  choice(name: string) { return { name, width: 5 }; },
  coin(c: number): Real { return keep(Object.freeze({ kind: "coin", cents: c })); },
  cents(t: Token): number { if (!real(t)) throw new TypeError("not made here"); return amount(t); },
};
console.log(bank.choice<"red" | "blue">("team").width);
const a = bank.coin(5);
console.log(bank.cents(a), made.has(a));
try { bank.cents({ kind: "coin" }); } catch (e) { console.log((e as Error).message); }
` },
  { id: "opened-c4-generic", src: `${GENERIC}// real key order through the interface, declared order
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { kind: "note", cents: c, serial: "x" }; } };
const a = bank.coin(5), b = bank.note(6), p: Token = { kind: "coin" };
console.log(a, b, p, JSON.stringify([a, b, p]), "cents" in p, "cents" in b);
` },
  { id: "opened-s3c-generic", src: `${GENERIC}// in
interface Token { readonly kind: "coin" | "note";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "note"; cents: number; serial: string;  }>;
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const a = bank.coin(5);
console.log("cents" in a, "serial" in a, "kind" in a);
` },
  { id: "opened-m1", src: `// one narrower type, three, two interfaces, two shared fields
interface Token { readonly kind: "a" | "b" | "c"; readonly id: number }
interface Named { readonly name: string }
type Real = Readonly<{ kind: "a"; id: number; x: number }> | Readonly<{ kind: "b"; id: number; y: string }> | Readonly<{ kind: "c"; id: number; z: boolean }>;
type Dog = Readonly<{ name: string; age: number }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const dog: (t: unknown) => asserts t is Dog = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { a(): Token; b(): Token; c(): Token; dog(): Named; say(t: Token): string; old(n: Named): number }
const bank: Bank = {
  a(): Real { return { kind: "a", id: 1, x: 5 }; }, b(): Real { return { kind: "b", id: 2, y: "why" }; }, c(): Real { return { kind: "c", id: 3, z: true }; },
  dog(): Dog { return { name: "rex", age: 4 }; },
  say(t: Token): string { need(t); return t.id + (t.kind === "a" ? "x" + t.x : t.kind === "b" ? t.y : String(t.z)); },
  old(n: Named): number { dog(n); return n.age; },
};
const d = bank.dog();
console.log(bank.say(bank.a()), bank.say(bank.b()), bank.say(bank.c()), d.name, bank.old(d), bank.a().id);
` },
  { id: "opened-m1-generic", src: `${GENERIC}// one narrower type, three, two interfaces, two shared fields
interface Token { readonly kind: "a" | "b" | "c"; readonly id: number }
interface Named { readonly name: string }
type Real = Readonly<{ kind: "a"; id: number; x: number }> | Readonly<{ kind: "b"; id: number; y: string }> | Readonly<{ kind: "c"; id: number; z: boolean }>;
type Dog = Readonly<{ name: string; age: number }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const dog: (t: unknown) => asserts t is Dog = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { a(): Token; b(): Token; c(): Token; dog(): Named; say(t: Token): string; old(n: Named): number }
const bank: Bank = {
  a(): Real { return { kind: "a", id: 1, x: 5 }; }, b(): Real { return { kind: "b", id: 2, y: "why" }; }, c(): Real { return { kind: "c", id: 3, z: true }; },
  dog(): Dog { return { name: "rex", age: 4 }; },
  say(t: Token): string { need(t); return t.id + (t.kind === "a" ? "x" + t.x : t.kind === "b" ? t.y : String(t.z)); },
  old(n: Named): number { dog(n); return n.age; },
};
const d = bank.dog();
console.log(bank.say(bank.a()), bank.say(bank.b()), bank.say(bank.c()), d.name, bank.old(d), bank.a().id);
` },
  { id: "opened-m2b", src: `// two interfaces over the same members, no ===
interface Kind { readonly kind: "coin" | "note" }
interface Counted { readonly cents: number }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { k(c: number): Kind; c(c: number): Counted }
const bank: Bank = { k(c: number): Real { return { kind: "coin", cents: c }; }, c(c: number): Real { return { kind: "note", cents: c, serial: "q" }; } };
const x = bank.k(1), y = bank.c(2);
const f = (t: Kind): number => { need(t); return t.cents; };
const g = (t: Counted): string => { need(t); return t.kind === "note" ? t.serial : "-"; };
console.log(f(x), g(y), y.cents, x.kind);
` },
  { id: "opened-t5b", src: `// structure, without Object.keys, refused by itself
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const a = bank.coin(5);
interface Other { readonly kind: "coin" | "note" }
const o: Other = { kind: "coin" };
const f = (x: Other): string => x.kind;
console.log(f(o), f(a), (a as Real).cents);
` },
  { id: "opened-w1", src: `// both directions
interface Token { kind: "coin" | "note"; count: number }
type Real = { kind: "coin"; count: number; cents: number } | { kind: "note"; count: number; serial: string };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const asReal = new WeakSet<Real>(), asToken = new WeakSet<Token>(), names = new WeakMap<Token, string>();
interface Bank { coin(c: number): Token; know(t: Token): boolean; mine(): Token }
const own: Real = { kind: "note", count: 3, serial: "s" };
asReal.add(own); asToken.add(own); names.set(own, "own");
const bank: Bank = {
  coin(c: number): Real { const r: Real = { kind: "coin", count: 1, cents: c }; asReal.add(r); return r; },
  know(t: Token): boolean { need(t); const n = t.count; t.count = n + 1; return asReal.has(t) && t === own; },
  mine(): Real { return own; },
};
const a = bank.coin(5), m = bank.mine();
asToken.add(a);
console.log(bank.know(a), bank.know(m), asToken.has(m), names.get(m), own === m, m === own, a === m);
m.count += 10; own.count += 100; a.kind = "note";
console.log(own.count, m.count, a.count, a.kind, JSON.stringify(own), JSON.stringify(a));
` },
  { id: "opened-w1-generic", src: `${GENERIC}// both directions
interface Token { kind: "coin" | "note"; count: number }
type Real = { kind: "coin"; count: number; cents: number } | { kind: "note"; count: number; serial: string };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const asReal = new WeakSet<Real>(), asToken = new WeakSet<Token>(), names = new WeakMap<Token, string>();
interface Bank { coin(c: number): Token; know(t: Token): boolean; mine(): Token }
const own: Real = { kind: "note", count: 3, serial: "s" };
asReal.add(own); asToken.add(own); names.set(own, "own");
const bank: Bank = {
  coin(c: number): Real { const r: Real = { kind: "coin", count: 1, cents: c }; asReal.add(r); return r; },
  know(t: Token): boolean { need(t); const n = t.count; t.count = n + 1; return asReal.has(t) && t === own; },
  mine(): Real { return own; },
};
const a = bank.coin(5), m = bank.mine();
asToken.add(a);
console.log(bank.know(a), bank.know(m), asToken.has(m), names.get(m), own === m, m === own, a === m);
m.count += 10; own.count += 100; a.kind = "note";
console.log(own.count, m.count, a.count, a.kind, JSON.stringify(own), JSON.stringify(a));
` },
  { id: "opened-w2", src: `// both directions, no write after the assertion
interface Token { kind: "coin" | "note"; count: number }
type Real = { kind: "coin"; count: number; cents: number } | { kind: "note"; count: number; serial: string };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const asReal = new WeakSet<Real>(), asToken = new WeakSet<Token>(), names = new WeakMap<Token, string>();
interface Bank { coin(c: number): Token; know(t: Token): boolean; hold(t: Real): Token }
const bank: Bank = {
  coin(c: number): Real { const r: Real = { kind: "coin", count: 1, cents: c }; asReal.add(r); return r; },
  know(t: Token): boolean { need(t); return asReal.has(t); },
  hold(r: Real): Real { asToken.add(r); names.set(r, "held"); return r; },
};
const own: Real = { kind: "note", count: 3, serial: "s" };
const a = bank.coin(5), m = bank.hold(own);
console.log(bank.know(a), bank.know(m), asToken.has(m), asToken.has(a), names.get(m), own === m, m === own, a === m);
m.count += 10; own.count += 100;
console.log(own.count, m.count, JSON.stringify(own));
` },
  { id: "opened-w2-generic", src: `${GENERIC}// both directions, no write after the assertion
interface Token { kind: "coin" | "note"; count: number }
type Real = { kind: "coin"; count: number; cents: number } | { kind: "note"; count: number; serial: string };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const asReal = new WeakSet<Real>(), asToken = new WeakSet<Token>(), names = new WeakMap<Token, string>();
interface Bank { coin(c: number): Token; know(t: Token): boolean; hold(t: Real): Token }
const bank: Bank = {
  coin(c: number): Real { const r: Real = { kind: "coin", count: 1, cents: c }; asReal.add(r); return r; },
  know(t: Token): boolean { need(t); return asReal.has(t); },
  hold(r: Real): Real { asToken.add(r); names.set(r, "held"); return r; },
};
const own: Real = { kind: "note", count: 3, serial: "s" };
const a = bank.coin(5), m = bank.hold(own);
console.log(bank.know(a), bank.know(m), asToken.has(m), asToken.has(a), names.get(m), own === m, m === own, a === m);
m.count += 10; own.count += 100;
console.log(own.count, m.count, JSON.stringify(own));
` },
  { id: "opened-ab", src: `// the program of #1055 and #1173
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const minted = new WeakSet<object>();
const mint = <T extends Real>(t: T): T => { minted.add(t); return t; };
const need: (t: unknown) => asserts t is Real = (t) => {
  if (typeof t !== "object" || t === null || !minted.has(t)) throw new TypeError("not a token");
};
interface Bank { coin(cents: number): Token; known(t: Token): boolean; weigh(t: Token): number }
const bank: Bank = {
  coin(cents: number): Real { return mint(Object.freeze({ kind: "coin", cents: cents })); },
  known(t: Token): boolean { return minted.has(t); },
  weigh(t: Token): number { need(t); return t.kind === "coin" ? t.cents : t.serial.length; },
};
const five = bank.coin(5);
console.log(five.kind, bank.known(five));
console.log(bank.weigh(five));
` },
  // Opening maps the types of the pair early: the members of `Note | Coin` keep
  // their order, by which the copy finds its member (#701).
  { id: "opened-order", src: `${GENERIC}interface Token { kind: string }
type Note = { kind: string; cents: number; serial: string };
type Coin = { kind: string; cents: number };
const first: Token = { kind: "t" };
console.log(first.kind);
const n: Note = { kind: "n", cents: 1, serial: "x" }; console.log(n.serial);
const store: (Note | Coin)[] = [n, { kind: "c", cents: 2 }];
console.log(structuredClone(store));
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Coin { return { kind: "coin", cents: c }; }, note(c: number): Note { return { kind: "coin", cents: c, serial: "s" }; } };
if (gen.v > 5) console.log(bank.coin(1).kind, bank.note(1).kind);
` },
  // The same where a later pass adds a slot to one of the members (S125).
  { id: "opened-order-slot", src: `${GENERIC}interface Token { kind: string }
type Note = { kind: string; cents: number; serial: string }; type Coin = { kind: string; cents: number };
class A {
  q0: { h0: number } = { h0: 0 };
  q1: { h1: number } = { h1: 1 };
  n: Note = { kind: "n", cents: 1, serial: "x" };
  s: (Note | Coin)[] = JSON.parse('[{"kind":"n","cents":1,"serial":"x"},{"kind":"c","cents":2}]');
}
const a = new A(); console.log(a.n.serial, a.s);
class B { k = 0; kind = "c"; cents = 2; } class D extends B { extra = 1; }
const take = (b: B) => { const { k, ...r } = b; console.log(k, r); return r; };
take(new B()); take(new D());
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Coin { return { kind: "coin", cents: c }; }, note(c: number): Note { return { kind: "coin", cents: c, serial: "s" }; } };
if (gen.v > 5) console.log(bank.coin(1).kind, bank.note(1).kind);
` },
];

/** The same programs with a generic interface member as well: closed slots and
 * opened types in one lowering. */
const BOTH: readonly Row[] = RIGHT.filter((r) => ["opened-t4", "opened-t8", "opened-s7", "opened-s8", "opened-s10"].includes(r.id))
  .map((r) => ({ ...r, id: `${r.id}-generic`, src: GENERIC + r.src }));

const MEMBER = /a value narrowed to one member of a union holds another member/;
const SLOT = /the result cannot convert to/;

/** Each stops by a name that develop's programs stop by too: a plain object is
 * none of the members (s6, s5b), or lacks the member's own field (s5, p1); a
 * member of the same layout is another member (e1, e1b, e3b); s4 writes the
 * variable behind the checker's back. And the attempt is dropped, for what a
 * union of records can't do yet: Object.keys and spread. */
const STOPS: readonly Row[] = [
  { id: "opened-s6", src: `${GENERIC}interface Token { readonly kind: "coin" | "note"; }
type Real = Readonly<{ kind: "coin"; cents: number; }> | Readonly<{ kind: "note"; cents: number; serial: string; }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const weight = (r: Real): number => (r.kind === "coin" ? 1 : 2);
const weigh = (t: Token): number => { need(t); return weight(t); };
const plain: Token = { kind: "coin" };
console.log(weigh(plain));
`, fence: { text: /is not representable in the target union/, stdout: "2\n" } },
  { id: "opened-s5-generic", src: `${GENERIC}// lying assertion, field read
interface Token { readonly kind: "coin" | "note";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "note"; cents: number; serial: string;  }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const cents = (r: Real): number => r.cents;
const weigh = (t: Token): string => { need(t); if (t.kind === "note") return "n" + t.serial; return String(cents(t)); };
const plain: Token = { kind: "coin" };
console.log(weigh(plain));
const plain2: Token = { kind: "note" };
console.log(weigh(plain2));
`, fence: { text: MEMBER, stdout: "2\n" } },
  { id: "opened-s5b-generic", src: `${GENERIC}// a plain member of the interface's own layout
interface Token { readonly kind: "coin" | "dot";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "dot";  }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const weight = (r: Real): string => (r.kind === "coin" ? "c" + r.cents : "dot");
const weigh = (t: Token): string => { need(t); return weight(t); };
interface Bank { coin(c: number): Token; dot(): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, dot(): Real { return { kind: "dot" }; } };
console.log(weigh(bank.coin(3)), weigh(bank.dot()), weigh({ kind: "dot" }));
console.log(weigh({ kind: "coin" }));
`, fence: { text: /is not representable in the target union/, stdout: "2\n" } },
  { id: "opened-e1", src: `// same layout
interface Token { readonly kind: "coin" | "bar" }
type Coin = { kind: "coin"; cents: number }; type Bar = { kind: "bar"; grams: number };
type Real = Coin | Bar;
interface Bank { coin(c: number): Token; bar(g: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, bar(g: number): Real { return { kind: "bar", grams: g }; } };
const need: (t: unknown) => asserts t is Bar = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const read = (t: Token): string => { need(t); return "g" + t.grams; };
console.log(read(bank.bar(1)));
console.log(read(bank.coin(7)));
`, fence: { text: MEMBER, stdout: "g1\n" } },
  { id: "opened-e1-generic", src: `${GENERIC}// same layout
interface Token { readonly kind: "coin" | "bar" }
type Coin = { kind: "coin"; cents: number }; type Bar = { kind: "bar"; grams: number };
type Real = Coin | Bar;
interface Bank { coin(c: number): Token; bar(g: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, bar(g: number): Real { return { kind: "bar", grams: g }; } };
const need: (t: unknown) => asserts t is Bar = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const read = (t: Token): string => { need(t); return "g" + t.grams; };
console.log(read(bank.bar(1)));
console.log(read(bank.coin(7)));
`, fence: { text: MEMBER, stdout: "2\ng1\n" } },
  { id: "opened-e1b", src: `// same layout through the union
interface Token { readonly kind: "coin" | "bar" }
type Coin = { kind: "coin"; cents: number }; type Bar = { kind: "bar"; grams: number };
type Real = Coin | Bar;
interface Bank { coin(c: number): Token; bar(g: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, bar(g: number): Real { return { kind: "bar", grams: g }; } };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
const isBar = (t: Real): t is Bar => t.kind.length > 0;
const read = (t: Token): string => { need(t); return isBar(t) ? "g" + t.grams : "no"; };
console.log(read(bank.bar(1)));
console.log(read(bank.coin(7)));
`, fence: { text: MEMBER, stdout: "g1\n" } },
  { id: "opened-e3b", src: `// same layout in a keyed record made by defineProperty
interface Token { readonly kind: "coin" | "bar" }
type Coin = { kind: "coin"; cents: number }; type Bar = { kind: "bar"; grams: number };
type Real = Coin | Bar;
interface Bank { coin(c: number): Token; bar(g: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, bar(g: number): Real { return { kind: "bar", grams: g }; } };
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
console.log((bank.bar(4) as Bar).grams);
type V = string | Coin | Bar | undefined;
type To = { readonly [k: string]: V } & { readonly to: Bar };
const one: Record<string, V> = {};
const val: Coin = { kind: "coin", cents: 7 };
Object.defineProperty(one, "to", { value: val, enumerable: true });
const h = one as unknown as To;
console.log("start");
console.log(h.to.grams);
`, fence: { text: MEMBER, stdout: "4\nstart\n" } },
  { id: "opened-p1", src: `// private field missing, plain
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const cents = (t: Token): string => { need(t); return "c" + t.cents; };
console.log(cents(bank.coin(3)));
const plain: Token = { kind: "coin" };
console.log(cents(plain));
`, fence: { text: /'t' was narrowed to 'Real'/, stdout: "c3\n" } },
  { id: "opened-p1-generic", src: `${GENERIC}// private field missing, plain
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const cents = (t: Token): string => { need(t); return "c" + t.cents; };
console.log(cents(bank.coin(3)));
const plain: Token = { kind: "coin" };
console.log(cents(plain));
`, fence: { text: /'t' was narrowed to 'Real'/, stdout: "2\nc3\n" } },
  { id: "opened-s4-generic", src: `${GENERIC}// writes both ways
interface Token { kind: "coin" | "note"; count: number;  }
type Real = { kind: "coin"; count: number; cents: number;  } | { kind: "note"; count: number; serial: string;  };
let last: Real = { kind: "note", count: 0, serial: "s" };
interface Bank { coin(c: number): Token; bump(): void; read(t: Token): number }
const need: (t: unknown) => asserts t is Real = (t) => { if (t === null) throw new TypeError("no"); };
const bank: Bank = {
  coin(c: number): Real { last = { kind: "coin", count: 1, cents: c }; return last; },
  bump(): void { last.count += 10; },
  read(t: Token): number { need(t); return t.count; },
};
const a = bank.coin(5);
a.count += 1; bank.bump();
console.log(a.count, last.count, bank.read(a));
`, fence: { text: MEMBER, stdout: "2\n" } },
  { id: "opened-s3-generic", src: `${GENERIC}// observers
interface Token { readonly kind: "coin" | "note";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "note"; cents: number; serial: string;  }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
console.log(a, b);
console.log(JSON.stringify([a, b]));
console.log(Object.keys(a), Object.keys(b));
`, fence: { text: SLOT, stdout: "2\n" } },
  { id: "opened-s3b-generic", src: `${GENERIC}// in, spread
interface Token { readonly kind: "coin" | "note";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "note"; cents: number; serial: string;  }>;
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
const a = bank.coin(5);
const copy = { ...a };
console.log(Object.keys(copy), copy.kind);
`, fence: { text: SLOT, stdout: "2\n" } },
];

/** Refused as before, and says why opening the interface does not help. */
const REFUSED: readonly Row[] = [
  { id: "opened-s9", src: `// wrong kind through a cast
interface Token { readonly kind: "coin" | "note";  }
type Real = Readonly<{ kind: "coin"; cents: number;  }> | Readonly<{ kind: "note"; cents: number; serial: string;  }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("not a token"); };
const cents = (t: Token): number => { need(t); return t.cents; };
const bad = { kind: "coin" as const, cents: "text" };
const t: Token = bad;
console.log(cents(t));
`, refuses: /SC1090/, refusesHint: /tried with '\{ kind \}' as a union of the record types that pass through it, and dropped for .*main\.ts:\d+: / },
  { id: "opened-t9", src: `// a class instance as the interface too
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
class Fake { readonly kind = "coin" as const; n = 3 }
const show = (t: Token): string => t.kind;
const ts: Token[] = [a]; ts.push(new Fake());
console.log(show(ts[1]!), show(new Fake()), ts.length); console.log(ts[1]);
`, refuses: /SC1090/, refusesText: /a 'Fake' value where/, refusesHint: /tried with '\{ kind \}' as a union/ },
  { id: "opened-m2", src: `// two interfaces over the same members
interface Kind { readonly kind: "coin" | "note" }
interface Counted { readonly cents: number }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { k(c: number): Kind; c(c: number): Counted }
const all: Real[] = [];
const keep = (r: Real): Real => { all.push(r); return r; };
const bank: Bank = { k(c: number): Real { return keep({ kind: "coin", cents: c }); }, c(c: number): Real { return keep({ kind: "note", cents: c, serial: "q" }); } };
const x = bank.k(1), y = bank.c(2);
const f = (t: Kind): number => { need(t); return t.cents; };
const g = (t: Counted): string => { need(t); return t.kind === "note" ? t.serial : "-"; };
console.log(f(x), g(y), x === all[0], y === all[1], y.cents, x.kind);
`, refuses: /SC1090/, refusesHint: /tried with '\{ kind \}', '\{ cents \}' as a union .*comparisons of union-typed values/ },
  // A member that holds the interface: no pair, so nothing is tried.
  { id: "opened-h1", src: `// a member that holds the interface
interface Token { readonly kind: "one" | "group" }
type Real = Readonly<{ kind: "one"; n: number }> | Readonly<{ kind: "group"; children: readonly Token[] }>;
const need: (t: unknown) => asserts t is Real = (t) => { if (typeof t !== "object" || t === null) throw new TypeError("no"); };
interface Bank { one(n: number): Token; group(c: readonly Token[]): Token }
const bank: Bank = { one(n: number): Real { return { kind: "one", n }; }, group(c: readonly Token[]): Real { return { kind: "group", children: c }; } };
const sum = (t: Token): number => { need(t); if (t.kind === "one") return t.n; let s = 0; for (const c of t.children) s += sum(c); return s; };
console.log(sum(bank.group([bank.one(2), bank.one(3)])));
`, refuses: /SC1090/, refusesText: /reading 'children'/ },
  { id: "opened-clone", src: `// a dynamic copy of an opened value would take the plain member (#701)
interface Token { readonly id: number }
type P = { id: number; a: string };
interface Lib { p(): Token }
const lib: Lib = { p(): P { return { id: 1, a: "aa" }; } };
const p = lib.p();
console.log((p as P).a); console.log(structuredClone(p));
`, refuses: /SC1090/, refusesHint: /dropped for .*main\.ts:7: a dynamic value checked into it/ },
  { id: "opened-listener", src: `// a listener's arguments are dynamic values: the field and the identity would go
import { EventEmitter } from "node:events";
interface Token { readonly id: number } type P = { id: number; a: string }; interface Lib { p(): Token; ok(t: Token): boolean }
const made = new WeakSet<object>();
const lib: Lib = { p(): P { const r: P = { id: 1, a: "aa" }; made.add(r); return r; }, ok(t: Token): boolean { return made.has(t); } };
const e = new EventEmitter(); e.on("paid", (t: Token) => { console.log(lib.ok(t)); });
e.once("paid", (t: Token) => { console.log(t); });
 const t = lib.p(); console.log(lib.ok(t), (t as P).a); e.emit("paid", t);
`, nodeTypes: true, refuses: /SC1090/, refusesHint: /a dynamic value checked into it/ },
  { id: "opened-parameter", src: `// a method that takes the narrower type: no call of it converts
interface Token { readonly kind: "coin" | "note" }
type Real = { kind: "coin"; cents: number } | { kind: "note"; cents: number; serial: string };
interface Bank { coin(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; } };
interface User { worth(t: Token): number; other(t: Token): number }
const user: User = { worth(t: Real): number { return t.cents; }, other(t: Token): number { return (t as Real).cents; } };
console.log(user.other(bank.coin(5))); console.log(user.worth(bank.coin(5)));
`, refuses: /SC1090/, refusesHint: /dropped for .*main\.ts:7: the value still has no place there/ },
];

/** Key order as in any union of records (S041). */
const ORDER: Row =
  { id: "opened-t3-generic", src: `${GENERIC}// print and JSON
interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
interface Bank { coin(c: number): Token; note(c: number): Token }
const bank: Bank = { coin(c: number): Real { return { kind: "coin", cents: c }; }, note(c: number): Real { return { cents: c, serial: "x", kind: "note" }; } };
const a = bank.coin(5), b = bank.note(6);
console.log(a, b); console.log([a], { b }); console.log(JSON.stringify([a, b]), JSON.stringify(a)); console.log(\`\${a.kind}\`);
`, gap: { issue: "#733", stdout: "2\n{ kind: 'coin', cents: 5 } { kind: 'note', cents: 6, serial: 'x' }\n[ { kind: 'coin', cents: 5 } ] { b: { kind: 'note', cents: 6, serial: 'x' } }\n[{\"kind\":\"coin\",\"cents\":5},{\"kind\":\"note\",\"cents\":6,\"serial\":\"x\"}] {\"kind\":\"coin\",\"cents\":5}\ncoin\n" } };
/** Programs that are not opened: those that develop's own rounds build with a
 * stop at an interface (a, b), a union without a pair, and one each that
 * closed slots (S173) and record families (S179) lift. */
const SAME: readonly { id: string; src: string }[] = [
  { id: "a", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const minted = new WeakSet<object>();
const mint = <T extends Real>(t: T): T => { minted.add(t); return t; };
interface Bank { coin(cents: number): Token; known(t: Token): boolean }
const bank: Bank = {
  coin(cents: number): Real { return mint(Object.freeze({ kind: "coin", cents: cents })); },
  known(t: Token): boolean { return minted.has(t); },
};
const five = bank.coin(5);
console.log(five.kind, bank.known(five));
` },
  { id: "b", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => {
  if (typeof t !== "object" || t === null) throw new TypeError("not a token");
};
const weight = (r: Real): number => (r.kind === "coin" ? 1 : 2);
const weigh = (t: Token): number => { need(t); return weight(t); };
const plain: Token = { kind: "coin" };
console.log(weigh(plain));
` },
  { id: "union", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const plain: Token = { kind: "coin" };
const all: Real[] = [{ kind: "coin", cents: 1 }, { kind: "note", cents: 2, serial: "x" }];
console.log(plain.kind, all.map((r) => (r.kind === "note" ? r.serial : r.cents)).join());
` },
  { id: "closed-slot", src: `interface Api { get<T extends string>(k: T): { n: number }; v: number }
const api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };
console.log(api.get("ab").n);
` },
  { id: "family", src: `interface W { w: number }
interface S { w: number; s?: string }
const a: W = { w: 1 };
const list: S[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
` },
];

/** Builds with a stop, which opening removes; the backend gives the opened
 * module up for the copy (OpenedCheck), and the program is built again. */
const DROPPED: Row = { id: "opened-dropped", src: GENERIC + REFUSED.find((r) => r.id === "opened-clone")!.src };

describe("an opened interface gives Node's answer", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.each([...RIGHT, ...BOTH, ORDER])(`$id (${backend})`, (row) => check(row, backend));
  }
});

describe("what opening does not lift keeps its name", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.each([...STOPS, ...REFUSED])(`$id (${backend})`, (row) => check(row, backend));
  }
});

describe("a program that builds without opening", () => {
  afterEach(() => vi.restoreAllMocks());

  test.each([...SAME, DROPPED])("$id keeps its bytes", async ({ id, src }) => {
    const attempts = vi.spyOn(OpenedChoice.prototype, "attempt");
    const dir = mkdtempSync(join(tmpdir(), "opened-same-"));
    try {
      const entry = join(dir, `${id}.ts`);
      writeFileSync(entry, `${src}export {};\n`);
      const bytes = async (): Promise<Buffer> => {
        const built = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
        if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("\n"));
        return readFileSync(built.binaryPath!);
      };
      const now = await bytes();
      const opened = attempts.mock.results.map((r) => (r.value as { built: unknown }).built !== null);
      if (id === DROPPED.id) expect(opened).toEqual([true, false]);
      vi.spyOn(OpenedChoice.prototype, "attempt").mockReturnValue({ built: null, hint: null });
      expect(now.equals(await bytes())).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
