#!/usr/bin/env node
/* Unit Z1: backend/wasm/zlib.ts (2,447 lines: the port of Chromium's zlib
 * behind zlib.deflateSync / zlib.inflateSync, almost all of it class
 * ZlibBuilder) is split into parts under backend/wasm/zlibb/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. zlib.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): ZlibDeps to zlibb/deps.ts, inflate's
 *      error table and ids to zlibb/errors.ts, deflate.h's constants to
 *      zlibb/constants.ts, trees.c's static tables to
 *      zlibb/static-trees.ts, the work area's layouts, inftrees.c's tables
 *      and the blobs to zlibb/area.ts, and K, the function-under-
 *      construction DSL, to zlibb/kernel.ts. A part cannot import a value
 *      from zlib.ts (which imports the parts: a cycle), so what the methods
 *      read must live elsewhere first. Every importer of a moved name
 *      (ZLIB_ERRORS) imports it from its new module.
 *   2. The methods move into parts by responsibility, following zlib's own
 *      files (lib/method-move-unit.mjs with ZlibBuilder's host and `init`,
 *      its first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in a new test file,
 *      wasm-install-part-zlib.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      ZlibBuilder has no field hiding a part member.
 *
 * What stays in zlib.ts: its header (the port's design and its sources),
 * the fields, the constructor, the type getters, the plumbing every part
 * builds through (g, errGlobal, fn, enterArea, zero), and the installPart
 * calls.
 *
 * Then zlib.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name ZlibBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/z1-zlib.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./z1-zlib-parts.mjs";

const TAG = "z1";
const HOST = {
  src: join(WASM, "zlib.ts"),
  out: join(WASM, "zlibb"),
  className: "ZlibBuilder",
  testFile: TEST_FILE,
  listStart: "  const zlParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the ZlibBuilder's parts", () => {
  const zlParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts zlib.ts installs", () => {
    const listed = zlParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ZlibBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on ZlibBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of zlParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(ZlibBuilder.prototype, key);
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
  test("a ZlibBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ZlibBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ZlibBuilder>[1];
    const zb = new ZlibBuilder(mb, deps);
    const names = installedPartMethods(ZlibBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(zb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(zb, "fns")).toBe(true);
    expect(Object.hasOwn(zb, "zbField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* ZlibBuilder's methods that live in part files (zlibb/, assembler/install-part.ts). */",
  testImports: ['import { ZlibBuilder } from "../src/backend/wasm/zlib.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where zlib.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(ZlibBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but zlib.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: zlib.ts installs parts but ${TEST_FILE} is missing`);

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
// The new test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
