/* Reads narrowed to a value (`"a"`, `true`) have no check at run time, so
 * the overlay puts one back only where an error needs it
 * (src/frontend/overlay/put-back.ts checkedFirst, needed;
 * docs/design/narrowing-after-calls.md §5.2). In each program one expression
 * reads two replaced variables and only one of them causes its error; the
 * other is used at its narrowed value, so it would answer 1, with no stop,
 * if it was put back too.
 *
 * Without the overlay these programs are wrong (§5.3, limits), so there are
 * no rows for that. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `class B { n = 1 }
let z: B | null = new B();
let s: 'a' | 'b' = 'a'; let t: 'a' | 'b' = 'a'; let u: boolean = true;
const put = (): void => { z = null; s = 'b'; t = 'b'; u = false; };
const o = { a: 1, b: 2 }; const k = { a: 1, b: 2 } as const; const yes = [1].length === 1;
`;

const ROWS: [id: string, src: string, overlay: NonNullable<Row["overlay"]>][] = [
  ["beside a class", "if (z && s === 'a') { put(); const q: B | number = yes ? o[s] : z; console.log(q); }", { widened: 1, putBack: 1 }],
  ["of a literal type itself", "if (z && s === 'a') { put(); const q: B | number = yes ? k[s] : z; console.log(q); }", { widened: 1, putBack: 1 }],
  ["a boolean", "if (z && u === true) { put(); const q: B | number = yes ? (u ? 1 : 2) : z; console.log(q); }", { widened: 1, putBack: 1 }],
  ["beside another value", "if (s === 'a' && t === 'a') { put(); const q: number | 'a' = yes ? o[t] : s; console.log(q); }", { widened: 1, putBack: 1 }],
  ["before another value", "if (s === 'a' && t === 'a') { put(); const q: number | 'a' = yes ? o[s] : t; console.log(q); }", { widened: 1, putBack: 1 }],
  ["two errors at once", "if (z && s === 'a' && t === 'a') { put(); const q: B | number = yes ? o[s] : z; const r: number | 'a' = yes ? o[s] : t; console.log(q, r); }", { widened: 2, putBack: 2 }],
  ["both needed", "if (s === 'a' && t === 'a') { put(); const q: number | 'a' = yes ? s : t; console.log(q); }", { putBack: 2 }],
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`values are put back last (${backend})`, () => {
    for (const [id, body, overlay] of ROWS) test(id, () => check({ id: id.replaceAll(" ", "-"), src: PRE + body, narrowingOverlay: true, overlay }, backend), 120_000);
  });
}
