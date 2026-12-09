#!/usr/bin/env node
/* Unit DT1: backend/wasm/date.ts (2,072 lines, almost all of it class
 * DateBuilder, the `%w.date.*` functions: the civil-calendar arithmetic,
 * date.toISOString, date.utc, date.parseGetTime's two grammars and the
 * host zone's offset) is split into parts under backend/wasm/dateb/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Three steps, each refusing before it
 * writes:
 *
 *   1. date.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): DateDeps to dateb/deps.ts and
 *      MAX_TIME_BEFORE_UTC_MS to dateb/limits.ts. A part cannot import a
 *      value from date.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first. Every importer of a moved
 *      name imports it from its new module.
 *   2. DateBuilder's one static, MONTHS (`private static readonly`, read
 *      as `DateBuilder.MONTHS` by grammar 1), becomes an exported const in
 *      dateb/months.ts (lib/statics-to-module.mjs, as unit D1 did for
 *      DynBuilder), for the same reason.
 *   3. The methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with DateBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are installed
 *      after the class and listed in wasm-install-part-engines.test.ts,
 *      with the check that a real DateBuilder has no field hiding a part
 *      member.
 *
 * What stays in date.ts: its header (the design of the date.* family), the
 * class's doc, its fields, the constructor, and the installPart calls.
 *
 * Then date.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * the install-part tests' headers name DateBuilder with the other split
 * classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/dt1-date.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { staticsToModules } from "./lib/statics-to-module.mjs";
import { DECLS, PARTS, REPOINTS, STATICS, TEST_FILE } from "./dt1-date-parts.mjs";

const TAG = "dt1";
const HOST = {
  src: join(WASM, "date.ts"),
  out: join(WASM, "dateb"),
  className: "DateBuilder",
  testFile: TEST_FILE,
  listStart: "  const dateParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the DateBuilder's parts", () => {
  const dateParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts date.ts installs", () => {
    const listed = dateParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DateBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DateBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dateParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DateBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a DateBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DateBuilder>[0];
    const deps = {} as ConstructorParameters<typeof DateBuilder>[1];
    const db = new DateBuilder(mb, deps);
    const names = installedPartMethods(DateBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* DateBuilder's methods that live in part files (dateb/, assembler/install-part.ts). */",
  testImports: ['import { DateBuilder } from "../src/backend/wasm/date.js";'],
  testBlock: TEST_BLOCK,
};

// The three steps; if a later one refuses, the files the earlier ones
// wrote get their text back and the modules they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  created.push(...staticsToModules({ tag: TAG, host: HOST, ...STATICS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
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
// The test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
