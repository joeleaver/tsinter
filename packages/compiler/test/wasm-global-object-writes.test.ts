/* Writes to the global object through `globalThis` (ambient-globals.ts,
 * global-object-assign.ts): the build-time refusals.
 *
 * Corpus 3080 (`globalThis.k = v`, `typeof globalThis.k`, `globalThis.k`
 * reads) and 3081 (`Object.assign(globalThis, { k, … })`) pin what lowers,
 * against Node. What lives here is everything outside that, each refused
 * by name at build time rather than miscompiled:
 *
 *   - a `globalThis.k` write whose `k` the program or the standard library
 *     binds statically (a program `var`), and compound writes;
 *   - a name the global object inherits from Object.prototype;
 *   - `Object.assign(globalThis, x)` from anything but object literals
 *     (the reflection refusal), and from a literal with an entry outside
 *     the claimed form (getter, method, spread, computed, integer-like or
 *     `__proto__` key);
 *   - installing a key compiled code reads statically: a standard-library
 *     global, one of Node's own global-object names, or a program `var`. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-global-writes-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const GLOBALS_DTS = "declare var gk: number;\ndeclare function valueOf(): number;\n";

const NOT_YET = " is not supported yet";
const PROTO = (name: string): string =>
  `the ambient global '${name}' (the global object inherits Object.prototype's '${name}', whose lookup is not modeled)`;
const REFLECT = "Object.assign over globalThis (reflecting over the global object's own properties) are";
const ENTRY = (why: string): string => `Object.assign over globalThis from an object literal with ${why}`;
const SPREAD_METHOD = ENTRY("a spread, method, getter or setter entry (only `k: v` and shorthand entries)");
const COMPUTED = ENTRY("a computed or numeric key (only name and quoted-name keys, whose creation order is the copy order)");
const KEY = (name: string): string =>
  `installing '${name}' on the global object with Object.assign (the standard library, Node or this program's own global ` +
  "declarations define it, and compiled code reads that binding statically; only names the program declares ambiently — " +
  "`declare var`, `declare const`, `declare function` — or does not declare install)";

interface RefuseRow {
  id: string;
  src: string;
  /** the whole diagnostic text after the code */
  message: string;
}

const REFUSE_ROWS: RefuseRow[] = [
  { id: "write-program-var", src: "var mine = 1;\nglobalThis.mine = 2;\nconsole.log(mine);\n", message: `assignment to non-variables are not supported yet` },
  { id: "write-compound", src: "globalThis.gk = 1;\nglobalThis.gk += 1;\n", message: `compound assignment to unsupported field targets are not supported yet` },
  { id: "write-object-prototype-name", src: "globalThis.valueOf = () => 1;\n", message: PROTO("valueOf") + NOT_YET },
  { id: "assign-non-literal", src: "const src = { gk: 1 };\nObject.assign(globalThis, src);\n", message: `${REFLECT} not supported yet` },
  { id: "assign-getter", src: "Object.assign(globalThis, { get gk() { return 1; } });\n", message: SPREAD_METHOD + NOT_YET },
  { id: "assign-method", src: "Object.assign(globalThis, { gk() { return 1; } });\n", message: SPREAD_METHOD + NOT_YET },
  { id: "assign-spread", src: "Object.assign(globalThis, { ...{ gk: 1 } });\n", message: SPREAD_METHOD + NOT_YET },
  { id: "assign-computed", src: 'Object.assign(globalThis, { ["gk"]: 1 });\n', message: COMPUTED + NOT_YET },
  { id: "assign-numeric", src: "Object.assign(globalThis, { 0: 1 });\n", message: COMPUTED + NOT_YET },
  {
    id: "assign-index-like-string",
    src: 'Object.assign(globalThis, { gk: 1, "7": 2 });\n',
    message: ENTRY("the integer-like key '7' (integer keys are copied first, ahead of creation order)") + NOT_YET,
  },
  { id: "assign-stdlib-global", src: "Object.assign(globalThis, { console });\n", message: KEY("console") + NOT_YET },
  { id: "assign-node-global", src: "Object.assign(globalThis, { navigator: 1 });\n", message: KEY("navigator") + NOT_YET },
  { id: "assign-program-var", src: "var mine = 1;\nObject.assign(globalThis, { mine: 2 });\nconsole.log(mine);\n", message: KEY("mine") + NOT_YET },
  { id: "assign-object-prototype-name", src: 'Object.assign(globalThis, { toString: () => "x" });\n', message: PROTO("toString") + NOT_YET },
];

describe("global-object writes: build-time refusals (wasm)", () => {
  test.for(REFUSE_ROWS.map((r) => [r.id, r] as const))("%s", async ([id, row]) => {
    const dir = join(scratch, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "globals.d.ts"), GLOBALS_DTS);
    const file = join(dir, "main.ts");
    writeFileSync(file, `/// <reference path="./globals.d.ts" />\n${row.src}`);
    const out = join(dir, "out");
    const res = await compile(file, { outPath: join(out, "program.wasm"), outDir: out, backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([`SC1090 ${row.message}`]);
  }, 120_000);
});
