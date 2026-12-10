#!/usr/bin/env node
/* Unit CG1: backend/wasm/casing.ts (1,652 lines, almost all of it class
 * CasingBuilder: ECMA Default Case Conversion, a wasm port of libunicode's
 * lre_case_conv and its two predicates) is split into parts under
 * backend/wasm/casingb/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts).
 *
 * The methods move into parts by responsibility (lib/method-move-unit.mjs
 * with CasingBuilder's host and `init`, its first unit): the predicates
 * and the bitmap decoder, one code point's conversion, and a whole
 * string's. `private` comes off what stays, the parts are installed after
 * the class and listed in a new test file, wasm-install-part-casing.test.ts
 * (created here first, since the lib requires its testFile to exist), with
 * the check that a real CasingBuilder has no field hiding a part member.
 * No top-level declaration moves: u32Bytes, u16Bytes and u8Bytes are read
 * only by the constructor, which stays, and the parts import the tables
 * from casing-tables.ts themselves.
 *
 * What stays in casing.ts: its header (the port's scope, citations and the
 * UTF-16 walk's rules), the byte helpers, the fields, the constructor, the
 * plumbing (initCountGlobal, the ref types, cached), the shared init guard
 * ensureInit every table reader calls, and the installPart calls.
 * getLe24 (get_le24) goes with the bitmap decoder that reads it.
 *
 * Then casing.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name CasingBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/cg1-casing.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./cg1-casing-parts.mjs";

const TAG = "cg1";
const HOST = {
  src: join(WASM, "casing.ts"),
  out: join(WASM, "casingb"),
  className: "CasingBuilder",
  testFile: TEST_FILE,
  listStart: "  const casingParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the CasingBuilder's parts", () => {
  const casingParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts casing.ts installs", () => {
    const listed = casingParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(CasingBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on CasingBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of casingParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(CasingBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a CasingBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor interns the tables and declares the globals, so it
    // gets a real module; the string type index is only stored.
    const cb = new CasingBuilder(new ModuleBuilder(), 0);
    const names = installedPartMethods(CasingBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "gInitCount")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* CasingBuilder's methods that live in part files (casingb/, assembler/install-part.ts). */",
  testImports: ['import { CasingBuilder } from "../src/backend/wasm/casing.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where casing.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(CasingBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but casing.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: casing.ts installs parts but ${TEST_FILE} is missing`);

// If the move refuses, the test file this run created is removed, and so
// is casingb/ if the run created it and left it empty (the lib checks
// everything before it writes, so a refusal writes no part).
const outExisted = existsSync(HOST.out);
const created = [];
try {
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const file of created) rmSync(file);
  if (!outExisted && existsSync(HOST.out) && readdirSync(HOST.out).length === 0) rmdirSync(HOST.out);
  if (created.length) console.error(`${TAG}: refused; the test file this run created is removed`);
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
// The new test file lists every part, and casing.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(CasingBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: casing.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: casingb/${module}.ts is missing`);
}
