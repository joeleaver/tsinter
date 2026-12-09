#!/usr/bin/env node
/* Unit RC1: backend/wasm/regex-compiler.ts (3,024 lines: the one RegExp
 * compiler, `%w.rec.compile`, almost all of it class RegexCompilerBuilder
 * and its lazily built functions) is split into parts under
 * backend/wasm/rxc/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts). Two steps, each refusing
 * before it writes:
 *
 *   1. regex-compiler.ts's top-level declarations other than the class
 *      move verbatim (lib/decls-to-modules.mjs): Lbl and RA, the
 *      depth-tracked A every function is written through, to
 *      rxc/control.ts, and the constants (C, the opcode classes, the atom
 *      kinds, MAX_NESTING, FM, the cr_op codes) to rxc/constants.ts. A
 *      part cannot import a value from regex-compiler.ts (which imports
 *      the parts: a cycle), so what the methods read must live elsewhere
 *      first.
 *   2. The function builders (the `fXxx` get-only accessors) move into
 *      parts by responsibility, and the helper methods into rxc/inline.ts
 *      (lib/method-move-unit.mjs with RegexCompilerBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in
 *      wasm-install-part-engines.test.ts, with the check that a real
 *      RegexCompilerBuilder has no field hiding a part member. Three
 *      section comments that lead a helper method go with the builder
 *      after it (DETACHED_DOCS).
 *
 * What stays in regex-compiler.ts: its header (the compiler's design),
 * the fields, the constructor, the globals and function plumbing (ref, G,
 * gg, gs, fn, lit, dataI32, dataU8, chk), and the value: the source and
 * flags builders, compileFn, and the outcome accessors (errKindFn,
 * errMessageFn, errCodeFn, errIdFn), with the installPart calls.
 *
 * Comments elsewhere that name regex-compiler.ts for a moved builder are
 * repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/rc1-regex-compiler.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, DETACHED_DOCS, PARTS, REPOINTS } from "./rc1-regex-compiler-parts.mjs";

const TAG = "rc1";
const HOST = {
  src: join(WASM, "regex-compiler.ts"),
  out: join(WASM, "rxc"),
  className: "RegexCompilerBuilder",
  testFile: "packages/compiler/test/wasm-install-part-engines.test.ts",
  listStart: "  const rxcParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the RegexCompilerBuilder's parts", () => {
  const rxcParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts regex-compiler.ts installs", () => {
    const listed = rxcParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexCompilerBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on RegexCompilerBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of rxcParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(RegexCompilerBuilder.prototype, key);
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
  test("a RegexCompilerBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the bytecode type and makes two array
    // types; the rest it stores.
    const mb = { arrayType: () => 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[0];
    const re = { bcType: 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[2];
    const rc = new RegexCompilerBuilder(mb, 0, re, () => 0);
    const names = installedPartMethods(RegexCompilerBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(rc, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(rc, "fns")).toBe(true);
    expect(Object.hasOwn(rc, "g")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* RegexCompilerBuilder's methods that live in part files (rxc/, assembler/install-part.ts). */",
  testImports: ['import { RegexCompilerBuilder } from "../src/backend/wasm/regex-compiler.js";'],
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
