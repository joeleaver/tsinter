/* Narrowing a union when one object is held under another of its arms than
 * the one narrowed to (SEMANTICS.md S164): once `x === unit` answers yes for
 * the object however it is held, what the program does with it as that arm
 * reads the same object. wasm-union-shared-arms.test.ts covers the compares. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** One tuple and one array in `all`, each held under two arms' types. */
const PAIR = `type P = [number, number]; type U = P | number[];
const unit: P = [1, 2]; const a: number[] = unit; const other: P = [3, 4]; const plain: number[] = [5, 6, 7];
const isUnit = (x: U): x is P => x === unit;
const all: U[] = [unit, a, other, plain];
`;
const PAIR_TEXT = `type P = [number, number]; type U = P | number[] | string; type S = P | string;
const unit: P = [1, 2]; const a: number[] = unit; const other: P = [3, 4]; const plain: number[] = [5, 6, 7];
const isUnit = (x: U): x is P => x === unit;
const all: U[] = [unit, a, other, plain, "s"];
`;
const CLASS = `class B { x = 1; name(): string { return "B" + this.x; } }
class D extends B { y = 2; override name(): string { return "D" + this.y; } }
class E extends B { z = 3; }
type U = B | D | string;
const d = new D(); const b: B = d; const d2 = new D(); const b0 = new B(); const e: B = new E();
const all: U[] = [d, b, d2, b0, e, "s"]; const known = new Set<U>([d]);
const isKnown = (u: U): u is D => known.has(u);
`;

const TUPLES: Record<string, string> = {
  "both-branches": `for (const x of all) { if (isUnit(x)) console.log("unit", x[0], x[1], x.length); else console.log("not", x.length, x[0], x.map((v) => v * 2).join()); }`,
  not: `for (const x of all) { if (!isUnit(x)) { console.log("not", x.length, x.reduce((p, q) => p + q, 0)); continue; } console.log("unit", x[0] + x[1]); }`,
  "no-predicate": `const f = (x: U): string => { if (x === unit) return "unit" + x[0] + x[1] + x.length; return "no" + x[0] + x.length; }; for (const x of all) console.log(f(x));`,
  "no-predicate-not": `const f = (x: U): number => { if (x !== unit) return -x.length; return x[0] * 100 + x[1]!; }; for (const x of all) console.log(f(x));`,
  filter: `const l = all.filter(isUnit); console.log(l.length, l.map((x) => x[0] + ":" + x[1]).join(), l[0] === l[1], l);`,
  "filter-not": `const l = all.filter((x): x is number[] => !isUnit(x)); for (const x of l) { x.push(9); console.log(x.length, x[0]); } console.log(other.length, plain);`,
  "some-findindex": `const r: U[] = [plain, a]; console.log(r.some(isUnit), r.findIndex(isUnit));`,
  asserts: `function must(x: U): asserts x is P { if (x !== unit) throw new Error("no"); }
const f = (x: U): string => { try { must(x); return "ok" + x[0] + x[1] + x.length; } catch (e) { return (e as Error).message; } }; for (const x of all) console.log(f(x));`,
  "asserts-not": `function mustNot(x: U): asserts x is number[] { if (x === unit) throw new Error("unit"); }
const f = (x: U): string => { try { mustNot(x); return "ok" + x.length; } catch (e) { return (e as Error).message; } }; for (const x of all) console.log(f(x));`,
  as: `const f = (x: U): number => x === unit ? (x as P)[0] + (x as P)[1] : -1; for (const x of all) console.log(f(x));`,
  "as-array": `const f = (x: U): number => { const p = x as number[]; p.push(1); return p.length; }; for (const x of all) console.log(f(x)); console.log(unit.length, other.length);`,
  "destructured-parameter": `const s = ([p, q]: P): number => p * 10 + q; const f = (x: U): number => isUnit(x) ? s(x) : x.length; for (const x of all) console.log(f(x));`,
  "grown-reads": `a.push(9); const f = (x: U): string => isUnit(x) ? x[0] + ":" + x[1] + ":" + x.length : "no" + x.length; for (const x of all) console.log(f(x));`,
  "shrunk-reads": `a.pop(); const f = (x: U): string => isUnit(x) ? x[0] + ":" + x[1] + ":" + x.length : "no" + x.length; for (const x of all) console.log(f(x));`,
  "grown-back": `a.push(9); a.pop(); const f = (x: U): string => { if (!isUnit(x)) return "no"; const [p, q] = x; return p + "," + q; }; for (const x of all) console.log(f(x));`,
  "grown-while-narrowed": `const f = (x: U): string => { if (!isUnit(x)) return "no"; a.push(1); return x[0] + ":" + x.length; }; console.log(f(a), f(unit), unit.length);`,
  written: `const f = (x: U): void => { if (isUnit(x)) x[0] = 40; else x[0] = 50; }; for (const x of [a, other, plain] as U[]) f(x); console.log(unit, other, plain, a);`,
  returned: `const f = (x: U): P => isUnit(x) ? x : [0, 0]; const r = f(a); r[1] = 77; console.log(unit, a, r === unit, f(plain));`,
  "set-of-known": `const s = new Set<U>([unit]); const isK = (x: U): x is P => s.has(x); const f = (x: U): string => { if (isK(x)) { const [p, q] = x; return p + ":" + q; } return x[0] + ";" + x[1]; }; for (const x of all) console.log(f(x));`,
  while: `let x: U = plain; let n = 0; while (!isUnit(x)) { n += x.length; x = a; } console.log(n, x[0], x[1]);`,
  field: `const o: { v: U } = { v: a }; if (isUnit(o.v)) { console.log(o.v[1], o.v.length); const { v: [p, q] } = { v: o.v }; console.log(p, q); }`,
  switch: `const f = (x: U): string => { switch (x) { case unit: return "unit" + x[0] + x.length; case plain: return "plain" + x.length; default: return "d" + x[1]; } }; for (const x of all) console.log(f(x));`,
  generator: `function* g(l: U[]): Generator<P> { for (const x of l) if (isUnit(x)) yield x; } for (const x of g(all)) console.log(x[0], x[1]);`,
};
/** Beside a string: other tests on such a union, and narrowing to two arms. */
const TEXT: Record<string, string> = {
  "array-isarray": `for (const x of all) { if (Array.isArray(x)) console.log(x.length, x[0], x[1]); else console.log(x); }`,
  "array-isarray-then": `const f = (x: U): string => { if (!Array.isArray(x)) return x; if (isUnit(x)) return "unit" + x[0] + x.length; return "arr" + x[0] + x.length; }; for (const x of all) console.log(f(x));`,
  typeof: `for (const x of all) { if (typeof x === "string") console.log("str", x); else if (x === unit) console.log("unit", x[0], x[1], x.length); else console.log(x.length, x[1]); }`,
  "typeof-object": `for (const x of all) { if (typeof x === "object") { console.log(isUnit(x) ? "u" + x[1] : "n" + x[1]); } }`,
  "typeof-after": `const f = (x: U): string => isUnit(x) ? "u" + x[1] : typeof x === "string" ? x : "a" + x.join("-"); for (const x of all) console.log(f(x));`,
  "to-two-arms": `const show = (s: S): string => typeof s === "string" ? s : s[0] + "/" + s[1] + "/" + s.length; const isS = (x: U): x is S => typeof x === "string" || x === unit; const f = (x: U): string => isS(x) ? show(x) : "no" + x.length; for (const x of all) console.log(f(x));`,
  "rest-of-two-arms": `const show = (s: number[] | string): string => typeof s === "string" ? s : s.join("/") + s.length; const f = (x: U): string => isUnit(x) ? "unit" : show(x); for (const x of all) console.log(f(x));`,
  "as-two-arms": `const f = (x: U): string => { if (x !== unit && typeof x !== "string") return "no"; const s = x as S; return typeof s === "string" ? s : "p" + s[0]; }; for (const x of all) console.log(f(x));`,
};
const CLASSES: Record<string, string> = {
  "both-branches": `for (const u of all) console.log(typeof u === "string" ? u : isKnown(u) ? "known" + u.y + u.x + u.name() : "not" + u.x + u.name());`,
  filter: `const l = all.filter(isKnown); console.log(l.length, l.map((x) => x.y + x.name()).join());`,
  asserts: `function must(u: U): asserts u is D { if (!known.has(u)) throw new Error("no"); } const f = (u: U): string => { try { must(u); return "ok" + u.y; } catch (x) { return (x as Error).message; } }; for (const u of all) console.log(f(u));`,
  as: `const f = (u: U): number => u === d ? (u as D).y : -1; for (const u of all) console.log(f(u));`,
  "as-base": `const f = (u: U): string => typeof u === "string" ? u : (u as B).name(); for (const u of all) console.log(f(u));`,
  "to-two-arms": `type S = D | string; const isS = (u: U): u is S => typeof u === "string" || known.has(u); const show = (s: S): string => typeof s === "string" ? s : "D" + s.y; for (const u of all) console.log(isS(u) ? show(u) : "no" + u.x);`,
  destructured: `for (const u of all) if (isKnown(u)) { const { x, y } = u; console.log(x, y); }`,
  written: `for (const u of all) if (isKnown(u)) u.y += 1; console.log(d.y, d2.y);`,
  instanceof: `for (const u of all) if (u instanceof D) console.log("D", u.y, isKnown(u)); else if (typeof u === "string") console.log(u); else console.log("B", u.x);`,
};
/** Programs that declare their own. */
const OWN: Record<string, string> = {
  discriminant: `class B { kind: string = "b"; x = 1; } class D extends B { override kind = "d" as const; y = 2; } type U = B | D; const d = new D(); const b: B = d; const isD = (u: U): u is D => u.kind === "d"; for (const u of [d, b, new B()] as U[]) console.log(isD(u) ? "d" + u.y : "b" + u.x);`,
  "length-discriminant": `type P = [number, number]; type Q = [number, number, number]; type U = P | Q; const f = (u: U): string => u.length === 3 ? "q" + u[2] : "p" + u[1]; console.log(f([1, 2]), f([1, 2, 3])); const p: P = [7, 8]; const a: number[] = p; console.log(f(p), a.length);`,
  "two-tuples": `type P = [number, number]; type Q = [number, number, number]; type U = P | Q | number[]; const p: P = [1, 2]; const q: Q = [1, 2, 3]; const ap: number[] = p; const aq: number[] = q; const isP = (u: U): u is P => u === p; const isQ = (u: U): u is Q => u === q; for (const u of [p, q, ap, aq, [4], [5, 6] as P] as U[]) console.log(isP(u) ? "p" + u[1] : isQ(u) ? "q" + u[2] : "a" + u.length);`,
  readonly: `type P = readonly [string, string]; type U = P | readonly string[]; const k: P = ["a", "b"]; const w: readonly string[] = k; const isK = (x: U): x is P => x === k; const f = (x: U): string => isK(x) ? x[0] + x[1] : x.join("|"); console.log(f(w), f(k), f(["z"]), f(["q", "r"] as P));`,
  "three-classes": `class A { a = 1; } class B extends A { b = 2; } class C extends B { c = 3; } type U = A | B | C; const c = new C(); const l: U[] = [c, c as B, c as A, new B(), new B() as A, new A()]; const isC = (u: U): u is C => u === c; const isB = (u: U): u is B => u !== l[5]; for (const u of l) console.log(isC(u) ? "c" + u.c + u.b : "n" + u.a, isB(u) ? "b" + u.b : "a");`,
  errors: `type U = Error | RangeError | string; const t = new RangeError("t"); const e: Error = t; const isT = (u: U): u is RangeError => u === t; const f = (u: U): string => isT(u) ? "T" + u.message + u.name : "other"; for (const u of [t, e, new Error("e"), new RangeError("r"), "s"] as U[]) console.log(f(u));`,
  "class-values": `class B { x = 1; } class D extends B { y = 2; } type U = typeof B | typeof D | string; const dv: typeof B = D; const known = new Set<U>([D]); const isD = (u: U): u is typeof D => known.has(u); const f = (u: U): string => { if (!isD(u)) return "no"; const k: typeof D = u; const o = new k(); return "D" + o.y + o.x; }; console.log(f(D), f(dv), f(B), f("s"));`,
};

/** A predicate that is wrong about the value: a stop, as before, never a read
 * of it as what it is not. S164 names the one for a tuple read whole after
 * its array changed length. */
const STOPS: Row[] = [
  { id: "stop-longer-array", src: `${PAIR}const liar = (x: U): x is P => x.length > 1; const f = (x: U): number => liar(x) ? x[0] + x[1] : 0; console.log(f(unit), f(a), f(other)); console.log(f(plain));`, fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "3 3 7\n" } },
  { id: "stop-base-object", src: `${CLASS}const liar = (u: U): u is D => typeof u !== "string"; const f = (u: U): number => liar(u) ? u.y : 0; console.log(f(d), f(b), f(d2)); console.log(f(b0));`, fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "2 2 2\n" } },
  { id: "stop-sibling-object", src: `${CLASS}const liar = (u: U): u is D => typeof u !== "string"; const f = (u: U): number => liar(u) ? u.y : 0; console.log(f(b)); console.log(f(e));`, fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "2\n" } },
  { id: "stop-two-arms", src: `${PAIR_TEXT}const isS = (x: U): x is S => true; const show = (s: S): string => typeof s === "string" ? s : "p" + s[0]; const f = (x: U): string => isS(x) ? show(x) : "no"; console.log(f(a), f("q")); console.log(f(plain));`, fence: { text: /a 'number\[\]' value is not representable in the target union/, stdout: "p1 q\n" } },
  { id: "stop-read-whole-when-grown", src: `${PAIR}a.push(9); const f = (x: U): string => { if (!isUnit(x)) return "no"; const [p, q] = x; return p + "," + q; }; console.log(f(plain)); console.log(f(a));`, fence: { text: /reading a whole tuple of 2 elements whose length an array alias changed/, stdout: "no\n" } },
];

/** A program compiled a second time to share its tuple, while an ambient
 * global's union crosses too (lowering-choice.ts; without that `q === made`
 * is false). */
const CROSSED: Row = {
  id: "beside-an-ambient-union-that-crosses",
  files: { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" },
  src: `/// <reference path="./g.d.ts" />
type P = [number, number]; type U = number[] | P | string;
const keep: P = [2, 1]; const none: number[] = [9]; const mk = (c: boolean): P | undefined => c ? keep : undefined;
const arr: number[] = mk(true) ?? none; arr[0] = 5;
const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? made : x);
const q = f(1); if (typeof q !== "number") q.n++; console.log(q === made, made.n, f(-2));
const is = (x: U): x is P => x === keep;
const g = (x: U): string => is(x) ? "k" + x[0] + x[1] : typeof x === "string" ? x : "a" + x.length;
console.log(g(arr), g(keep), g([1]), g("s"), new Set<U>([keep, arr]).size);`,
};

const rows = (kind: string, head: string, programs: Record<string, string>): Row[] =>
  Object.entries(programs).map(([name, src]) => ({ id: `${kind}-${name}`, src: head + src }));

describe.each(["wasm", "wasm-native"] as const)("narrowed to another arm of one object (%s)", (backend) => {
  for (const row of [
    ...rows("tuple", PAIR, TUPLES), ...rows("text", PAIR_TEXT, TEXT), ...rows("class", CLASS, CLASSES), ...rows("own", "", OWN), ...STOPS, CROSSED,
  ]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});
