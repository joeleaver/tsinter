#!/usr/bin/env node
/* Unit TM1: backend/wasm/timers.ts (1,617 lines: the timer runtime and
 * the event loop the host pumps, almost all of it class TimerBuilder) is
 * split into parts under backend/wasm/timersb/, the partial-class pattern
 * of the Assembler and the other builders (assembler/install-part.ts). Two
 * steps, each refusing before it writes:
 *
 *   1. timers.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): TimerDeps to timersb/deps.ts,
 *      and the timerT and immT field indices, TIMEOUT_MAX and the global
 *      initializers to timersb/layout.ts. A part cannot import a value
 *      from timers.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first. No other file imports a
 *      moved name.
 *   2. The methods move into parts by responsibility, following timers.ts's
 *      own sections (lib/method-move-unit.mjs with TimerBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in a new test file,
 *      wasm-install-part-timers.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      TimerBuilder has no field hiding a part member.
 *
 * What stays in timers.ts: its header (the inverted loop, what is ported
 * exactly from scr_async.c and Node, the clock), the fields, the
 * constructor, `cached`, the type getters, the globals, reffedCounters,
 * and the installPart calls.
 *
 * Then timers.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name TimerBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/tm1-timers.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./tm1-timers-parts.mjs";

const TAG = "tm1";
const HOST = {
  src: join(WASM, "timers.ts"),
  out: join(WASM, "timersb"),
  className: "TimerBuilder",
  testFile: TEST_FILE,
  listStart: "  const timerParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the TimerBuilder's parts", () => {
  const timerParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts timers.ts installs", () => {
    const listed = timerParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(TimerBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on TimerBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of timerParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(TimerBuilder.prototype, key);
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
  test("a TimerBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof TimerBuilder>[0];
    const deps = {} as ConstructorParameters<typeof TimerBuilder>[1];
    const tb = new TimerBuilder(mb, deps);
    const names = installedPartMethods(TimerBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(tb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(tb, "fns")).toBe(true);
    expect(Object.hasOwn(tb, "heapG")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* TimerBuilder's methods that live in part files (timersb/, assembler/install-part.ts). */",
  testImports: ['import { TimerBuilder } from "../src/backend/wasm/timers.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where timers.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(TimerBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but timers.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: timers.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is timersb/ if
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
// The new test file lists every part, and timers.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(TimerBuilder, ${exportName});`)) {
    throw new Error(`${TAG}: timers.ts does not install ${exportName}`);
  }
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: timersb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: timersb/${module}.ts is missing`);
}
