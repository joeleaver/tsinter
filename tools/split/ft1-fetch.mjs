#!/usr/bin/env node
/* Unit FT1: backend/wasm/fetch.ts (1,613 lines: fetch() on the WasmGC
 * tier, almost all of it class FetchBuilder) is split into parts under
 * backend/wasm/fetchb/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts). Three steps, each refusing
 * before it writes:
 *
 *   1. fetch.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): FetchDeps to fetchb/deps.ts,
 *      the import's ops, evPoll source 6's kinds and sizes and the
 *      host-failure text to fetchb/abi.ts, and the HANDLE tags, the class
 *      names, the eq heap type, the struct layouts, the body readers'
 *      kinds and the unmodelled RequestInit members to fetchb/layout.ts.
 *      A part cannot import a value from fetch.ts (which imports the
 *      parts: a cycle), so what the methods read must live elsewhere
 *      first. Every importer of a moved name (FETCH_CLASS_NAMES, read by
 *      assembler/builders/dyn.ts) imports it from its new module.
 *   2. FetchBuilder's three statics (`private static readonly`, read as
 *      `FetchBuilder.X` by invokeFn: the Response body readers' kinds, the
 *      Headers methods, the fenced Response members) become exported
 *      consts in fetchb/members.ts (lib/statics-to-module.mjs, as units D1
 *      and DT1 did), for the same reason.
 *   3. The methods move into parts by responsibility, following fetch.ts's
 *      own sections (lib/method-move-unit.mjs with FetchBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in a new test file,
 *      wasm-install-part-fetch.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      FetchBuilder has no field hiding a part member.
 *
 * What stays in fetch.ts: its header (the surface's design and its event
 * source), the fields, the constructor, the plumbing (fn, type, ref, the
 * type getters, and the dyn boxing and error helpers every part builds
 * through), and the installPart calls.
 *
 * Then fetch.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name FetchBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ft1-fetch.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { staticsToModules } from "./lib/statics-to-module.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, STATICS, TEST_FILE, TEST_FILE_HEAD } from "./ft1-fetch-parts.mjs";

const TAG = "ft1";
const HOST = {
  src: join(WASM, "fetch.ts"),
  out: join(WASM, "fetchb"),
  className: "FetchBuilder",
  testFile: TEST_FILE,
  listStart: "  const fetchParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the FetchBuilder's parts", () => {
  const fetchParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts fetch.ts installs", () => {
    const listed = fetchParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FetchBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FetchBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fetchParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FetchBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FetchBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FetchBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FetchBuilder>[1];
    const fb = new FetchBuilder(mb, deps);
    const names = installedPartMethods(FetchBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "globalsField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* FetchBuilder's methods that live in part files (fetchb/, assembler/install-part.ts). */",
  testImports: ['import { FetchBuilder } from "../src/backend/wasm/fetch.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where fetch.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(FetchBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but fetch.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: fetch.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is fetchb/ if the
// run created it.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  created.push(...staticsToModules({ tag: TAG, host: HOST, ...STATICS, backup }));
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (!outExisted && existsSync(HOST.out) && readdirSync(HOST.out).length === 0) rmdirSync(HOST.out);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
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
// The new test file lists every part, and fetch.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(FetchBuilder, ${exportName});`)) throw new Error(`${TAG}: fetch.ts does not install ${exportName}`);
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: fetchb/${module}.ts is missing`);
}
for (const module of [...Object.keys(DECLS), ...Object.keys(STATICS.modules)]) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: fetchb/${module}.ts is missing`);
}
