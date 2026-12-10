#!/usr/bin/env node
/* Unit ST1: backend/wasm/strings.ts (1,907 lines: the UTF-16-exact string
 * method surface, almost all of it class StrBuilder, the `%w.str.*`
 * helpers) is split into parts under backend/wasm/stringsb/, the
 * partial-class pattern of the Assembler and the other builders
 * (assembler/install-part.ts). Two steps, each refusing before it writes:
 *
 *   1. strings.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): the flatten crossing (the
 *      module's crossing, setFlatCrossing, emitFlat, emitFlatInline,
 *      emitIfFlat, emitFlatCast and their helpers) to stringsb/flat.ts,
 *      and StrDeps to stringsb/deps.ts. A part cannot import a value from
 *      strings.ts (which imports the parts: a cycle), so what the methods
 *      read must live elsewhere first. Every importer of a moved name
 *      imports it from its new module.
 *   2. The methods move into parts by responsibility
 *      (lib/method-move-unit.mjs with StrBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in a new test file,
 *      wasm-install-part-strings.test.ts (created here first, since the
 *      lib requires its testFile to exist), with the check that a real
 *      StrBuilder has no field hiding a part member.
 *
 * What stays in strings.ts: its header (the design of the string surface),
 * the class's fields, the constructor, and the installPart calls.
 *
 * Then strings.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and wasm-install-part.test.ts's header name StrBuilder and its test file
 * with the other split classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/st1-strings.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./st1-strings-parts.mjs";

const TAG = "st1";
const HOST = {
  src: join(WASM, "strings.ts"),
  out: join(WASM, "stringsb"),
  className: "StrBuilder",
  testFile: TEST_FILE,
  listStart: "  const strParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the StrBuilder's parts", () => {
  const strParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts strings.ts installs", () => {
    const listed = strParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(StrBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on StrBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of strParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(StrBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a StrBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof StrBuilder>[0];
    const deps = {} as ConstructorParameters<typeof StrBuilder>[2];
    const sb = new StrBuilder(mb, 0, deps);
    const names = installedPartMethods(StrBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(sb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(sb, "fns")).toBe(true);
    expect(Object.hasOwn(sb, "deps")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* StrBuilder's methods that live in part files (stringsb/, assembler/install-part.ts). */",
  testImports: ['import { StrBuilder } from "../src/backend/wasm/strings.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where strings.ts installs no parts yet. A tree
// that has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(StrBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but strings.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: strings.ts installs parts but ${TEST_FILE} is missing`);

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is stringsb/ if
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
// The new test file lists every part, and strings.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(StrBuilder, ${exportName});`)) throw new Error(`${TAG}: strings.ts does not install ${exportName}`);
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: stringsb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: stringsb/${module}.ts is missing`);
}
// No file imports a moved declaration from strings.ts any more.
const movedNames = Object.values(DECLS).flatMap(({ names }) => names);
const HOST_JS = HOST.src.replace(/\.ts$/, ".js");
function staleImporters(dir, found) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) staleImporters(p, found);
    else if (/\.(ts|mts|cts)$/.test(ent.name)) {
      // Only imports that resolve to this strings.ts (httpb/ and
      // assembler/scalar/ have strings.ts files of their own).
      for (const m of readFileSync(p, "utf8").matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"(\.[^"]*\/strings\.js)"/g)) {
        if (join(dirname(p), m[2]) !== HOST_JS) continue;
        if (movedNames.some((n) => new RegExp(`\\b${n}\\b`).test(m[1]))) found.push(p);
      }
    }
  }
  return found;
}
const stale = [...staleImporters("packages", []), ...staleImporters("tests", [])];
if (stale.length) throw new Error(`${TAG}: ${stale.join(", ")} still import a moved name from strings.ts`);
