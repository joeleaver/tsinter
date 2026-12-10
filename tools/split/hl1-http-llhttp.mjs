#!/usr/bin/env node
/* Unit HL1: backend/wasm/http-llhttp.ts (1,065 lines: llhttp, Node's
 * HTTP/1 parser, built as wasm by class LlhttpBuilder) is split into parts
 * under backend/wasm/llhttpb/, the partial-class pattern of the Assembler
 * and the other builders (assembler/install-part.ts). Two steps, each
 * refusing before it writes:
 *
 *   1. http-llhttp.ts's top-level declarations move verbatim
 *      (lib/decls-to-modules.mjs): LlFields and LlDeps to llhttpb/deps.ts,
 *      and the constants (the C field widths, the span callback ids,
 *      llhttp.h's values and HPE_NAMES) to llhttpb/constants.ts. A part
 *      cannot import a value from http-llhttp.ts (which imports the parts:
 *      a cycle), so what the methods read must live elsewhere first. The
 *      files that import a moved name (http.ts's parts under httpb/)
 *      import it from its module instead.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with LlhttpBuilder's host and `init`, its first unit): the
 *      interpreter's expressions, its statements with the generated parser
 *      (run), src/http.c's hooks, and src/api.c. `private` comes off what
 *      stays, the parts are installed after the class and listed in a new
 *      test file, wasm-install-part-llhttp.test.ts (created here first,
 *      since the lib requires its testFile to exist), with the check that a
 *      real LlhttpBuilder has no field hiding a part member.
 *
 * What stays in http-llhttp.ts: its header (the parser as data turned back
 * into code, the struct and pointer conventions), the fields, the
 * constructor, the plumbing every part builds through (fn, PT, pref,
 * bufRef, fieldIdx, i8Arr, the constant-data globals, emitInitConsts and
 * fset), and the installPart calls.
 *
 * The decls step copies each import as the original wrote it, so
 * llhttpb/deps.ts would value-import Code, which LlDeps uses only as a
 * type (http-llhttp.ts value-imports it): the run makes that line
 * `import type` (DEPS_CODE_IMPORT below), an import-line change only.
 *
 * Then http-llhttp.ts leaves eslint.config.mjs's SIZE_PENDING, and
 * AGENTS.md and wasm-install-part.test.ts's header name LlhttpBuilder and
 * its test file with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/hl1-http-llhttp.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./hl1-http-llhttp-parts.mjs";

const TAG = "hl1";
const HOST = {
  src: join(WASM, "http-llhttp.ts"),
  out: join(WASM, "llhttpb"),
  className: "LlhttpBuilder",
  testFile: TEST_FILE,
  listStart: "  const llParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the LlhttpBuilder's parts", () => {
  const llParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts http-llhttp.ts installs", () => {
    const listed = llParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(LlhttpBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on LlhttpBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of llParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(LlhttpBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an LlhttpBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores the module and the deps.
    const deps = {} as ConstructorParameters<typeof LlhttpBuilder>[1];
    const bb = new LlhttpBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(LlhttpBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bb, "fns")).toBe(true);
    expect(Object.hasOwn(bb, "blobOffsets")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* LlhttpBuilder's methods that live in part files (llhttpb/, assembler/install-part.ts). */",
  testImports: ['import { LlhttpBuilder } from "../src/backend/wasm/http-llhttp.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where http-llhttp.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(LlhttpBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but http-llhttp.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: http-llhttp.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is llhttpb/ if
// the run created it.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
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

// llhttpb/deps.ts uses Code only in types (LlDeps' pushStrLit), so its
// import of Code is type-only. Refuses if the line is in neither form.
const DEPS_FILE = join(HOST.out, "deps.ts");
const DEPS_CODE_IMPORT = ['import { Code } from "../code.js";\n', 'import type { Code } from "../code.js";\n'];
{
  const text = readFileSync(DEPS_FILE, "utf8");
  const [from, to] = DEPS_CODE_IMPORT;
  if (text.split(from).length === 2) writeFileSync(DEPS_FILE, text.replace(from, to));
  else if (text.split(to).length !== 2) throw new Error(`${TAG}: ${DEPS_FILE} has no single import of Code from ../code.js`);
  const after = readFileSync(DEPS_FILE, "utf8");
  if (after.includes(from) || after.split(to).length !== 2) throw new Error(`${TAG}: ${DEPS_FILE}: the type-only import of Code has not landed`);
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
// The new test file lists every part, and http-llhttp.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(LlhttpBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: http-llhttp.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: llhttpb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: llhttpb/${module}.ts is missing`);
}
