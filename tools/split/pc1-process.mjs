#!/usr/bin/env node
/* Unit PC1: backend/wasm/process.ts (1,840 lines: the process host
 * contract's builder, almost all of it class ProcessBuilder, the
 * `%w.proc.*` functions) is split into parts under backend/wasm/processb/,
 * the partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. process.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): ProcessDeps to
 *      processb/deps.ts, and EQ_HEAP and REF_EQ (the exit listener
 *      struct's callback storage type) to processb/eq.ts. A part cannot
 *      import a value from process.ts (which imports the parts: a cycle),
 *      so what the methods read must live elsewhere first. No other file
 *      imports a moved name.
 *   2. The methods move into parts by responsibility, following
 *      process.ts's own sections (lib/method-move-unit.mjs with
 *      ProcessBuilder's host and `init`, its first unit): `private` comes
 *      off what stays, the parts are installed after the class and listed
 *      in a new test file, wasm-install-part-process.test.ts (created here
 *      first, since the lib requires its testFile to exist), with the
 *      check that a real ProcessBuilder has no field hiding a part member.
 *
 * What stays in process.ts: its header (the argv/env snapshot and the exit
 * listener list's design), the fields with their section comments, the
 * constructor, the plumbing every part builds through (strRef, strType,
 * cached), and the installPart calls.
 *
 * Then process.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name ProcessBuilder and its test
 * file with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/pc1-process.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./pc1-process-parts.mjs";

const TAG = "pc1";
const HOST = {
  src: join(WASM, "process.ts"),
  out: join(WASM, "processb"),
  className: "ProcessBuilder",
  testFile: TEST_FILE,
  listStart: "  const processParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the ProcessBuilder's parts", () => {
  const processParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts process.ts installs", () => {
    const listed = processParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ProcessBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ProcessBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of processParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ProcessBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ProcessBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ProcessBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ProcessBuilder>[1];
    const pb = new ProcessBuilder(mb, deps);
    const names = installedPartMethods(ProcessBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "argvGlobal")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* ProcessBuilder's methods that live in part files (processb/, assembler/install-part.ts). */",
  testImports: ['import { ProcessBuilder } from "../src/backend/wasm/process.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where process.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(ProcessBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but process.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: process.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is processb/ if
// the run created it.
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

// Each bookkeeping edit has landed: its new text is in its file (or, for a
// removal, the old text is gone). Checked on every run, a no-op included,
// against each entry's own text, so a tree where some edit is missing fails
// here rather than passing as "already applied".
for (const [file, from, to] of REPOINTS) {
  const text = readFileSync(file, "utf8");
  const landed = to === "" ? !text.includes(from) : text.includes(to) && (to.includes(from) || !text.includes(from));
  if (!landed) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify((to || from).slice(0, 80))} has not landed`);
}
// The new test file lists every part, process.ts installs every part, and
// every module exists.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(ProcessBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: process.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: processb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: processb/${module}.ts is missing`);
}
