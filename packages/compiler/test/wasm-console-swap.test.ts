/* SEMANTICS.md S155: a console the program puts on globalThis. The corpus
 * (2973-2975) pins the calls that reach it; these rows pin the rest both
 * ways. A program that takes globalThis as a value but never replaces the
 * console prints exactly as before, through every form the builtin call
 * has (a %-format, console.log as a value, a typed Map). Once the program's
 * console is in place, each form that cannot reach it the way Node does
 * stops by name, after Node's prefix. Each row equals Node (spawned at test
 * time) on both WasmGC lanes, or stops at the named fence. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const JS_HEAD = `'use strict';
const mine = { tag: "mine", log(a, b) { process.stdout.write((this === undefined ? "unbound" : this.tag) + " " + String(a) + " " + String(b) + "\\n"); } };`;
const TS_HEAD = `const G = globalThis as unknown as Record<string, unknown>;
const mine: Record<string, unknown> = { log: (a?: unknown): void => { process.stdout.write("mine " + String(a) + "\\n"); } };`;

const ROWS: Row[] = [
  {
    id: "js-builtin-forms-unswapped",
    entry: "main.js",
    src: `${JS_HEAD}
const g = globalThis;
g.extra = 1;
console.log("%s=%d", "n", 4, { k: [1] });
console.error("to stderr");
console.log(g.extra);`,
  },
  {
    id: "js-spread-after-swap",
    entry: "main.js",
    src: `${JS_HEAD}
const a = [1, 2];
globalThis.console = mine;
console.log("before");
console.log(...a);`,
    fence: { text: /spread arguments are not supported yet/, stdout: "mine before undefined\n" },
  },
  {
    id: "js-write-through-heir",
    entry: "main.js",
    src: `${JS_HEAD}
const o = Object.create(globalThis);
console.log("before");
o.console = mine;
console.log("after");`,
    fence: { text: /writing 'console' through an object that inherits from globalThis.*S155/, stdout: "before\n" },
  },
  {
    id: "ts-value-unswapped",
    src: `${TS_HEAD}
const f: (m: string) => void = console.log;
const e: (m: string) => void = console.error;
f("as value");
e("to stderr");
process.stdout.write(String(G.mine === mine) + "\\n");`,
  },
  {
    id: "ts-value-after-swap",
    src: `${TS_HEAD}
G.console = mine;
console.log("before");
const f: (m: string) => void = console.log;
f("x");`,
    fence: { text: /console\.log read as a value.*S155/, stdout: "mine before\n" },
  },
  {
    id: "ts-map-unswapped",
    src: `${TS_HEAD}
console.log(new Map([["a", 1]]));
process.stdout.write(String(G.mine === mine) + "\\n");`,
  },
  {
    id: "ts-map-after-swap",
    src: `${TS_HEAD}
G.console = mine;
console.log("before");
console.log(new Map([["a", 1]]));`,
    fence: { text: /argument 1 that cannot be passed to it \(passing a value of type 'Map<string, number>'.*S155/, stdout: "mine before\n" },
  },
  {
    id: "ts-builtin-console-read",
    src: `${TS_HEAD}
console.log("before");
const c = G.console;
process.stdout.write(String(c === mine) + "\\n");`,
    fence: { text: /reading a standard global through globalThis as a dynamic value/, stdout: "before\n" },
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`console on globalThis (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
