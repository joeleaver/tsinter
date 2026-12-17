/* A narrowed read decides the member, not the layout (GH #660,
 * docs/design/narrowing-after-calls.md §5.3, SEMANTICS.md S122).
 *
 *   issue      the issue's five programs: a replacement stops by name;
 *   same       the same program, replaced by another value of the narrowed
 *              member, runs as in Node: the test is no refusal;
 *   wide       a use nothing about the member is derived from keeps Node's
 *              answer for the replacement (a whole-union parameter, a text);
 *   names      two arms with one layout under other field names: passed,
 *              returned or printed whole, the value keeps its own; a copy
 *              has the narrowed type and stops by the tag (with the overlay
 *              it has the declared one, and Node's answer);
 *   unknown    a discriminant no member has is not the narrowed member;
 *   kept       several members kept: each its own value, the left-out stops;
 *   nested     a discriminant inside a record the value holds, and one that
 *              may be missing;
 *   lacks      a member without the field the use reads takes nothing from
 *              the ones that have it; itself it stops, whether its own
 *              field is in that place (slot, optional) or it holds another
 *              literal there (literal);
 *   getter     a getter is read once, and the test reads no accessor.
 *
 * Where no field tells the members apart: narrowing-kept.test.ts.
 *
 * Every row equals Node (spawned at test time), or stops after printing
 * Node's prefix, on both WasmGC lanes, with the overlay off and on. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const M = "const m = { a: 1 };";
const TAKE = "const take = (o: A): void => { const t = o.k; console.log(t, m[t]); };";
const SHARED = "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number };";

const NAMES = `type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; m: number; n: number };
let s: A | B = { k: 'a', n: 1, q: 1 } as A | B;
const toV = (): void => { s = { k: 'b', m: 3, n: 2 }; };`;

const escape = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const stopped = (ref: string, assumed: string, why: string, line: number): RegExp =>
  new RegExp(`^tsinter: unsupported: '${escape(ref)}' was narrowed to '${escape(assumed)}', ${why} \\(SEMANTICS\\.md S122\\) \\[SC1100 at [^\\]]*main\\.ts:${line}\\]$`);
const replaced = (ref: string, assumed: string, line: number): RegExp =>
  stopped(ref, assumed, `and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${escape(assumed)}'`, line);
/** `overlayRuns`: with the overlay on, Node's answer instead of the stop. */
const ROWS: (Row & { overlayRuns?: true })[] = [
  {
    id: "issue-shared",
    src: `${M}\n${SHARED}\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst toV = (): void => { s = { k: 'b', n: 2 }; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); }`,
    fence: { text: replaced("s", "A", 6), stdout: "" },
  },
  {
    id: "issue-wider",
    src: `${M}\ntype A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number };\nlet s: A | B = { k: 'a', n: 1, q: 1 } as A | B;\nconst v = { k: 'b' as const, n: 2, q: 3 };\nconst toV = (): void => { s = v; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); }`,
    fence: { text: replaced("s", "A", 7), stdout: "" },
  },
  {
    id: "issue-optional",
    src: `${M}\ntype A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; m?: string };\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst v: { k: 'b'; n: number } = { k: 'b', n: 2 };\nconst toV = (): void => { s = v; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); }`,
    fence: { text: replaced("s", "A", 7), stdout: "" },
  },
  {
    id: "issue-json",
    src: `${M}\ntype A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; q: number };\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst toV = (): void => { s = JSON.parse('{"k":"b","n":2,"q":3}') as A | B; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); }`,
    fence: { text: replaced("s", "A", 6), stdout: "" },
  },
  {
    id: "issue-member",
    src: `${M}\ntype A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number; z: string };\nlet s: A | B = { k: 'a', n: 1, q: 1 } as A | B;\nconst toV = (): void => { s = { k: 'b', n: 1, z: '' }; };\nif (s.k === 'a') { toV(); const t = s.k; console.log(t, m[t]); }`,
    fence: { text: replaced("s", "A", 5), stdout: "" },
  },
  {
    id: "same",
    src: `${M}\n${SHARED}\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst toV = (): void => { s = { k: 'a', n: 2 }; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); const c = s; const k = c.k; console.log(m[k], c.n); }`,
  },
  {
    id: "wide",
    src: `${SHARED}\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst toV = (): void => { s = { k: 'b', n: 2 }; };\nconst any = (o: A | B): void => { console.log(o.k, o.n); };\nconst all = { a: 'x', b: 'y' };\nif (s.k === 'a') { toV(); any(s); console.log(s, s.n, \`\${s.k}\`, all[s.k]); const c = s; console.log(c.k); }`,
  },
  {
    id: "names",
    src: `${NAMES}\nconst any = (o: A | B): void => { console.log(o); };\nconst get = (): A | B => { if (s.k === 'a') { toV(); return s; } return s; };\nif (s.k === 'a') { toV(); console.log(s.k); console.log(s, JSON.stringify(s)); any(s); }\ns = { k: 'a', n: 1, q: 1 };\nconsole.log(get());`,
  },
  {
    id: "names-copy",
    src: `${NAMES}\nif (s.k === 'a') { toV(); const c = s; console.log(c.k); }`,
    fence: { text: replaced("s", "A", 4), stdout: "" },
    overlayRuns: true,
  },
  {
    id: "unknown",
    src: `${M}\n${SHARED}\nlet s: A | B = { k: 'a', n: 1 } as A | B;\nconst toV = (): void => { s = JSON.parse('{"k":"zz","n":2}') as A | B; };\n${TAKE}\nif (s.k === 'a') { toV(); take(s); }`,
    fence: { text: replaced("s", "A", 6), stdout: "" },
  },
  {
    id: "kept",
    src: `const m = { a: 1, b: 2 };\ntype A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; s: string }; type C = { k: 'c'; n: number; z: boolean };\nlet s: A | B | C = { k: 'a', n: 1 } as A | B | C;\nconst take = (o: A | B): void => { const t = o.k; console.log(t, m[t]); };\nfunction go(v: A | B | C): void {\n  const put = (): void => { s = v; };\n  s = { k: 'a', n: 1 } as A | B | C;\n  if (s.k !== 'c') { put(); take(s); }\n}\ngo({ k: 'a', n: 5 }); go({ k: 'b', n: 5, s: 'q' }); go({ k: 'c', n: 5, z: true });`,
    fence: { text: replaced("s", "A | B", 8), stdout: "a 1\nb 2\n" },
  },
  {
    id: "nested",
    src: `${M}\ntype A = { j: 1; i: { k?: 'a' }; n: number }; type B = { j: 1; i: { k: 'b' }; n: number };\nlet s: A | B = { j: 1, i: { k: 'a' }, n: 1 } as A | B;\nfunction go(v: A | B): void {\n  const put = (): void => { s = v; };\n  s = { j: 1, i: { k: 'a' }, n: 1 } as A | B;\n  const isA = (o: A | B): o is A => o.i.k !== 'b';\n  if (isA(s)) { put(); const c = s; const t = c.i.k ?? 'a'; console.log(m[t], c.n); }\n}\ngo({ j: 1, i: {}, n: 2 } as A); go({ j: 1, i: { k: 'b' }, n: 3 });`,
    fence: { text: replaced("s", "A", 8), stdout: "1 2\n" },
  },
  {
    id: "lacks",
    src: `type R1 = { k: 'a'; n: number }; type R2 = { k: 'b'; n: number }; type R3 = { k: 'c' };\nlet s: R1 | R2 | R3 = { k: 'a', n: 1 } as R1 | R2 | R3;\nconst go = (v: R1 | R2 | R3): void => {\n  const put = (): void => { s = v; };\n  s = { k: 'a', n: 1 } as R1 | R2 | R3;\n  if (s.k === 'a') { put(); console.log(s.n); const { n } = s; console.log(n + 1); }\n};\nconst v = { k: 'c' as const, n: 9 };\ngo({ k: 'a', n: 3 }); go({ k: 'b', n: 2 }); go(v);`,
  },
  {
    id: "lacks-nested",
    src: `type R1 = { k: 'a'; l: string[]; i: { v: number } }; type R2 = { k: 'b'; l: string[]; i: { v: number } }; type R3 = { k: 'c'; z: boolean };\nlet s: R1 | R2 | R3 = { k: 'a', l: ['p'], i: { v: 1 } } as R1 | R2 | R3;\nconst go = (v: R1 | R2 | R3): void => {\n  const put = (): void => { s = v; };\n  s = { k: 'a', l: ['p'], i: { v: 1 } } as R1 | R2 | R3;\n  if (s.k === 'a') { put(); console.log(s.l.length, s.l[0], s.i.v); }\n};\ngo({ k: 'b', l: ['q', 'r'], i: { v: 2 } });`,
  },
  {
    id: "lacks-slot",
    src: `type R1 = { k: 'a'; n: number }; type R2 = { k: 'b'; n: number }; type R3 = { k: 'c'; z: number };\nlet s: R1 | R2 | R3 = { k: 'a', n: 1 } as R1 | R2 | R3;\nconst go = (v: R1 | R2 | R3): void => {\n  const put = (): void => { s = v; };\n  s = { k: 'a', n: 1 } as R1 | R2 | R3;\n  if (s.k === 'a') { put(); console.log(s.n); }\n};\ngo({ k: 'b', n: 2 }); go({ k: 'c', z: 7 });`,
    fence: { text: replaced("s", "R1", 6), stdout: "2\n" },
  },
  {
    id: "lacks-optional",
    src: `type R1 = { k: 'a'; n?: number }; type R2 = { k: 'b'; n?: number }; type R3 = { k: 'c'; z?: number };\nlet s: R1 | R2 | R3 = { k: 'a', n: 1 } as R1 | R2 | R3;\nconst go = (v: R1 | R2 | R3): void => {\n  const put = (): void => { s = v; };\n  s = { k: 'a', n: 1 } as R1 | R2 | R3;\n  if (s.k === 'a') { put(); console.log(s.n); }\n};\ngo({ k: 'b', n: 2 }); go({ k: 'c', z: 7 });`,
    fence: { text: replaced("s", "R1", 6), stdout: "2\n" },
  },
  {
    id: "lacks-literal",
    src: `const m = { 1: 'one' };\ntype R1 = { k: 'a'; n: 1 }; type R2 = { k: 'b'; n: 1 }; type R3 = { k: 'c' };\nlet s: R1 | R2 | R3 = { k: 'a', n: 1 } as R1 | R2 | R3;\nconst go = (v: R1 | R2 | R3): void => {\n  const put = (): void => { s = v; };\n  s = { k: 'a', n: 1 } as R1 | R2 | R3;\n  if (s.k === 'a') { put(); const t = s.n; console.log(t, m[t]); }\n};\nconst v = { k: 'c' as const, n: 2 };\ngo({ k: 'a', n: 1 }); go(v);`,
    fence: { text: replaced("s", "R1", 7), stdout: "1 one\n" },
  },
  {
    id: "getter",
    src: `${M}\n${SHARED}\nlet reads = 0;\nclass H { v: A | B = { k: 'a', n: 1 }; get s(): A | B { reads++; return this.v; } put(v: A | B): void { this.v = v; } }\nconst h = new H();\nif (h.s.k === 'a') { h.put({ k: 'a', n: 2 }); const c = h.s; const t = c.k; console.log(m[t], c.n, reads); }\nif (h.s.k === 'a') { h.put({ k: 'b', n: 2 }); const c = h.s; const t = c.k; console.log(m[t]); }`,
    fence: { text: replaced("h.s", "A", 7), stdout: "1 2 2\n" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`a narrowed read's member (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const { overlayRuns, fence, ...row } of ROWS) {
        const at: Row = { ...row, ...(overlay ? { narrowingOverlay: true } : {}), ...(fence === undefined || (overlay && overlayRuns === true) ? {} : { fence }) };
        test(row.id, () => check(at, backend), 120_000);
      }
    });
  }
}
