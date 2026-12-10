#!/usr/bin/env node
/* Unit RP1: backend/wasm/ropes.ts (794 lines: class Ropes, the WasmGC
 * tier's string concatenation nodes, V8's ConsString, and the slice view
 * type beside them, plus the module-level constants they read) is split
 * into parts under backend/wasm/ropesb/, the partial-class pattern of the
 * Assembler and the other builders (assembler/install-part.ts). Two steps,
 * each refusing before it writes:
 *
 *   1. ropes.ts's top-level constants move verbatim
 *      (lib/decls-to-modules.mjs) to ropesb/layout.ts: V8's ConsString
 *      minimum and String::kMaxLength, the short-tail merge bound, the
 *      flatten stack's size, the eq/any reference types and the rope and
 *      slice field indices. A part cannot import a value from ropes.ts
 *      (which imports the parts: a cycle), so what the methods read must
 *      live elsewhere first. layout.ts imports only a type, so its consts
 *      initialize as before. The files that import a moved name (slices.ts,
 *      vec/join.ts, stringsb/resize.ts) import it from ropesb/layout.ts
 *      instead.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with Ropes's host and `init`, its first unit): the flatten walk, and
 *      concatenation (flatCat and the VALUE cat). `private` comes off what
 *      stays, the parts are installed after the class and listed in a new
 *      test file, wasm-install-part-ropes.test.ts (created here first,
 *      since the lib requires its testFile to exist), with the check that a
 *      real Ropes has no field hiding a part member.
 *
 * What stays in ropes.ts: its header, the fields and constructor, the two
 * struct types (ropeType, sliceType), the crossings every caller reaches
 * (len, flat, flatCast, materialise and emitNodeFlat), the helpers every
 * method builds through (strRef, cached) and the installPart calls.
 * installPart defines each method on Ropes.prototype, non-enumerable, as
 * the class body did; the instance fields, and so an instance's shape, are
 * unchanged.
 *
 * ropes.ts's header and the constructor's note on viewsLive name where the
 * moved code lives (COMMENT_EDITS).
 *
 * Then ropes.ts leaves eslint.config.mjs's SIZE_PENDING, AGENTS.md and
 * wasm-install-part.test.ts's header name Ropes and its test file with the
 * other split classes, and comments that named ropes.ts (or "the file
 * comment") for what now lives in ropesb/ name the file holding it
 * (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/rp1-ropes.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./rp1-ropes-parts.mjs";

const TAG = "rp1";
const HOST = {
  src: join(WASM, "ropes.ts"),
  out: join(WASM, "ropesb"),
  className: "Ropes",
  testFile: TEST_FILE,
  listStart: "  const ropesParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the Ropes's parts", () => {
  const ropesParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts ropes.ts installs", () => {
    const listed = ropesParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Ropes)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Ropes.prototype, as installed, not enumerable", () => {
    for (const [name, part] of ropesParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Ropes.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a Ropes instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments (every type and function
    // is declared on first use), so placeholders make a real instance.
    const r = new Ropes({} as ModuleBuilder, 0, () => 0, () => 0);
    const names = installedPartMethods(Ropes);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(r, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(r, "fns")).toBe(true);
    expect(Object.hasOwn(r, "mb")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* Ropes's methods that live in part files (ropesb/, assembler/install-part.ts). */",
  testImports: [
    'import type { ModuleBuilder } from "../src/backend/wasm/module.js";',
    'import { Ropes } from "../src/backend/wasm/ropes.js";',
  ],
  testBlock: TEST_BLOCK,
};

/* [file it ends in, exact text, replacement]: ropes.ts's header, which
 * describes the flatten walk and concatenation the move puts in the
 * parts, says where they live, and the constructor's note on viewsLive,
 * which pointed at the shape tests "below", names the parts too. Each
 * text occurs exactly once in ropes.ts before the move (checked before
 * anything is written) and after it, where it is replaced. */
const COMMENT_EDITS = [
  [HOST.src,
    " * child may be a view; a view's base is always flat.\n" +
    " *\n" +
    " * Nothing here is observable:",
    " * child may be a view; a view's base is always flat.\n" +
    " *\n" +
    " * The flatten walk lives in ropesb/flatten.ts, concatenation (flatCat,\n" +
    " * cat) in ropesb/concat.ts, Ropes's parts; the limits, reference types\n" +
    " * and field indices in ropesb/layout.ts.\n" +
    " *\n" +
    " * Nothing here is observable:"],
  [HOST.src,
    "     * every shape test below then knows the third shape. Without it the\n" +
    "     * helpers are byte-identical to S2's. */\n",
    "     * every shape test here and in ropesb/ then knows the third shape.\n" +
    "     * Without it the helpers are byte-identical to S2's. */\n"],
];

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where ropes.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(Ropes,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but ropes.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: ropes.ts installs parts but ${TEST_FILE} is missing`);

if (!installs) {
  const src = readFileSync(HOST.src, "utf8");
  for (const [, from] of COMMENT_EDITS) replacedOnce(src, HOST.src, from, "", TAG);
}

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is ropesb/ if the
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
// The new test file lists every part, and ropes.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(Ropes, ${exportName});`)) {
    throw new Error(`${TAG}: ropes.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: ropesb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: ropesb/${module}.ts is missing`);
}
