#!/usr/bin/env node
/* Unit HE1: backend/wasm/hostev.ts (2,674 lines, almost all of it class
 * HostEvBuilder, the host-event surfaces: process signal listeners, the
 * fs.watch FSWatcher, stdin and readline, and the shared foreign-source
 * dispatcher of evPoll sources 3-5) is split into parts under
 * backend/wasm/hostevb/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts). Two steps, each refusing
 * before it writes:
 *
 *   1. hostev.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): HostEvDeps to hostevb/deps.ts,
 *      the host ABI's sources, ops, kinds and messages to hostevb/abi.ts,
 *      the struct field indices and the eq heap type to hostevb/layout.ts,
 *      and the Fn builder to hostevb/fn.ts. A part cannot import a value
 *      from hostev.ts (which imports the parts: a cycle), so what the
 *      methods read must live elsewhere first.
 *   2. The methods, and the get-only accessors, move into parts by
 *      surface (lib/method-move-unit.mjs with HostEvBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in
 *      wasm-install-part-node-lib.test.ts, with the check that a real
 *      HostEvBuilder has no field hiding a part member. The section
 *      comment that led dataRef goes with stdin's first method
 *      (DETACHED_DOCS).
 *
 * What stays in hostev.ts: its header (the design of the three surfaces),
 * the fields, the constructor, and the installPart calls.
 *
 * Then hostev.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part-node-lib.test.ts's header list HostEvBuilder with
 * the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/he1-hostev.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, DETACHED_DOCS, PARTS, REPOINTS } from "./he1-hostev-parts.mjs";

const TAG = "he1";
const HOST = {
  src: join(WASM, "hostev.ts"),
  out: join(WASM, "hostevb"),
  className: "HostEvBuilder",
  testFile: "packages/compiler/test/wasm-install-part-node-lib.test.ts",
  listStart: "  const hevParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the HostEvBuilder's parts", () => {
  const hevParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts hostev.ts installs", () => {
    const listed = hevParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(HostEvBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on HostEvBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of hevParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(HostEvBuilder.prototype, key);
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
  test("a HostEvBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof HostEvBuilder>[0];
    const deps = {} as ConstructorParameters<typeof HostEvBuilder>[1];
    const hb = new HostEvBuilder(mb, deps);
    const names = installedPartMethods(HostEvBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(hb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(hb, "fns")).toBe(true);
    expect(Object.hasOwn(hb, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* HostEvBuilder's methods that live in part files (hostevb/, assembler/install-part.ts). */",
  testImports: ['import { HostEvBuilder } from "../src/backend/wasm/hostev.js";'],
  testBlock: TEST_BLOCK,
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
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
