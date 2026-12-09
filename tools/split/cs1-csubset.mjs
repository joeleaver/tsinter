#!/usr/bin/env node
/* Unit CS1: backend/wasm/csubset.ts (2,058 lines: the compiler of the C
 * subset V8's ieee754.cc, the bigint core and timsort are written in) is
 * split into modules and parts under backend/wasm/csubsetb/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Three steps, each refusing before it
 * writes:
 *
 *   1. csubset.ts's top-level declarations other than the two classes
 *      that build code (CCompiler and FnGen, which name each other) move
 *      verbatim (lib/decls-to-modules.mjs): CSubsetError, the lexer, the
 *      preprocessor, the AST, the parser (parseC) and what code
 *      generation shares, each to a module of csubsetb/. A part cannot
 *      import a value from csubset.ts (which imports the parts: a cycle),
 *      so what FnGen's methods read must live elsewhere first. Every
 *      importer of a moved name (sort.ts, ieee754.ts, bigint.ts and two
 *      tests) imports it from its new module.
 *   2. FnGen becomes exported (`export class FnGen`): its parts declare
 *      their methods on it by module augmentation, and the install-part
 *      test constructs one.
 *   3. FnGen's methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with FnGen's host and `init`, its first
 *      unit): `private` comes off what stays, the parts are installed
 *      after the class and listed in a new
 *      wasm-install-part-csubset.test.ts, with the check that a real FnGen
 *      has no field hiding a part member. A part method that calls a
 *      never-returning member (`this.err(...)`) as a statement gets an
 *      explicit `this: FnGen`, so the narrowing that call does in the
 *      class body still holds (lib/narrowing-this-param.mjs).
 *
 * What stays in csubset.ts: its header (what the subset is and what each
 * construct means), CCompiler, FnGen's fields and constructor, and the
 * installPart calls.
 *
 * Then csubset.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name FnGen and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/cs1-csubset.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { addNarrowingThisParams } from "./lib/narrowing-this-param.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./cs1-csubset-parts.mjs";

const TAG = "cs1";
const HOST = {
  src: join(WASM, "csubset.ts"),
  out: join(WASM, "csubsetb"),
  className: "FnGen",
  testFile: TEST_FILE,
  listStart: "  const fnGenParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the FnGen's parts", () => {
  const fnGenParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts csubset.ts installs", () => {
    const listed = fnGenParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FnGen)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FnGen.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fnGenParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FnGen.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FnGen instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor compiles the function's body, so it gets a real one:
    // \`int f(int a) { return a; }\`.
    const f: ConstructorParameters<typeof FnGen>[2] = {
      name: "f",
      ret: "int",
      params: [{ name: "a", t: "int" }],
      body: [{ k: "ret", e: { k: "id", name: "a", line: 1 }, line: 1 }],
      line: 1,
    };
    const unit: ConstructorParameters<typeof FnGen>[1] = { funcs: new Map([["f", f]]), globals: new Map() };
    const cc = new CCompiler(new ModuleBuilder(), unit, "t.");
    const g = new FnGen(cc, unit, f, () => 0);
    const names = installedPartMethods(FnGen);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(g, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(g, "code")).toBe(true);
    expect(Object.hasOwn(g, "scopes")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* FnGen's methods that live in part files (csubsetb/, assembler/install-part.ts). */",
  testImports: ['import { CCompiler, FnGen } from "../src/backend/wasm/csubset.js";'],
  testBlock: TEST_BLOCK,
};

// Step 2's edit: FnGen is exported.
const CLASS_LINE = "\nclass FnGen {\n";
const EXPORTED_LINE = "\nexport class FnGen {\n";
function exportFnGen(backup) {
  const text = readFileSync(HOST.src, "utf8");
  if (text.includes(EXPORTED_LINE)) return;
  const at = text.indexOf(CLASS_LINE);
  if (at < 0 || text.indexOf(CLASS_LINE, at + 1) >= 0) throw new Error(`${TAG}: ${HOST.src}: \`class FnGen {\` not found exactly once`);
  if (!backup.has(HOST.src)) backup.set(HOST.src, text);
  writeFileSync(HOST.src, text.slice(0, at) + EXPORTED_LINE + text.slice(at + CLASS_LINE.length));
}

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where csubset.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(FnGen,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but csubset.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: csubset.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back and the files they created are removed (and csubsetb/, if
// this run created it and it is left empty).
const backup = new Map();
const created = [];
const outExisted = existsSync(HOST.out);
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  exportFnGen(backup);
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (!outExisted && existsSync(HOST.out)) rmdirSync(HOST.out); // empty now: refuses otherwise
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

// In the class body `this.err(line, msg)` (declared `: never`) narrows what
// follows it; in a part's object literal `this` is typed only by the
// contextual ThisType<FnGen>, which does not narrow, so each part method
// that calls err (or another never-returning member) as a statement gets an
// explicit `this: FnGen`, erased at emit (lib/narrowing-this-param.mjs).
// Methods that already have one are left alone, so a re-run changes nothing.
addNarrowingThisParams({ tag: TAG, files: Object.keys(PARTS).map((p) => join(HOST.out, `${p}.ts`)), className: HOST.className });

// Each bookkeeping edit has landed: its new text is in its file (or, for a
// removal, the old text is gone). Checked on every run, a no-op included,
// against each entry's own text, so a tree where some edit is missing fails
// here rather than passing as "already applied".
for (const [file, from, to] of REPOINTS) {
  const text = readFileSync(file, "utf8");
  const landed = to === "" ? !text.includes(from) : text.includes(to) && (to.includes(from) || !text.includes(from));
  if (!landed) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify((to || from).slice(0, 80))} has not landed`);
}
if (!readFileSync(HOST.src, "utf8").includes(EXPORTED_LINE)) throw new Error(`${TAG}: ${HOST.src} does not export FnGen`);
// The new test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
