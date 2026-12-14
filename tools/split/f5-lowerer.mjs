#!/usr/bin/env node
/* Unit F5: frontend/lowering/lowerer.ts (10,142 lines, the class Lowerer:
 * ~400 methods, 186 fields, a constructor) is split under
 * frontend/lowering/lowererb/, the partial-class pattern of the backend's
 * builder splits (partial-class/install-part.ts). Two steps, each
 * refusing before it writes:
 *
 *   0. PRE_EDITS (f5-lowerer-parts.mjs): one parameter type annotation,
 *      declared there, so the method can leave the class body.
 *   1. Every method moves verbatim into a part by responsibility
 *      (lib/method-move-unit.mjs with Lowerer's host and `init`, its first
 *      unit): `private` comes off every member that stays, the parts are
 *      installed after the class and listed in
 *      wasm-install-part-lowerer.test.ts (new), with the check that a real
 *      Lowerer has no own property hiding a part method. A part method
 *      that calls a `: never` member as a statement gets an explicit
 *      `this: Lowerer` parameter, erased at emit
 *      (lib/narrowing-this-param.mjs).
 *   2. lib/state-bases.mjs: the fields whose initializers read no `this` move
 *      verbatim into state base classes (BASES), chained in the order
 *      given, Lowerer extending the last one.
 *
 * What stays in lowerer.ts: its header, the imports the rest uses, the
 * class's doc, the constructor, its parameter properties, the fields the
 * constructor assigns (TypeScript lets only the declaring class's own
 * constructor assign a `readonly` field), the fields whose initializers
 * read `this`, the get accessors, and the installPart calls.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/f5-lowerer.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { addNarrowingThisParams } from "./lib/narrowing-this-param.mjs";
import { moveToStateBases } from "./lib/state-bases.mjs";
import { BASES, INERT, PARTS, PRE_EDITS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./f5-lowerer-parts.mjs";

const TAG = "f5";
const LOWERING = "packages/compiler/src/frontend/lowering";
const HOST = {
  src: join(LOWERING, "lowerer.ts"),
  out: join(LOWERING, "lowererb"),
  className: "Lowerer",
  testFile: TEST_FILE,
  listStart: "  const lwParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the Lowerer's parts", () => {
  const lwParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts lowerer.ts installs", () => {
    const listed = lwParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Lowerer)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Lowerer.prototype, as installed, not enumerable", () => {
    for (const [name, part] of lwParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Lowerer.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a Lowerer instance has no own property named like a member installPart put on its prototype", () => {
    const dir = mkdtempSync(join(tmpdir(), "lowerer-parts-"));
    const file = join(dir, "main.ts");
    writeFileSync(file, "console.log(1);\\n");
    const program = ad.createProgram([file, ambientDtsPath(), fallbackDtsPath()], options7());
    try {
      const sf = program.getSourceFile(file)!;
      const lw = new Lowerer(program, sf, [sf], false);
      const names = installedPartMethods(Lowerer);
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => Object.hasOwn(lw, n))).toEqual([]);
      // Control: the instance carries the class's fields as own properties.
      expect(Object.hasOwn(lw, "checker")).toBe(true);
      expect(Object.hasOwn(lw, "runtimeFences")).toBe(true);
    } finally {
      program.dispose();
    }
  });
});
`;

const INIT = {
  installComment: "/* Lowerer's methods that live in part files (lowererb/, partial-class/install-part.ts). */",
  testImports: ['import { Lowerer } from "../src/frontend/lowering/lowerer.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where lowerer.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(Lowerer,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but lowerer.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: lowerer.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back and the files they created are removed.
const backup = new Map([HOST.src, ...REPOINTS.map(([file]) => file)].map((file) => [file, readFileSync(file, "utf8")]));
const created = [];
try {
  if (!installs) {
    let src = readFileSync(HOST.src, "utf8");
    for (const [from, to] of PRE_EDITS) src = replacedOnce(src, HOST.src, from, to, TAG);
    writeFileSync(HOST.src, src);
  }
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  const partFiles = Object.keys(PARTS).map((p) => join(HOST.out, `${p}.ts`));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
  if (!installs) created.push(...partFiles);
  addNarrowingThisParams({ tag: TAG, files: partFiles, className: HOST.className });
  created.push(...moveToStateBases({ tag: TAG, host: HOST, bases: BASES, inert: INERT }));
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file, { force: true });
  console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

// Each bookkeeping edit has landed: its new text is in its file (or, for a
// removal, the old text is gone). Checked on every run, a no-op included.
for (const [file, from, to] of REPOINTS) {
  const text = readFileSync(file, "utf8");
  const landed = to === "" ? !text.includes(from) : text.includes(to) && (to.includes(from) || !text.includes(from));
  if (!landed) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify((to || from).slice(0, 80))} has not landed`);
}
// The new test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
}
