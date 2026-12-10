#!/usr/bin/env node
/* Unit UR1: backend/wasm/uri.ts (1,694 lines, almost all of it class
 * UriBuilder, the `%w.uri.*` functions: the URI component codecs and the
 * WHATWG base64 globals) is split into parts under backend/wasm/urib/,
 * the partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). One step, refusing before it writes: the
 * methods move into parts by responsibility (lib/method-move-unit.mjs with
 * UriBuilder's host and `init`, its first unit): `private` comes off what
 * stays, the parts are installed after the class and listed in a new test
 * file, wasm-install-part-uri.test.ts (created here first, since the lib
 * requires its testFile to exist), with the check that a real UriBuilder
 * has no field hiding a part member.
 *
 * uri.ts's only top-level declaration besides the class is the UriDeps
 * interface, which no moved method names, so nothing moves out ahead of
 * the methods (the parts read the deps through `this.deps`).
 *
 * What stays in uri.ts: its header (the pass's design and measurements),
 * UriDeps, the fields, the constructor, the plumbing every part builds
 * through (strRef, strType, cached), and the installPart calls.
 *
 * Then uri.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name UriBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ur1-uri.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./ur1-uri-parts.mjs";

const TAG = "ur1";
const HOST = {
  src: join(WASM, "uri.ts"),
  out: join(WASM, "urib"),
  className: "UriBuilder",
  testFile: TEST_FILE,
  listStart: "  const uriParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the UriBuilder's parts", () => {
  const uriParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts uri.ts installs", () => {
    const listed = uriParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(UriBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on UriBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of uriParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(UriBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a UriBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof UriBuilder>[0];
    const deps = {} as ConstructorParameters<typeof UriBuilder>[1];
    const ub = new UriBuilder(mb, deps);
    const names = installedPartMethods(UriBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ub, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ub, "fns")).toBe(true);
    expect(Object.hasOwn(ub, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* UriBuilder's methods that live in part files (urib/, assembler/install-part.ts). */",
  testImports: ['import { UriBuilder } from "../src/backend/wasm/uri.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where uri.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(UriBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but uri.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: uri.ts installs parts but ${TEST_FILE} is missing`);

// If the move refuses, the test file this run created is removed, and so
// is urib/ if the run created it and left it empty.
const outExisted = existsSync(HOST.out);
const created = [];
try {
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const file of created) rmSync(file);
  if (!outExisted && existsSync(HOST.out) && readdirSync(HOST.out).length === 0) rmdirSync(HOST.out);
  if (created.length) console.error(`${TAG}: refused; the test file this run created is removed`);
  throw err;
}

// Each bookkeeping edit has landed: its new text is in its file (or, for a
// removal, the old text is gone). Checked on every run, a no-op included,
// against each entry's own text, so a tree where some edit is missing fails
// here rather than passing as "already applied".
for (const [file, from, to] of REPOINTS) {
  const text = readFileSync(file, "utf8");
  const landed = to === "" ? !text.includes(from) : text.includes(to) && (to.includes(from) || !text.includes(from));
  if (!landed) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify((to || from).slice(0, 80))} has not landed`);
}
// The new test file lists every part, and uri.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(UriBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: uri.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: urib/${module}.ts is missing`);
}
