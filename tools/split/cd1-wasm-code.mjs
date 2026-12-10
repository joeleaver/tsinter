#!/usr/bin/env node
/* Unit CD1: backend/wasm/code.ts (858 lines: class Code, the instruction
 * emitter, one small method per instruction the tier emits, and the
 * module-level settings those instructions read) is split into parts
 * under backend/wasm/codeb/, the partial-class pattern of the Assembler
 * and the other builders (assembler/install-part.ts). Two steps, each
 * refusing before it writes:
 *
 *   1. code.ts's top-level declarations move verbatim
 *      (lib/decls-to-modules.mjs) to codeb/state.ts: our memory's index
 *      and the engine's, the flat string type and guardChars, the
 *      zero-tail types, and library mode's trap hook and canonNaN
 *      function, each with its setters (an imported `let` cannot be
 *      assigned, so a setter goes with its variable). A part cannot import
 *      a value from code.ts (which imports the parts: a cycle), so what
 *      the methods read must live elsewhere first. state.ts imports
 *      nothing at run time. The files that import a moved name
 *      (module.ts, the Assembler's emission entry, the regex engine's
 *      module build and others) import it from codeb/state.ts instead.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with Code's host and `init`, its first unit): control flow, calls,
 *      locals and globals; linear memory; numbers; references with the GC
 *      structs and arrays. `private` comes off what stays (memarg), the
 *      parts are installed after the class and listed in a new test file,
 *      wasm-install-part-code.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real Code
 *      has no field hiding a part member.
 *
 * What stays in code.ts: its header, the fields (w, noTrapHook,
 * returnHook), the memarg encoding the memory part builds through, bytes()
 * and the installPart calls. installPart defines each method on
 * Code.prototype, non-enumerable, as the class body did; the instance
 * fields, and so an instance's shape, are unchanged.
 *
 * code.ts's header names where the instructions now live (COMMENT_EDITS).
 *
 * Then code.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name Code and its test file with the
 * other split classes, and comments elsewhere that named code.ts for
 * what now lives in codeb/ name the part or state.ts holding it
 * (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/cd1-wasm-code.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./cd1-wasm-code-parts.mjs";

const TAG = "cd1";
const HOST = {
  src: join(WASM, "code.ts"),
  out: join(WASM, "codeb"),
  className: "Code",
  testFile: TEST_FILE,
  listStart: "  const codeParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the Code's parts", () => {
  const codeParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts code.ts installs", () => {
    const listed = codeParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Code)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Code.prototype, as installed, not enumerable", () => {
    for (const [name, part] of codeParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Code.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a Code instance has no own property named like a member installPart put on its prototype", () => {
    const c = new Code();
    const names = installedPartMethods(Code);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(c, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(c, "w")).toBe(true);
    expect(Object.hasOwn(c, "noTrapHook")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* Code's methods that live in part files (codeb/, assembler/install-part.ts). */",
  testImports: ['import { Code } from "../src/backend/wasm/code.js";'],
  testBlock: TEST_BLOCK,
};

/* [file it ends in, exact text, replacement]: code.ts's header, which
 * described the file as holding one method per instruction, names the
 * parts. The text occurs exactly once in code.ts before the move (checked
 * before anything is written) and after it, where it is replaced. */
const COMMENT_EDITS = [
  [HOST.src,
    "/* The instruction-level opcode knowledge, one method per instruction the\n" +
    " * tier emits — shared by the emitter walk and the runtime-helper builders\n" +
    " * (numfmt.ts). Declaration-level bytes live in ModuleBuilder; integer\n" +
    " * encodings in ByteWriter. */\n",
    "/* The instruction-level opcode knowledge, one method per instruction the\n" +
    " * tier emits — shared by the emitter walk and the runtime-helper builders\n" +
    " * (numfmt.ts). Declaration-level bytes live in ModuleBuilder; integer\n" +
    " * encodings in ByteWriter. The instruction methods live in parts under\n" +
    " * codeb/, and the settings they read in codeb/state.ts. */\n"],
];

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where code.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(Code,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but code.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: code.ts installs parts but ${TEST_FILE} is missing`);

if (!installs) {
  const src = readFileSync(HOST.src, "utf8");
  for (const [, from] of COMMENT_EDITS) replacedOnce(src, HOST.src, from, "", TAG);
}

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is codeb/ if the
// run created it.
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

// The comment edits: each text is replaced once, or (a re-run) is gone
// and its replacement is there once.
for (const [file, from, to] of COMMENT_EDITS) {
  const text = readFileSync(file, "utf8");
  if (text.includes(from)) writeFileSync(file, replacedOnce(text, file, from, to, TAG));
  else replacedOnce(text, file, to, to, TAG);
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
// The new test file lists every part, and code.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(Code, ${exportName});`)) {
    throw new Error(`${TAG}: code.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: codeb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: codeb/${module}.ts is missing`);
}
