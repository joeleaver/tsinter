#!/usr/bin/env node
/* Unit CA1: backend/wasm/childasync.ts (2,522 lines, almost all of it
 * class ChildAsyncBuilder, child_process's asynchronous surface: spawn,
 * the ChildProcess value and its events, kill, unref and the piped output
 * streams) is split into parts under backend/wasm/childasyncb/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. childasync.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): ChildAsyncDeps to
 *      childasyncb/deps.ts, the host ABI's op numbers, sizes and messages
 *      to childasyncb/abi.ts, and the ChildProcess and ChildStream field
 *      indices to childasyncb/layout.ts. A part cannot import a value from
 *      childasync.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first. Every importer of a moved
 *      name imports it from its new module.
 *   2. The methods, and the get-only accessors, move into parts by
 *      responsibility (lib/method-move-unit.mjs with ChildAsyncBuilder's
 *      host and `init`, its first unit): `private` comes off what stays,
 *      the parts are installed after the class and listed in a new test
 *      file, wasm-install-part-child.test.ts (created here first, since the
 *      lib requires its testFile to exist; named for child_process so
 *      childproc.ts's builder can share it), with the check that a real
 *      ChildAsyncBuilder has no field hiding a part member. The ChildStream
 *      types' section comment, which led the field streamTField, goes with
 *      the first stream type getter (DETACHED_DOCS).
 *
 * What stays in childasync.ts: its header (the surface's design and its
 * Node sources), the fields, the constructor, and the installPart calls.
 *
 * Then childasync.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name ChildAsyncBuilder and its
 * test file with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ca1-childasync.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, DETACHED_DOCS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./ca1-childasync-parts.mjs";

const TAG = "ca1";
const HOST = {
  src: join(WASM, "childasync.ts"),
  out: join(WASM, "childasyncb"),
  className: "ChildAsyncBuilder",
  testFile: TEST_FILE,
  listStart: "  const cpaParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the ChildAsyncBuilder's parts", () => {
  const cpaParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts childasync.ts installs", () => {
    const listed = cpaParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ChildAsyncBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on ChildAsyncBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of cpaParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(ChildAsyncBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, \`\${name}.\${key}\`).toBe(own.get);
          expect(d?.set, \`\${name}.\${key}\`).toBeUndefined();
        } else expect(d?.value, \`\${name}.\${key}\`).toBe(own?.value);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ChildAsyncBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ChildAsyncBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ChildAsyncBuilder>[1];
    const cb = new ChildAsyncBuilder(mb, deps);
    const names = installedPartMethods(ChildAsyncBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "streamTField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* ChildAsyncBuilder's methods that live in part files (childasyncb/, assembler/install-part.ts). */",
  testImports: ['import { ChildAsyncBuilder } from "../src/backend/wasm/childasync.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where childasync.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(ChildAsyncBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but childasync.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: childasync.ts installs parts but ${TEST_FILE} is missing`);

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
