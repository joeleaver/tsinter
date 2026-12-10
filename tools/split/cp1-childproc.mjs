#!/usr/bin/env node
/* Unit CP1: backend/wasm/childproc.ts (2,026 lines, almost all of it
 * class ChildProcBuilder, child_process's synchronous surface: spawnSync,
 * execSync, execFileSync and promisified execFile) is split into parts
 * under backend/wasm/childprocb/, the partial-class pattern of the
 * Assembler and the other builders (assembler/install-part.ts), as CA1
 * split its sibling childasync.ts. Two steps, each refusing before it
 * writes:
 *
 *   1. childproc.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): ChildProcDeps to
 *      childprocb/deps.ts, the errno table, cpCall's op numbers, sizes and
 *      host-failure message to childprocb/abi.ts, and the spawnRes field
 *      indices to childprocb/layout.ts. A part cannot import a value from
 *      childproc.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first. Every importer of a moved
 *      name (the child_process libcalls) imports it from its new module.
 *   2. The methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with ChildProcBuilder's host and `init`,
 *      its first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in
 *      wasm-install-part-child.test.ts (CA1 made it for the child_process
 *      builders), with the check that a real ChildProcBuilder has no field
 *      hiding a part member. Each section comment goes with the method it
 *      leads, the first of its part.
 *
 * What stays in childproc.ts: its header (the surface's design), the
 * fields, the constructor, and the installPart calls.
 *
 * Then childproc.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and the test file's header name ChildProcBuilder with the other split
 * classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/cp1-childproc.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE } from "./cp1-childproc-parts.mjs";

const TAG = "cp1";
const HOST = {
  src: join(WASM, "childproc.ts"),
  out: join(WASM, "childprocb"),
  className: "ChildProcBuilder",
  testFile: TEST_FILE,
  listStart: "  const cpParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the ChildProcBuilder's parts", () => {
  const cpParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts childproc.ts installs", () => {
    const listed = cpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ChildProcBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ChildProcBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of cpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ChildProcBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ChildProcBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ChildProcBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ChildProcBuilder>[1];
    const cb = new ChildProcBuilder(mb, deps);
    const names = installedPartMethods(ChildProcBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* ChildProcBuilder's methods that live in part files (childprocb/, assembler/install-part.ts). */",
  testImports: ['import { ChildProcBuilder } from "../src/backend/wasm/childproc.js";'],
  testBlock: TEST_BLOCK,
};

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the modules they created are removed, and so is childprocb/
// if the run made it and it is left empty.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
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
// The test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
