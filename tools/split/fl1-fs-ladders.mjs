#!/usr/bin/env node
/* Unit FL1: backend/wasm/fs-ladders.ts (1,423 lines, almost all of it
 * class FsLaddersBuilder, INC-26 pass P6's fs argument-validation
 * ladders, the `%w.fsl.*` functions) is split into parts under
 * backend/wasm/fsl/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts). One step, refusing before it
 * writes: the methods move into parts by responsibility
 * (lib/method-move-unit.mjs with FsLaddersBuilder's host and `init`, its
 * first unit): `private` comes off what stays, the parts are installed
 * after the class and listed in a new test file,
 * wasm-install-part-fs-ladders.test.ts (created here first, since the lib
 * requires its testFile to exist), with the check that a real
 * FsLaddersBuilder has no field hiding a part member.
 *
 * fs-ladders.ts's only top-level declaration besides the class is the
 * FsLaddersDeps interface, which no moved method names, so nothing moves
 * out ahead of the methods (the parts read the deps through `this.deps`).
 *
 * What stays in fs-ladders.ts: its header (the pass's design), FsLaddersDeps,
 * the fields, the constructor, the plumbing every part builds through
 * (cached, throwArgType, pushLitAsStr), and the installPart calls.
 *
 * Then fs-ladders.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name FsLaddersBuilder and its
 * test file with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/fl1-fs-ladders.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./fl1-fs-ladders-parts.mjs";

const TAG = "fl1";
const HOST = {
  src: join(WASM, "fs-ladders.ts"),
  out: join(WASM, "fsl"),
  className: "FsLaddersBuilder",
  testFile: TEST_FILE,
  listStart: "  const fslParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the FsLaddersBuilder's parts", () => {
  const fslParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts fs-ladders.ts installs", () => {
    const listed = fslParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FsLaddersBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FsLaddersBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fslParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FsLaddersBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FsLaddersBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FsLaddersBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FsLaddersBuilder>[1];
    const fb = new FsLaddersBuilder(mb, deps);
    const names = installedPartMethods(FsLaddersBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* FsLaddersBuilder's methods that live in part files (fsl/, assembler/install-part.ts). */",
  testImports: ['import { FsLaddersBuilder } from "../src/backend/wasm/fs-ladders.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where fs-ladders.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(FsLaddersBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but fs-ladders.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: fs-ladders.ts installs parts but ${TEST_FILE} is missing`);

// If the move refuses, the test file this run created is removed, and so
// is fsl/ if the run created it and left it empty.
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
// The new test file lists every part, and fs-ladders.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(FsLaddersBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: fs-ladders.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: fsl/${module}.ts is missing`);
}
