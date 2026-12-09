#!/usr/bin/env node
/* Unit EV1: backend/wasm/events.ts (2,669 lines, almost all of it class
 * EventsBuilder, the node:events EventEmitter registry over WasmGC) is
 * split into parts under backend/wasm/eventsb/, the partial-class pattern
 * of the Assembler and the other builders (assembler/install-part.ts).
 * Two steps, each refusing before it writes:
 *
 *   1. events.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): the eq heap type, the structs'
 *      field indices and the emitter prefix fields to eventsb/layout.ts,
 *      and EventsDeps to eventsb/deps.ts. A part cannot import a value from
 *      events.ts (which imports the parts: a cycle), so what the methods
 *      read must live elsewhere first. Every importer of a moved name
 *      imports it from its new module.
 *   2. The methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with EventsBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are installed
 *      after the class and listed in a new test file,
 *      wasm-install-part-events.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      EventsBuilder has no field hiding a part member. The maxListeners
 *      section comment, which led the field defaultMaxG, goes with the
 *      first maxListeners method (DETACHED_DOCS).
 *
 * What stays in events.ts: its header (the registry's ABI and scope), the
 * fields, the constructor, and the installPart calls.
 *
 * Then events.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name EventsBuilder and its test
 * file with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ev1-events.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, DETACHED_DOCS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./ev1-events-parts.mjs";

const TAG = "ev1";
const HOST = {
  src: join(WASM, "events.ts"),
  out: join(WASM, "eventsb"),
  className: "EventsBuilder",
  testFile: TEST_FILE,
  listStart: "  const evParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the EventsBuilder's parts", () => {
  const evParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts events.ts installs", () => {
    const listed = evParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(EventsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on EventsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of evParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(EventsBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an EventsBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof EventsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof EventsBuilder>[1];
    const eb = new EventsBuilder(mb, deps);
    const names = installedPartMethods(EventsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(eb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(eb, "fns")).toBe(true);
    expect(Object.hasOwn(eb, "defaultMaxG")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* EventsBuilder's methods that live in part files (eventsb/, assembler/install-part.ts). */",
  testImports: ['import { EventsBuilder } from "../src/backend/wasm/events.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where events.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(EventsBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but events.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: events.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back and the files they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  if (!existsSync(TEST_FILE)) {
    writeFileSync(TEST_FILE, TEST_FILE_HEAD);
    created.push(TEST_FILE);
  }
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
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
// The new test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
