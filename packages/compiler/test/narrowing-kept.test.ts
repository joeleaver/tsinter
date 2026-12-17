/* A use whose member no field of the value tells asks whether the value was
 * replaced since it was narrowed (GH #660, SEMANTICS.md S122,
 * src/frontend/lowering/narrowing-kept.ts). `A` and `B` differ only in the
 * text an array holds.
 *
 * Not replaced, so Node's answer:
 *   same, loop, path, await, yield, closure, closure-after (the variable's
 *   last write), param, meet, assign, while, getter (read as often as in
 *   Node), element.
 * Replaced, so a stop by name after Node's prefix:
 *   replaced   by a call;
 *   relook     a read after the replacement, narrower already, must not be
 *              taken for the value the test was of;
 *   path-parent the object the path is read through;
 *   await-put  while the function was suspended;
 *   late       by the loop that made a closure, while that is suspended;
 *   compared, declared, stored  the type comes from another reference,
 *              itself replaced;
 *   aliased    the test was of a const made before the replacement, with a
 *              read in between.
 *   other-tag  (not replaced) a value stored under another member's tag
 *              stops at its first use: no member test's doing.
 *
 * Both WasmGC lanes, the overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const HEAD = `type A = { n: number; l: 'a'[] }; type B = { n: number; l: 'b'[] }; type T = A | B;
const m = { a: 1 }; const isA = (o: T): o is A => (o.l[0] as string) === 'a';
const use = (o: A): void => { const t = o.l[0]!; console.log(t, m[t]); };
const a = (): T => ({ n: 1, l: ['a'] }) as T; const b = (): T => ({ n: 2, l: ['b'] }) as T; const mk = (): A => ({ n: 5, l: ['a'] });
let g: T = a(); const put = (): void => { g = b(); }; const no = (): void => { if (Date.now() < 1) put(); };
`;
const LINE = 6;

const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const undecided = (ref: string): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${escape(ref)}' was narrowed to 'A', a write the checker did not track \\(such as one inside a called function\\) may have replaced it since, and no field tells 'A' from the other members of its union at run time \\(SEMANTICS\\.md S122\\) \\[SC1100 at [^\\]]*main\\.ts:${LINE}\\]$`,
  );
const node = (id: string, body: string): Row => ({ id, src: HEAD + body });
const stops = (id: string, ref: string, stdout: string, body: string): Row => ({ id, src: HEAD + body, fence: { text: undecided(ref), stdout } });

const ROWS: Row[] = [
  node("same", "if (isA(g)) { no(); use(g); }"),
  node("loop", "for (let i = 0; i < 3; i++) { if (isA(g)) { no(); use(g); } if (i === 1) put(); }"),
  node("path", "class C { p: { s: T } = { s: a() }; no(): void {} go(): void { if (isA(this.p.s)) { this.no(); use(this.p.s); } } } new C().go();"),
  node("await", "const f = async (): Promise<void> => { if (isA(g)) { await Promise.resolve(); use(g); } }; f().then(() => f());"),
  node("yield", "function* f(): Generator<number> { if (isA(g)) { yield 1; use(g); } } for (const v of f()) console.log(v);"),
  node("closure", "const run = (f: () => void): void => f(); const h = (x: T): void => { if (isA(x)) { no(); run(() => use(x)); } }; h(a());"),
  node("closure-after", "const run = (f: () => void): void => f(); const h = (): void => { let x: T = b(); x = a(); if (isA(x)) { no(); run(() => use(x)); } }; h();"),
  node("param", "const h = (x: T): void => { if (isA(x)) { x.l.push('a'); no(); use(x); } }; h(a());"),
  node("meet", "if (Date.now() > 1) { if (!isA(g)) throw new Error('x'); no(); } else { g = mk(); no(); } use(g);"),
  node("assign", "class C { s: T = b(); no(): void {} go(): void { this.s = mk(); this.no(); use(this.s); } } new C().go(); g = mk(); no(); use(g); let u: T = mk(); const set = (): void => { if (Date.now() < 1) u = b(); }; set(); use(u);"),
  node("while", "let i = 0; const next = (): T | null => (i++ < 2 ? a() : null); let x: T | null; const un = (): void => { if (Date.now() < 1) x = b(); }; while ((x = next()) !== null && isA(x)) { un(); use(x); }"),
  node("getter", "class C { c = 0; v: T = a(); get s(): T { this.c++; return this.v; } no(): void {} go(): void { if (isA(this.s)) { this.no(); use(this.s); } console.log(this.c); } } new C().go();"),
  node("element", "const xs: T[] = [a(), b(), a()]; for (let i = 0; i < 3; i++) { const j = i; if (isA(xs[j])) { no(); use(xs[j]); } }"),
  stops("replaced", "g", "a 1\n", "if (isA(g)) { no(); use(g); put(); use(g); }"),
  stops("relook", "g", "", "if (isA(g)) { put(); if (g.n > 0) use(g); }"),
  stops("path-parent", "this.p.s", "a 1\n", "class C { p: { s: T } = { s: a() }; rep(): void { this.p = { s: b() }; } go(): void { if (isA(this.p.s)) { use(this.p.s); this.rep(); use(this.p.s); } } } new C().go();"),
  stops("await-put", "g", "", "const f = async (): Promise<void> => { if (isA(g)) { await Promise.resolve(); use(g); } }; void f(); put();"),
  stops("late", "x", "", "const h = (): void => { let x: T = b(); for (let i = 0; i < 2; i++) { x = i === 0 ? a() : b(); void (async (): Promise<void> => { if (isA(x)) { await Promise.resolve(); use(x); } })(); } }; h();"),
  stops("compared", "x", "", "const h = (x: T): void => { if (isA(g)) { put(); if (x === g) use(x); } }; const z = b(); const put2 = (): void => { g = z; }; const h2 = (x: T): void => { if (isA(g)) { put2(); if (x === g) use(x); } }; h(z); g = a(); h2(z);"),
  stops("declared", "z", "", "if (isA(g)) { put(); const z: T = g; use(z); }"),
  stops("stored", "y", "", "let y: T = b(); if (isA(g)) { put(); y = g; use(y); }"),
  stops("aliased", "this.s", "2\n", "class C { readonly s: T; no(): void {} constructor() { this.s = a(); const is = isA(this.s); this.s = b(); this.no(); console.log(this.s.n); if (is) { this.no(); use(this.s); } } } new C();"),
  {
    id: "other-tag",
    src: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number };\nconst v = { k: 'b' as const, n: 2, q: 3 }; let s: A | B = v;\nconst take = (o: B): void => { console.log(o); };\nif (s.k === 'b') take(s);",
    fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`a narrowed value no field tells (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const row of ROWS) test(row.id, () => check({ ...row, ...(overlay ? { narrowingOverlay: true } : {}) }, backend), 120_000);
    });
  }
}
