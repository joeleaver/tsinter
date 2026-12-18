/* `u.f` on a record union whose arms type `f` differently, one of them as
 * a smaller union (a member typed `null` alone is stored as the
 * null/undefined union): exprs/field-read.ts unionArmReads. The programs
 * Node and tsinter agree on are corpus 3226 and 3227; here are values that
 * lie about their type, a slot holding undefined, and the shapes that stay
 * refused, on both WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const READ = `type R = { readonly rows: number[]; readonly on: boolean } | { readonly rows: null; readonly on: boolean };
const read = (s: string): R => JSON.parse(s) as R;`;

/** Prints what a read answers, or the error it throws. */
const SAY = `const say = (f: () => unknown): void => { try { console.log("got", f()); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };`;

/* A receiver whose `!` or `as` hid null or undefined: the read throws
 * Node's TypeError. `R` reads through unionArmReads, `S` through the keyed
 * join. */
const ASSERTED = `type R = { v: number[]; on: boolean } | { v: null; on: boolean };
type S = { v: number } | { v: string };
type A = { b?: R; s?: S };
${SAY}`;

const ROWS: Row[] = [
  {
    id: "asserted-map-miss",
    src: `${ASSERTED}
const m = new Map<string, R>([["a", { v: [1], on: true }]]);
try { console.log(m.get("b")!.v === null ? "null" : "not null"); } catch { console.log("threw"); }
const s = new Map<string, S>([["a", { v: 1 }]]);
for (const k of ["a", "b"]) { say(() => m.get(k)!.v); say(() => s.get(k)!.v); }`,
  },
  {
    id: "asserted-undefined",
    src: `${ASSERTED}
const r = (x: R | undefined) => x!.v;
const k = (x: R | undefined) => x!["v"];
const s = (x: S | undefined) => x!.v;
for (const x of [undefined, { v: [1], on: true }, { v: null, on: false }] as (R | undefined)[]) { say(() => r(x)); say(() => k(x)); }
for (const x of [undefined, { v: 1 }, { v: "s" }] as (S | undefined)[]) say(() => s(x));`,
  },
  {
    id: "asserted-null",
    src: `${ASSERTED}
const r = (x: R | null) => x!.v;
const s = (x: S | null) => x!.v;
const both = (x: R | null | undefined) => x!.v;
say(() => r(null)); say(() => r({ v: null, on: true }));
say(() => s(null)); say(() => s({ v: "s" }));
say(() => both(null)); say(() => both(undefined)); say(() => both({ v: [3], on: true }));`,
  },
  {
    id: "cast-drops-the-unit-arm",
    src: `${ASSERTED}
const r = (x: R | undefined) => (x as R).v;
const s = (x: S | null) => (x as S).v;
const angle = (x: R | null) => (<R>x).v;
say(() => r(undefined)); say(() => r({ v: null, on: true }));
say(() => s(null)); say(() => s({ v: 1 }));
say(() => angle(null)); say(() => angle({ v: [1], on: true }));`,
  },
  {
    // `!` does not end an optional chain; parentheses do.
    id: "asserted-in-a-chain",
    src: `${ASSERTED}
const endedR = (a?: A) => (a?.b!).v;
const endedS = (a?: A) => (a?.s!).v;
const openR = (a?: A) => a?.b!.v;
const openS = (a?: A) => a?.s!.v;
for (const a of [undefined, { b: { v: [1], on: true }, s: { v: 1 } }, { b: { v: null, on: true }, s: { v: "z" } }] as (A | undefined)[]) {
  say(() => endedR(a)); say(() => endedS(a)); say(() => openR(a)); say(() => openS(a));
}
say(() => endedR({})); say(() => endedS({}));`,
  },
  {
    // Only the link before the `?.` short-circuits: a missing member after
    // it was asserted present, and its read throws.
    id: "missing-member-asserted-in-an-open-chain",
    src: `type R = { v: number[] } | { v: null };
type A = { b?: R; c: R | null };
${SAY}
const b = (a?: A) => a?.b!.v;
const k = (a?: A) => a?.b!["v"];
const c = (a?: A) => a?.c!.v;
for (const a of [undefined, { c: null }, { b: { v: [1] }, c: { v: [2] } }, { b: { v: null }, c: { v: null } }] as (A | undefined)[]) {
  say(() => b(a)); say(() => k(a)); say(() => c(a));
}`,
  },
  {
    id: "satisfies-around-an-assertion",
    src: `type R = { v: number[] } | { v: null };
${SAY}
const u = (x: R | undefined) => (x! satisfies R).v;
const n = (x: R | null) => ((x as R) satisfies R).v;
say(() => u(undefined)); say(() => u({ v: null })); say(() => u({ v: [1] }));
say(() => n(null)); say(() => n({ v: null })); say(() => n({ v: [1] }));`,
  },
  {
    id: "element-past-the-end",
    src: `${ASSERTED}
const rs: R[] = [{ v: [1], on: true }, { v: null, on: false }];
const ss: S[] = [{ v: 1 }, { v: "a" }];
const mixed: ({ v: number[] } | { v: string })[] = [{ v: [1] }, { v: "a" }];
for (const i of [0, 1, 2]) {
  say(() => rs[i].v); say(() => rs[i]!.v); say(() => ss[i].v); say(() => mixed[i].v);
}`,
  },
  {
    // Node prints the 5; the checked cast has no arm for it (S122).
    id: "parsed-fits-neither-arm",
    src: `${READ}\nconsole.log("start");\nconst r = read('{"rows":5,"on":true}');\nconsole.log(r.rows === null);`,
    fence: { text: /expected object \| object at \$.*SC1100/, stdout: "start\n" },
  },
  {
    // The member is absent, so the value is not null and the narrowing
    // takes the array arm, which it does not hold (S122, GH #126).
    id: "absent-member-narrowed",
    src: `${READ}\nconst r = read('{"on":true}');\nconsole.log(r.rows, r.rows === null);
try { if (r.rows !== null) console.log(r.rows.length); } catch { console.log("caught"); }`,
    fence: { text: /a value narrowed to one member of a union holds another member.*SC1100/, stdout: "undefined false\n" },
  },
  {
    // An array slot holding undefined (S119) is neither null nor an array.
    id: "undefined-in-the-array-slot",
    src: `type R = { rows: number[]; on: boolean } | { rows: null; on: boolean };
const bad = undefined as unknown as number[];
const f = (b: boolean): R => b ? { rows: bad, on: true } : { rows: null, on: false };
for (const b of [true, false]) {
  const r = f(b);
  console.log(r.rows === null, r.rows === undefined, r.rows == null, r.rows);
  try { if (r.rows !== null) console.log(r.rows.length); } catch (e) { console.log((e as Error).message); }
}`,
  },
  {
    id: "two-class-arms",
    src: `class C { rows: number[] = [1]; m = 1; }
class D { rows: null = null; z = "s"; }
const f = (b: boolean): C | D => b ? new C() : new D();
for (const b of [true, false]) { const u = f(b); console.log(u.rows); if (u.rows === null) console.log(u.z); else console.log(u.m, u.rows.length); }`,
  },
  {
    id: "class-arm-beside-record-refuses",
    src: `class C { rows: number[] = [1]; }
const f = (b: boolean): C | { rows: null } => b ? new C() : { rows: null };
console.log(f(true).rows === null);`,
    refuses: /^SC1090$/,
  },
  {
    id: "accessor-arm-refuses",
    src: `type R = { get rows(): number[]; on: boolean } | { rows: null; on: boolean };
const f = (b: boolean): R => b ? { get rows() { return [1]; }, on: true } : { rows: null, on: false };
console.log(f(true).rows === null);`,
    refuses: /^SC1090$/,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a member a union's arms type differently (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
