#!/usr/bin/env node
/* Unit FS1: backend/wasm/fs.ts (3,027 lines, almost all of it class
 * FsBuilder, the fs core's builder: the staging primitive, the error
 * table rendered from a host status, and one helper per fs op) is split
 * into parts under backend/wasm/fsb/, the partial-class pattern of the
 * Assembler, PathBuilder and UrlEngine splits (assembler/install-part.ts).
 * Two steps:
 *   1. fs.ts's tables (CODES, EISDIR_CODE, FsCodeOverrides,
 *      FsOpTableEntry, OP_TABLE, STAT_RAW) move verbatim to fsb/tables.ts
 *      (lib/decls-to-modules.mjs): a part cannot import a value from
 *      fs.ts, which imports the parts. fs-errno-rows.test.ts, which reads
 *      CODES and OP_TABLE, imports them from there.
 *   2. The methods move into parts (lib/method-move-unit.mjs with
 *      FsBuilder's host and `init`, its first unit); `private` comes off
 *      what stays; the parts are installed after the class and listed in
 *      wasm-install-part.test.ts, with the check that a real FsBuilder has
 *      no field hiding a part method.
 * Then fs.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header list FsBuilder with the other split
 * classes (fs1-fs-parts.mjs's REPOINTS).
 *
 * What stays in fs.ts: its header (the design of the fs core), FsDeps,
 * the fields (with the section comments that lead them), the constructor,
 * the string-type accessors (strRef, strType), the build cache (cached),
 * and the installPart calls.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/fs1-fs.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS } from "./fs1-fs-parts.mjs";

const TAG = "fs1";
const HOST = {
  src: join(WASM, "fs.ts"),
  out: join(WASM, "fsb"),
  className: "FsBuilder",
  listStart: "  const fsbParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the FsBuilder's parts", () => {
  const fsbParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts fs.ts installs", () => {
    const listed = fsbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fsbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FsBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FsBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FsBuilder>[1];
    const fb = new FsBuilder(mb, deps);
    const names = installedPartMethods(FsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* FsBuilder's methods that live in part files (fsb/, assembler/install-part.ts). */",
  testImports: ['import { FsBuilder } from "../src/backend/wasm/fs.js";'],
  testBlock: TEST_BLOCK,
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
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
