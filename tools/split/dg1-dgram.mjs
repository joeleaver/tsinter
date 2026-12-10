#!/usr/bin/env node
/* Unit DG1: backend/wasm/dgram.ts (1,213 lines: node:dgram, UDP over IPv4
 * on the WasmGC tier, almost all of it class DgramBuilder) is split into
 * parts under backend/wasm/dgramb/, the partial-class pattern of the
 * Assembler and the other builders (assembler/install-part.ts). Three
 * steps, each refusing before it writes:
 *
 *   0. dgram.ts's trailing local export list, `export { K_BOOL };`, goes.
 *      K_BOOL is declared with the other checked-dynamic kinds and moves
 *      with them in step 1, where it is exported from its new module (as
 *      EV_UDP_MESSAGE and EV_UDP_ERROR are); no file imports K_BOOL from
 *      dgram.ts. (decls-to-modules refuses a file with a local export
 *      list, and that list would name a declaration no longer there.)
 *   1. dgram.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): the netCall ops, evPoll kinds,
 *      host-failure text and checked-dynamic kinds to dgramb/codes.ts,
 *      eqref, the $udp field indices, the listener lists and the closure
 *      environment's fields to dgramb/layout.ts, and DgramDeps to
 *      dgramb/deps.ts. A part cannot import a value from dgram.ts (which
 *      imports the parts: a cycle), so what the methods read must live
 *      elsewhere first. The one importer of a moved name (assembler/net/
 *      dgram.ts, DGRAM_LISTS) imports it from its new module.
 *   2. The methods move into parts by responsibility, following dgram.ts's
 *      own sections (lib/method-move-unit.mjs with DgramBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in a new test file,
 *      wasm-install-part-dgram.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      DgramBuilder has no field hiding a part member. Each section
 *      comment goes with the method it leads, the first of its part.
 *
 * What stays in dgram.ts: its header (the host / module split, what is
 * transcribed from Node's lib/dgram.js, the fences), the fields, the
 * constructor, the plumbing (fn, ref, the type getters and struct types,
 * udpT and udpRef), the small pieces every part builds through (string
 * literals and concatenation, the exception return, errors, the fence and
 * the trap), and the installPart calls.
 *
 * The decls step copies each import as the original wrote it, so
 * dgramb/deps.ts would value-import Code and NetBuilder, which DgramDeps
 * uses only as types (dgram.ts value-imports them): the run makes those
 * lines `import type` (DEPS_TYPE_IMPORTS below), an import-line change only.
 *
 * Then dgram.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name DgramBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/dg1-dgram.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./dg1-dgram-parts.mjs";

const TAG = "dg1";
const HOST = {
  src: join(WASM, "dgram.ts"),
  out: join(WASM, "dgramb"),
  className: "DgramBuilder",
  testFile: TEST_FILE,
  listStart: "  const dgramParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the DgramBuilder's parts", () => {
  const dgramParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts dgram.ts installs", () => {
    const listed = dgramParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DgramBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DgramBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dgramParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DgramBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a DgramBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DgramBuilder>[0];
    const deps = {} as ConstructorParameters<typeof DgramBuilder>[1];
    const db = new DgramBuilder(mb, deps);
    const names = installedPartMethods(DgramBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "types")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* DgramBuilder's methods that live in part files (dgramb/, assembler/install-part.ts). */",
  testImports: ['import { DgramBuilder } from "../src/backend/wasm/dgram.js";'],
  testBlock: TEST_BLOCK,
};

// Step 0's anchor: the local export list at the end of dgram.ts, after the
// class's closing brace.
const LOCAL_EXPORT = "}\n\nexport { K_BOOL };\n";
const CODES = join(HOST.out, "codes.ts");

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where dgram.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(DgramBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but dgram.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: dgram.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is dgramb/ if the
// run created it.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  // Step 0. On a fresh tree the list is there; once codes.ts exists (step 1
  // has run) it must be gone. Anything else is a tree this unit does not know.
  const src = readFileSync(HOST.src, "utf8");
  const at = src.indexOf(LOCAL_EXPORT);
  if (at !== -1) {
    if (existsSync(CODES)) throw new Error(`${TAG}: ${CODES} exists but dgram.ts still ends with export { K_BOOL }; start from a fresh checkout`);
    if (src.indexOf(LOCAL_EXPORT, at + 1) !== -1 || at + LOCAL_EXPORT.length !== src.length) {
      throw new Error(`${TAG}: export { K_BOOL } is not dgram.ts's last statement, after the class`);
    }
    backup.set(HOST.src, src);
    writeFileSync(HOST.src, src.slice(0, at) + "}\n");
  } else if (!existsSync(CODES)) {
    throw new Error(`${TAG}: dgram.ts does not end with export { K_BOOL } and ${CODES} is missing; start from a fresh checkout`);
  }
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

// dgramb/deps.ts uses Code and NetBuilder only in types (DgramDeps'
// signatures), so its imports of them are type-only. Refuses if a line is
// in neither form.
const DEPS_FILE = join(HOST.out, "deps.ts");
const DEPS_TYPE_IMPORTS = [
  ['import { Code } from "../code.js";\n', 'import type { Code } from "../code.js";\n'],
  ['import { NetBuilder } from "../net.js";\n', 'import type { NetBuilder } from "../net.js";\n'],
];
for (const [from, to] of DEPS_TYPE_IMPORTS) {
  const text = readFileSync(DEPS_FILE, "utf8");
  if (text.split(from).length === 2) writeFileSync(DEPS_FILE, text.replace(from, to));
  else if (text.split(to).length !== 2) throw new Error(`${TAG}: ${DEPS_FILE} has no single line ${JSON.stringify(from.trim())}`);
  const after = readFileSync(DEPS_FILE, "utf8");
  if (after.includes(from) || after.split(to).length !== 2) throw new Error(`${TAG}: ${DEPS_FILE}: ${JSON.stringify(to.trim())} has not landed`);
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
// The local export list is gone and K_BOOL is exported from codes.ts.
const hostText = readFileSync(HOST.src, "utf8");
if (/^export \{/m.test(hostText)) throw new Error(`${TAG}: dgram.ts still has a local export list`);
if (!readFileSync(CODES, "utf8").includes("\nexport const K_BOOL = 1;\n")) throw new Error(`${TAG}: dgramb/codes.ts does not export K_BOOL`);
// The new test file lists every part, and dgram.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(DgramBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: dgram.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: dgramb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: dgramb/${module}.ts is missing`);
}
