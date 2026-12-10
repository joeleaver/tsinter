#!/usr/bin/env node
/* Unit RS1: backend/wasm/regex-state.ts (880 lines: the regex methods over
 * a stateful regex value on the WasmGC lanes, almost all of it class
 * RegexStateBuilder) is split into parts under backend/wasm/regex-stateb/,
 * the partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). One step, lib/method-move-unit.mjs with
 * RegexStateBuilder's host and `init` (its first unit), which refuses
 * before it writes:
 *
 *   - regex-state.ts's top-level struct field indices that the methods
 *     read (F_BC, F_CAPS, F_NAMES, F_LAST, V_LEN) move verbatim to
 *     regex-stateb/fields.ts (`init.shared`): a part cannot import a value
 *     from regex-state.ts (which imports the parts: a cycle). fields.ts
 *     imports nothing, so its consts initialize as before. No other file
 *     imports them.
 *   - The methods move into parts by responsibility: the small pieces,
 *     RegExpBuiltinExec and the match row; the view entry points; exec,
 *     Symbol.match and matchAll; Symbol.replace and the string-pattern
 *     replace; Symbol.split. `private` comes off what stays, the parts are
 *     installed after the class and listed in a new test file,
 *     wasm-install-part-regex-state.test.ts (created here first, since the
 *     lib requires its testFile to exist), with the check that a real
 *     RegexStateBuilder has no field hiding a part member.
 *   - The view entry points' section comment, which led the `views`
 *     accessor (it stays), moves to the front of bexecW (DETACHED_DOCS).
 *
 * What stays in regex-state.ts: its header (the spec algorithms, one
 * helper each), RegexStateDeps, the cache, the constructor, the plumbing
 * every part builds through (ref, fn and the type and `views` accessors)
 * and the installPart calls.
 *
 * The parts import A as a type (IMPORT_EDITS below: they use it only in
 * types). regex-state.ts's header says where the methods now live
 * (COMMENT_EDITS below), and comments elsewhere that name regex-state.ts for the W entry
 * points, split or replace name the part (REPOINTS). Then regex-state.ts
 * leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name RegexStateBuilder and its test
 * file with the other split classes.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/rs1-regex-state.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DETACHED_DOCS, PARTS, REPOINTS, SHARED, TEST_FILE, TEST_FILE_HEAD } from "./rs1-regex-state-parts.mjs";

const TAG = "rs1";
const HOST = {
  src: join(WASM, "regex-state.ts"),
  out: join(WASM, "regex-stateb"),
  className: "RegexStateBuilder",
  testFile: TEST_FILE,
  listStart: "  const reStateParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the RegexStateBuilder's parts", () => {
  const reStateParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts regex-state.ts installs", () => {
    const listed = reStateParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexStateBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on RegexStateBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of reStateParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(RegexStateBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a RegexStateBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its deps (every function is built on
    // first use), so empty deps make a real instance.
    const rs = new RegexStateBuilder({} as RegexStateDeps);
    const names = installedPartMethods(RegexStateBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(rs, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(rs, "cache")).toBe(true);
    expect(Object.hasOwn(rs, "d")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* RegexStateBuilder's methods that live in part files (regex-stateb/, assembler/install-part.ts). */",
  testImports: ['import { RegexStateBuilder, type RegexStateDeps } from "../src/backend/wasm/regex-state.js";'],
  testBlock: TEST_BLOCK,
  shared: SHARED,
};

/* [file it ends in, exact text, replacement]: regex-state.ts's header,
 * which describes the helpers the move puts in the parts, says where they
 * live. The text occurs exactly once in regex-state.ts before the move
 * (checked before anything is written) and after it, where it is
 * replaced. */
const COMMENT_EDITS = [
  [HOST.src,
    " * One helper per spec algorithm, each a module function built on first\n" +
    " * use, so a call site is \"evaluate the operands, call the helper\":\n",
    " * One helper per spec algorithm, each a module function built on first\n" +
    " * use (the methods live in parts under regex-stateb/), so a call site is\n" +
    " * \"evaluate the operands, call the helper\":\n"],
];

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where regex-state.ts installs no parts yet. A
// tree that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(RegexStateBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but regex-state.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: regex-state.ts installs parts but ${TEST_FILE} is missing`);

if (!installs) {
  const src = readFileSync(HOST.src, "utf8");
  for (const [, from] of COMMENT_EDITS) replacedOnce(src, HOST.src, from, "", TAG);
}

// The move; if it refuses, the test file this run created is removed, and
// so is regex-stateb/ if the run created it.
const outExisted = existsSync(HOST.out);
const created = [];
try {
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
} catch (err) {
  for (const file of created) rmSync(file);
  if (!outExisted && existsSync(HOST.out) && readdirSync(HOST.out).length === 0) rmdirSync(HOST.out);
  if (created.length) console.error(`${TAG}: refused; the test file this run created is removed`);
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
// have: every part copies regex-state.ts's value import of A (regex-state.ts
// constructs one in fn), but the parts use A only in types, so it becomes a
// type import there. Each line is replaced once, or (a re-run) is gone and
// its replacement is there once; anything else refuses. Import-line
// changes only.
const IMPORT_EDITS = [
  ...["core", "match", "replace", "split"].map((m) => [
    join(HOST.out, `${m}.ts`),
    'import { A, type X } from "../asm.js";\n',
    'import type { A, X } from "../asm.js";\n',
  ]),
  [join(HOST.out, "views.ts"), 'import { A } from "../asm.js";\n', 'import type { A } from "../asm.js";\n'],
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
// The new test file lists every part, and regex-state.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(RegexStateBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: regex-state.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: regex-stateb/${module}.ts is missing`);
}
if (!existsSync(join(HOST.out, `${SHARED.module}.ts`))) throw new Error(`${TAG}: regex-stateb/${SHARED.module}.ts is missing`);
