#!/usr/bin/env node
/* Unit BI1: backend/wasm/bigint.ts (1,255 lines: BigInt on the WasmGC
 * lanes, almost all of it class BigBuilder) is split into parts under
 * backend/wasm/bigintb/, the partial-class pattern of the Assembler and
 * the other builders (assembler/install-part.ts). Two steps, each refusing
 * before it writes:
 *
 *   1. bigint.ts's top-level declarations that the methods read move
 *      verbatim (lib/decls-to-modules.mjs): BigDeps to bigintb/deps.ts,
 *      and the $big field indices (V, MAG), MAX_BITS, MIN_I64 and
 *      BIGINT_SIZE_MSG to bigintb/layout.ts. A part cannot import a value
 *      from bigint.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first. No other file imports a
 *      moved name. The parsed C unit (unitCache, unit()) stays: only the
 *      constructor reads it.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with BigBuilder's host and `init`, its first unit): the two forms,
 *      the arithmetic, the bitwise operators, comparison and Number
 *      conversions, strings, and the fixed widths. `private` comes off what
 *      stays, the parts are installed after the class and listed in a new
 *      test file, wasm-install-part-bigint.test.ts (created here first,
 *      since the lib requires its testFile to exist), with the check that a
 *      real BigBuilder has no field hiding a part member.
 *
 * What stays in bigint.ts: its header (the value's canonical form, the
 * arithmetic's two paths, the throw convention), the parsed C unit, the
 * fields, the constructor, and the plumbing every part builds through
 * (bigRef, iaRef, c, def, small, v, isSmall, bothSmall, throwRange), and
 * the installPart calls.
 *
 * The decls step copies each import as the original wrote it, so
 * bigintb/deps.ts would value-import Code, which BigDeps uses only as a
 * type (bigint.ts value-imports it for `new Code()`): the run makes that
 * line `import type` (DEPS_CODE_IMPORT below), an import-line change only.
 *
 * Then bigint.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name BigBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/bi1-bigint.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./bi1-bigint-parts.mjs";

const TAG = "bi1";
const HOST = {
  src: join(WASM, "bigint.ts"),
  out: join(WASM, "bigintb"),
  className: "BigBuilder",
  testFile: TEST_FILE,
  listStart: "  const bigParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the BigBuilder's parts", () => {
  const bigParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts bigint.ts installs", () => {
    const listed = bigParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(BigBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on BigBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of bigParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(BigBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a BigBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor declares the $big type and the C compiler's types,
    // so it gets a real module; the deps are only stored.
    const deps = {} as ConstructorParameters<typeof BigBuilder>[1];
    const bb = new BigBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(BigBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bb, "fns")).toBe(true);
    expect(Object.hasOwn(bb, "lits")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* BigBuilder's methods that live in part files (bigintb/, assembler/install-part.ts). */",
  testImports: ['import { BigBuilder } from "../src/backend/wasm/bigint.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where bigint.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(BigBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but bigint.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: bigint.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is bigintb/ if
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

// bigintb/deps.ts uses Code only in types (BigDeps' signatures), so its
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
// The new test file lists every part, and bigint.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(BigBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: bigint.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: bigintb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: bigintb/${module}.ts is missing`);
}
