#!/usr/bin/env node
/* Unit UI1: backend/wasm/url-idna.ts (964 lines: the WHATWG URL host
 * parser's domain to ASCII, ada's idna transcribed, all of it class
 * IdnaBuilder) is split into parts under backend/wasm/idnab/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. url-idna.ts's top-level declarations that the methods read move
 *      verbatim (lib/decls-to-modules.mjs): the direction ordinals, the
 *      Hangul constants and the code-point buffer's field indices to
 *      idnab/layout.ts, and the table specs (Pack, TABLES) to
 *      idnab/table-specs.ts. A part cannot import a value from url-idna.ts
 *      (which imports the parts: a cycle), so what the methods read must
 *      live elsewhere first. TABLES is built at module load from
 *      url-tables.ts's strings; table-specs.ts imports only url-tables.ts
 *      (no cycle), so it initializes as before. No other file imports a
 *      moved name.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with IdnaBuilder's host and `init`, its first unit), one part per
 *      ada source file it transcribes plus the tables and the code-point
 *      buffers. `private` comes off what stays, the parts are installed
 *      after the class and listed in a new test file,
 *      wasm-install-part-idna.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      IdnaBuilder has no field hiding a part member.
 *
 * What stays in url-idna.ts: its header (what is transcribed, and that
 * ada's quirks are kept), the fields, the constructor, the plumbing every
 * part builds through (fn, ref, B8, bRef, I32A, I16A, arrType, CB, cbRef)
 * and the installPart calls.
 *
 * Four import lines are tidied (IMPORT_EDITS below): the parts that copy
 * url-idna.ts's value import of A (tables, cpbuf, normalization,
 * validity) use it only in types, so they import it as `type A`.
 *
 * Then url-idna.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name IdnaBuilder and its test
 * file with the other split classes, url-tables.ts's header (and the
 * template in gen-url-tables.mjs that generates it) names idnab/tables.ts
 * as what interns the tables, and url-idna.ts's header says its methods
 * live in idnab/ (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ui1-url-idna.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./ui1-url-idna-parts.mjs";

const TAG = "ui1";
const HOST = {
  src: join(WASM, "url-idna.ts"),
  out: join(WASM, "idnab"),
  className: "IdnaBuilder",
  testFile: TEST_FILE,
  listStart: "  const idnaParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the IdnaBuilder's parts", () => {
  const idnaParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts url-idna.ts installs", () => {
    const listed = idnaParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(IdnaBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on IdnaBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of idnaParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(IdnaBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an IdnaBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores the module and the bytes type's getter.
    const ib = new IdnaBuilder(new ModuleBuilder(), () => 0);
    const names = installedPartMethods(IdnaBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ib, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ib, "fns")).toBe(true);
    expect(Object.hasOwn(ib, "globals")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* IdnaBuilder's methods that live in part files (idnab/, assembler/install-part.ts). */",
  testImports: ['import { IdnaBuilder } from "../src/backend/wasm/url-idna.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where url-idna.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(IdnaBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but url-idna.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: url-idna.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is idnab/ if the
// run created it.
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

// Import lines the move leaves in a form a hand-written file would not
// have: these parts copy url-idna.ts's value import of A, which they use
// only in types (url-idna.ts value-imports it for `new A(f)`), so A becomes
// `type A` there. Each line is replaced once, or (a re-run) is gone and its
// replacement is there once; anything else refuses. Import-line changes only.
const A_IMPORT = ['import { A, type X } from "../asm.js";\n', 'import { type A, type X } from "../asm.js";\n'];
const IMPORT_EDITS = ["tables", "cpbuf", "normalization", "validity"].map((m) => [join(HOST.out, `${m}.ts`), ...A_IMPORT]);
for (const [file, from, to] of IMPORT_EDITS) {
  const text = readFileSync(file, "utf8");
  const next = text.includes(from) ? replacedOnce(text, file, from, to, TAG) : replacedOnce(text, file, to, to, TAG);
  if (next !== text) writeFileSync(file, next);
  const after = readFileSync(file, "utf8");
  if (after.includes(from) || after.split(to).length !== 2) {
    throw new Error(`${TAG}: ${file}: the import edit ${JSON.stringify(to.slice(0, 60))} has not landed`);
  }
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
// The new test file lists every part, and url-idna.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(IdnaBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: url-idna.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: idnab/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: idnab/${module}.ts is missing`);
}
