#!/usr/bin/env node
/* Unit DC1: backend/wasm/dc.ts (2,603 lines, almost all of it class
 * DcBuilder, node:diagnostics_channel and AsyncLocalStorage over WasmGC)
 * is split into parts under backend/wasm/dcb/, the partial-class pattern
 * of the Assembler and the other builders (assembler/install-part.ts).
 * Two steps, each refusing before it writes:
 *
 *   1. dc.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): the anyref type, the tracing events and
 *      the records' field indices and body ops to dcb/layout.ts,
 *      alsBlockedFamily and its family list to dcb/als-blocked.ts, and
 *      DcDeps to dcb/deps.ts. A part cannot import a value from dc.ts
 *      (which imports the parts: a cycle), so what the methods read must
 *      live elsewhere first. Every importer of a moved name
 *      (island-inspect.ts's alsBlockedFamily) imports it from its new
 *      module.
 *   2. The methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with DcBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are installed
 *      after the class and listed in a new test file,
 *      wasm-install-part-dc.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      DcBuilder has no field hiding a part member.
 *
 * What stays in dc.ts: its header (the design: channels, subscriber
 * errors, tracing channels, async context), the fields, the constructor,
 * the function and global plumbing (def, defTyped, global, i32Global,
 * nullGlobal), the dynRef / vecRef / strRef accessors, and the
 * installPart calls.
 *
 * Then dc.ts leaves eslint.config.mjs's SIZE_PENDING, AGENTS.md and
 * wasm-install-part.test.ts's header name DcBuilder and its test file
 * with the other split classes, and wasm-dyn-array-access.test.ts reads a
 * parts directory's handle-returning methods, and those of the root file
 * that installs its parts, as one class's (dynBufT is in dcb/types.ts, the
 * reads through it in other parts and possibly dc.ts) and lists DcBuilder's
 * classed reads under the parts that hold them (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/dc1-dc.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, DETACHED_DOCS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./dc1-dc-parts.mjs";

const TAG = "dc1";
const HOST = {
  src: join(WASM, "dc.ts"),
  out: join(WASM, "dcb"),
  className: "DcBuilder",
  testFile: TEST_FILE,
  listStart: "  const dcParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the DcBuilder's parts", () => {
  const dcParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts dc.ts installs", () => {
    const listed = dcParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DcBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DcBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dcParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DcBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a DcBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DcBuilder>[0];
    const dyn = {} as ConstructorParameters<typeof DcBuilder>[1];
    const deps = {} as ConstructorParameters<typeof DcBuilder>[2];
    const db = new DcBuilder(mb, dyn, deps);
    const names = installedPartMethods(DcBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "chanTField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* DcBuilder's methods that live in part files (dcb/, assembler/install-part.ts). */",
  testImports: ['import { DcBuilder } from "../src/backend/wasm/dc.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where dc.ts installs no parts yet. A tree that has
// it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(DcBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but dc.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: dc.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back and the files they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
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
// The new test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
