#!/usr/bin/env node
/* Unit CO1: backend/wasm/collation.ts (1,041 lines: String.prototype.
 * localeCompare's root collation on the WasmGC lanes, almost all of it
 * class CollationBuilder) is split into parts under backend/wasm/collationb/,
 * the partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. collation.ts's top-level constants that the methods read move
 *      verbatim (lib/decls-to-modules.mjs) to collationb/layout.ts:
 *      TRIE_SLOTS, HAN_BASE, MID_BASE, IMPLICIT_BASE, HIGH_BASE and
 *      COMMON_ST. A part cannot import a value from collation.ts (which
 *      imports the parts: a cycle), so what the methods read must live
 *      elsewhere first. layout.ts imports only collation-tables.ts (no
 *      cycle, so its consts initialize as before). No other file imports
 *      a moved name. STOP_MESSAGE stays (tests import it from
 *      collation.ts), and so does stop, the one method that reads it.
 *   2. The methods move into parts by responsibility (lib/method-move-unit.mjs
 *      with CollationBuilder's host and `init`, its first unit): the
 *      unpack of the data segment, the per-code-point lookups and CE
 *      pushes, ICU's supplementary-mark quirk, and the comparison. `private`
 *      comes off what stays, the parts are installed after the class and
 *      listed in a new test file, wasm-install-part-collation.test.ts
 *      (created here first, since the lib requires its testFile to exist),
 *      with the check that a real CollationBuilder has no field hiding a
 *      part member.
 *
 * What stays in collation.ts: its header (the data, the trie shapes, the
 * comparison algorithm), STOP_MESSAGE, the fields, the constructor, the
 * plumbing every part builds through (ref, fn, div, rem, stop) and the
 * installPart calls.
 *
 * Two comments that pointed "below" or at "this file" for code now in the
 * parts name the part (COMMENT_EDITS below): collation.ts's header, and
 * HAN_BASE's note on prim (now in collationb/layout.ts).
 *
 * Three import lines are tidied (IMPORT_EDITS below): unpack.ts and
 * elements.ts import A as `type A` (they use it only in types), and
 * collation.ts's pruned import from collation-tables.ts is one line.
 *
 * Then collation.ts leaves eslint.config.mjs's SIZE_PENDING, AGENTS.md and
 * wasm-install-part.test.ts's header name CollationBuilder and its test
 * file with the other split classes, and three comments naming
 * collation.ts for markQuirks name collationb/quirks.ts (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/co1-collation.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./co1-collation-parts.mjs";

const TAG = "co1";
const HOST = {
  src: join(WASM, "collation.ts"),
  out: join(WASM, "collationb"),
  className: "CollationBuilder",
  testFile: TEST_FILE,
  listStart: "  const collParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the CollationBuilder's parts", () => {
  const collParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts collation.ts installs", () => {
    const listed = collParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(CollationBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on CollationBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of collParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(CollationBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a CollationBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor declares the array types, interns the data segment
    // and adds the globals, so it gets a real module; the trap is only stored.
    const cb = new CollationBuilder(new ModuleBuilder(), 0, () => {});
    const names = installedPartMethods(CollationBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "g")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* CollationBuilder's methods that live in part files (collationb/, assembler/install-part.ts). */",
  testImports: ['import { CollationBuilder } from "../src/backend/wasm/collation.js";'],
  testBlock: TEST_BLOCK,
};

/* [file it ends in, exact text, replacement]: comments that said "below"
 * or "this file" for code the move puts in a part. Each text occurs exactly
 * once in collation.ts before the move (checked before anything is
 * written) and in its file after it, where it is replaced. */
const COMMENT_EDITS = [
  [HOST.src,
    " * call to call (nothing here re-enters). test/collation-model.ts is this\n" +
    " * file in JavaScript, step for step; test/wasm-collation.test.ts holds it\n" +
    " * to Node's ICU over every code point and runs compiled programs on both\n" +
    " * lanes against Node. */\n",
    " * call to call (nothing here re-enters). test/collation-model.ts is this\n" +
    " * file and its parts (collationb/) in JavaScript, step for step;\n" +
    " * test/wasm-collation.test.ts holds it to Node's ICU over every code\n" +
    " * point and runs compiled programs on both lanes against Node. */\n"],
  [join(HOST.out, "layout.ts"),
    "/** Where Han and the implicit weights sit among the runtime primaries (see\n" +
    " * prim below): every explicit rank is below 0x40000. */\n",
    "/** Where Han and the implicit weights sit among the runtime primaries (see\n" +
    " * prim, in elements.ts): every explicit rank is below 0x40000. */\n"],
];

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where collation.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(CollationBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but collation.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: collation.ts installs parts but ${TEST_FILE} is missing`);

if (!installs) {
  const src = readFileSync(HOST.src, "utf8");
  for (const [, from] of COMMENT_EDITS) replacedOnce(src, HOST.src, from, "", TAG);
}

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is collationb/ if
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

// The comment edits: each text is replaced once, or (a re-run) is gone
// and its replacement is there once.
for (const [file, from, to] of COMMENT_EDITS) {
  const text = readFileSync(file, "utf8");
  if (text.includes(from)) writeFileSync(file, replacedOnce(text, file, from, to, TAG));
  else replacedOnce(text, file, to, to, TAG);
}

// Import lines the move leaves in a form a hand-written file would not
// have: unpack.ts and elements.ts copy collation.ts's value import of A,
// which they use only in types (collation.ts value-imports it for its own
// code), so A becomes `type A` there; and collation.ts's import from
// collation-tables.ts, pruned to one name, goes back on one line. Each
// line is replaced once, or (a re-run) is gone and its replacement is
// there once; anything else refuses. Import-line changes only.
const IMPORT_EDITS = [
  [join(HOST.out, "unpack.ts"),
    'import { A, I32, type X } from "../asm.js";\n',
    'import { type A, I32, type X } from "../asm.js";\n'],
  [join(HOST.out, "elements.ts"),
    'import { A, I32, type X } from "../asm.js";\n',
    'import { type A, I32, type X } from "../asm.js";\n'],
  [HOST.src,
    'import {\n  collDataBytes,\n} from "./collation-tables.js";\n',
    'import { collDataBytes } from "./collation-tables.js";\n'],
];
for (const [file, from, to] of IMPORT_EDITS) {
  const text = readFileSync(file, "utf8");
  const next = text.includes(from) ? replacedOnce(text, file, from, to, TAG) : replacedOnce(text, file, to, to, TAG);
  if (next !== text) writeFileSync(file, next);
  const after = readFileSync(file, "utf8");
  if (after.includes(from) || after.split(to).length !== 2) {
    throw new Error(`${TAG}: ${file}: the import edit ${JSON.stringify(to.slice(0, 60))} has not landed`);
  }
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
// The new test file lists every part, and collation.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(CollationBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: collation.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: collationb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: collationb/${module}.ts is missing`);
}
