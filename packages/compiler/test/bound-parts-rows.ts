/* Programs whose assignment target has a key that refuses in a function's
 * dynamic-arm copy (bound-parts-leftover.test.ts). */
import type { Row } from "./top10-paperclip-rows.js";

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, target: "ES2023", module: "NodeNext", moduleResolution: "NodeNext", allowJs: true, skipLibCheck: true } });

/** `take` makes the pass try dynamic-arm copies; `write` is in `other`, whose
 * copy refuses it (a spread of a dynamic value into Math.max). With `tag`, an
 * array type gets a named member, so that one more pass follows. */
function row(id: string, write: string, call: string, tag = true): Row {
  return { id, files: {
    "tsconfig.json": TSCONFIG,
    "lib.js": `/** @type {any} */ const store = {};
/** @param {() => number} f */ function mk(f) { f(); return { m: store }; }
/** @param {{n: number, a: number[]}} o */
export function take(o) { o.n++; return o.n; }
/** @param {{n: number, a: number[]}} o */
export function other(o) { ${write} return Object.keys(store).join(); }
`,
    "main.ts": `import { take, other } from "./lib.js";
${tag ? `interface Tagged extends Array<boolean> { tag?: string }
const t: Tagged = [true]; t.tag = "x"; console.log(t.length);
` : ""}const kept: any[] = [JSON.parse('{"n":1,"a":[1,2]}')];
console.log(take(kept[0]), kept[0].n);
const e: any = { n: 1, a: [1, 2] };
${call}
console.log([3, 4].map((x) => x * 2).join());
`,
  } };
}

const CALL = "console.log(other(e));";
const UNREACHED = "if (kept.length > 5) console.log(other(e));";
const NUMBER_KEY = "mk(() => 2).m[Math.max(...o.a)] = Date.now() > 0;";
const TEXT_KEY = `/** @type {any} */ const k = "p"; mk(() => 2).m[k + String(Math.max(...o.a))] = Date.now() > 0;`;
/** Each stopped with SC9001 while a refused key left its receiver's entry
 * behind, but for BP-NOTAG, where no pass came after it. */
export const BOUND_PARTS_ROWS: Row[] = [
  row("BP-NUMBER a key that is a number", NUMBER_KEY, CALL),
  row("BP-NOTAG the same with no pass after it", NUMBER_KEY, CALL, false),
  row("BP-TEXT a key that is a text", TEXT_KEY, CALL),
  row("BP-UNREACHED the same in a call the run never makes", TEXT_KEY, UNREACHED),
  row("BP-NESTED a receiver with a key of its own", "mk(() => 2).m[/** @type {any} */ (o.a.length)][Math.max(...o.a)] = Date.now() > 0;", UNREACHED),
  { id: "BP-SMALL the smallest of its kind", files: {
    "tsconfig.json": TSCONFIG,
    "lib.js": `/** @type {any} */ const box = { m: {} };
/** @param {{n: number, a: number[]}} o */
export function take(o) { o.n++; return o.n; }
/** @param {{n: number, a: number[]}} o */
export function other(o) { box.m[Math.max(...o.a)] = Date.now(); }
`,
    "main.ts": `import { take, other } from "./lib.js";
interface Tagged extends Array<boolean> { tag?: string }
const t: Tagged = [true]; t.tag = "x";
const k: any = JSON.parse('{"n":1,"a":[1,2]}');
console.log(take(k), k.n);
const e: any = { n: 1, a: [1, 2] };
other(e);
`,
  } },
];
