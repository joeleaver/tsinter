/* Unit N4b of docs/design/narrowing-after-calls.md: the lowerings a
 * declared union needs once the narrowing overlay types a stale read by
 * it, written out here as ordinary unions (they are ordinary missing
 * lowerings). One row per property, on both WasmGC lanes, each equal to
 * Node:
 *
 *   and-*        `u && v` whose result leaves out u's always-truthy arms
 *                (exprs/logical-union.ts): every arm truthy, a unit arm,
 *                a number arm (NaN, -0, 0n), the right evaluated only when
 *                u is truthy;
 *   write-*      `=`, `+=`, `++`/`--` on a member every arm of a record
 *                union shares (exprs/union-field-write.ts), each arm
 *                written, JS's evaluation order;
 *   destr-*      `const { n } = u` over a record union
 *                (stmts/binding-pattern-object.ts), defaults included;
 *                arms typing the member differently keep SC1031;
 *   json-*       JSON.stringify of a union with an undefined arm
 *                (builtins/json.ts): undefined is the undefined value; a
 *                non-JSON-safe arm beside it keeps the general refusal;
 *   overlay-*    the same uses of a narrowed read a call replaced, built
 *                with the overlay: the read is typed as declared and
 *                lowers here, with nothing put back. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const RECS = `type R1 = { k: 'a'; n: number; s: string };
type R2 = { k: 'b'; m: string; n: number; s: string };
function pr(i: number): R1 | R2 { return i > 0 ? { k: 'a', n: 1, s: 'p' } : { k: 'b', m: 'z', n: 2, s: 'q' }; }`;

const ROWS: Row[] = [
  {
    id: "and-all-truthy",
    src: `${RECS}\nconsole.log(pr(1) && 1, pr(0) && 'r');`,
  },
  {
    id: "and-unit-arm",
    src: `class B { n = 1; }
function pb(i: number): B | null { return i > 0 ? new B() : null; }
console.log(pb(1) && 1, pb(0) && 1, pb(1) && 'q');`,
  },
  {
    id: "and-number-arm",
    src: `class B { n = 1; }
function pn(i: number): B | number { return i > 0 ? new B() : i; }
console.log(pn(1) && 7, pn(0) && 7, pn(-1) && 7);`,
  },
  {
    id: "and-falsy-values",
    src: `class B { n = 1; }
const v: (B | number)[] = [new B(), NaN, -0, 0, 2];
const w: (B | bigint)[] = [new B(), 0n, 3n];
for (const x of v) { const r = x && 'y'; console.log(typeof r, Object.is(r, -0), r); }
for (const x of w) console.log(String(x && 'y'));`,
  },
  {
    id: "and-string-unit-arms",
    src: `class B { n = 1; }
function ps(i: number): B | string | undefined { return i > 1 ? new B() : i > 0 ? '' : undefined; }
console.log(ps(2) && 5, JSON.stringify(ps(1) && 5), ps(0) && 5);`,
  },
  {
    id: "and-right-lazy",
    src: `class B { n = 1; }
function pb(i: number): B | null { return i > 0 ? new B() : null; }
let calls = 0;
const one = (): number => { calls++; return 1; };
const a = pb(0) && one();
const b = pb(1) && one();
console.log(a, b, calls);`,
  },
  {
    id: "write-assign",
    src: `${RECS}\nconst x = pr(1); const y = pr(0);\nx.n = 7; y.n = 8; y.s = 'w';\nconsole.log(JSON.stringify(x), JSON.stringify(y));`,
  },
  {
    id: "write-compound",
    src: `${RECS}\nconst x = pr(1); const y = pr(0);\nx.n += 5; y.n *= 3; x.s += '!'; y.s += x.s;\nconsole.log(x.n, y.n, x.s, y.s);`,
  },
  {
    id: "write-inc-dec",
    src: `${RECS}\nconst x = pr(1); const y = pr(0);\nx.n++; ++x.n; y.n--; --y.n;\nconsole.log(x.n, y.n);`,
  },
  {
    id: "write-order",
    src: `${RECS}\nconst order: string[] = [];\nconst y = pr(0);\nconst recv = (): R1 | R2 => { order.push('recv'); return y; };\nconst val = (v: number): number => { order.push('val'); return v; };\nrecv().n = val(40);\nconsole.log(y.n, order.join());`,
  },
  {
    id: "destr",
    src: `${RECS}\nconst { n, k, s } = pr(1);\nconst { n: n2, s: s2 } = pr(0);\nconsole.log(n, k, s, n2, s2);\nfor (const { n: e } of [pr(1), pr(0)]) console.log(e);`,
  },
  {
    id: "destr-default",
    src: `type Q1 = { k: 'a'; n: number; t?: string }; type Q2 = { k: 'b'; m: string; n: number; t?: string };
function pq(i: number): Q1 | Q2 { return i > 0 ? { k: 'a', n: 1 } : { k: 'b', m: 'z', n: 2, t: 'q' }; }
const { t = 'dflt' } = pq(1);
const { t: t2 = 'dflt' } = pq(0);
console.log(t, t2);`,
  },
  {
    id: "json-number-undefined",
    src: `function pick(i: number): number | undefined { return i > 0 ? 3 : undefined; }
const a = JSON.stringify(pick(1));
const b = JSON.stringify(pick(0));
console.log(a, b, typeof b, b === undefined);`,
  },
  {
    id: "json-union-undefined-indent",
    src: `function ps(i: number): number | string | undefined { return i > 1 ? 3 : i > 0 ? 's' : undefined; }
console.log(JSON.stringify(ps(2)), JSON.stringify(ps(1)), JSON.stringify(ps(0)), JSON.stringify(ps(1), null, 2));`,
  },
  {
    // The program the json-dyn and optional-fields diagnostics pinned as
    // SC1090 before N4b, run: the undefined answer flows on as a value.
    id: "json-string-undefined",
    src: `function mkMaybe(i: number): string | undefined { return i > 0 ? 'a"b' : undefined; }
const s = JSON.stringify(mkMaybe(0));
const t = JSON.stringify(mkMaybe(1));
console.log(s, typeof s, s === undefined, 'x' + s, t, t.length);
try { console.log(s.length); } catch (e) { console.log((e as Error).name); }`,
  },
  {
    // Narrowing past undefined leaves a function: not JSON-safe, so the
    // general wording, not the undefined-arm one.
    id: "json-undefined-fn-refuses",
    src: `function p(i: number): (() => number) | undefined { return i ? () => 1 : undefined; }\nconsole.log(JSON.stringify(p(1)));`,
    refuses: /^SC1090$/, // the wording is pinned by tests/diagnostics/json-dyn.ts
  },
  {
    // The arms type the member differently: the union-source fence stays.
    id: "destr-mixed-type-refuses",
    src: `type A = { k: 'a'; b: string }; type B = { k: 'b'; b: number };
function p(i: number): A | B { return i ? { k: 'a', b: 's' } : { k: 'b', b: 4 }; }
const { b } = p(1); console.log(b);`,
    refuses: /^SC1031$/, // the wording is pinned by tests/diagnostics/destructuring-fences.ts
  },
];

/** A narrowed read the writer `put` replaced, then used. */
const REPLACED = `type R1 = { k: 'a'; n: number; s: string; a: number };
type R2 = { k: 'b'; n: number; s: string; b: number };
let x: R1 | R2 = { k: 'a', n: 1, s: 'p', a: 11 };
const put = (): void => { x = { k: 'b', n: 2, s: 'q', b: 22 }; };`;

const OVERLAY_ROWS: Row[] = [
  { id: "overlay-and", src: `${REPLACED}\nfunction go(): void { if (x.k === 'a') { put(); console.log(x && 1); } }\ngo();` },
  { id: "overlay-inc", src: `${REPLACED}\nfunction go(): void { if (x.k === 'a') { put(); x.n++; console.log(x.n, JSON.stringify(x)); } }\ngo();` },
  { id: "overlay-compound", src: `${REPLACED}\nfunction go(): void { if (x.k === 'a') { put(); x.n += 4; console.log(x.n); } }\ngo();` },
  { id: "overlay-destr", src: `${REPLACED}\nfunction go(): void { if (x.k === 'a') { put(); const { n } = x; console.log(n); } }\ngo();` },
  {
    id: "overlay-json",
    src: `let v: number | undefined = 1;\nconst put = (): void => { v = undefined; };\nfunction go(): void { if (v !== undefined) { put(); console.log(JSON.stringify(v)); } }\ngo();`,
  },
].map((r) => ({ ...r, narrowingOverlay: true as const, overlay: { widened: 1, putBack: 0 } }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N4b union value lowerings (${backend})`, () => {
    for (const row of [...ROWS, ...OVERLAY_ROWS]) test(row.id, () => check(row, backend), 120_000);
  });
}
