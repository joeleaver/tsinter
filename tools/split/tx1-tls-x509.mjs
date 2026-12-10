#!/usr/bin/env node
/* Unit TX1: backend/wasm/tls-x509.ts (1,578 lines, almost all of it class
 * X509Builder, the certificate text the node:tls tier computes in the
 * module: PEM writing and reading, SHA-1, DER and the fields
 * tls.checkServerIdentity reads) is split into parts under
 * backend/wasm/tls-x509b/, the partial-class pattern of the Assembler and
 * the other builders (assembler/install-part.ts), as TL1 split its
 * neighbour tls.ts into tlsb/. Two steps, each refusing before it writes:
 *
 *   1. tls-x509.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): X509Deps to tls-x509b/deps.ts,
 *      pemRead's PEM_* codes to tls-x509b/codes.ts, x509Info's XI_* field
 *      indices to tls-x509b/layout.ts, and the base64 tables to
 *      tls-x509b/tables.ts. A part cannot import a value from tls-x509.ts
 *      (which imports the parts: a cycle), so what the methods read must
 *      live elsewhere first. Every importer of a moved name (crypto.ts,
 *      the error throws, tlsb/) imports it from its new module.
 *   2. The methods move into parts by responsibility, following
 *      tls-x509.ts's own sections (lib/method-move-unit.mjs with
 *      X509Builder's host and `init`, its first unit): `private` comes off
 *      what stays, the parts are installed after the class and listed in
 *      wasm-install-part-tls.test.ts (TL1 made it for TlsBuilder), with
 *      the check that a real X509Builder has no field hiding a part
 *      member. Each section comment goes with the method it leads, the
 *      first of its part.
 *
 * What stays in tls-x509.ts: its header (what the module computes and
 * which OpenSSL and Node sources it transcribes), the fields, the
 * constructor, the plumbing (fn, the type getters, the globals and the
 * interned tables, the error global, the info struct type), the small
 * pieces every part builds through (byte, string pushes and concatenation,
 * decimal and hex text), and the installPart calls.
 *
 * Then tls-x509.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md
 * and the test files' headers name X509Builder with the other split
 * classes (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/tx1-tls-x509.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE } from "./tx1-tls-x509-parts.mjs";

const TAG = "tx1";
const HOST = {
  src: join(WASM, "tls-x509.ts"),
  out: join(WASM, "tls-x509b"),
  className: "X509Builder",
  testFile: TEST_FILE,
  listStart: "  const x509Parts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the X509Builder's parts", () => {
  const x509Parts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts tls-x509.ts installs", () => {
    const listed = x509Parts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(X509Builder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on X509Builder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of x509Parts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(X509Builder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an X509Builder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof X509Builder>[0];
    const deps = {} as ConstructorParameters<typeof X509Builder>[1];
    const xb = new X509Builder(mb, deps);
    const names = installedPartMethods(X509Builder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(xb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(xb, "fns")).toBe(true);
    expect(Object.hasOwn(xb, "globalsField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* X509Builder's methods that live in part files (tls-x509b/, assembler/install-part.ts). */",
  testImports: ['import { X509Builder } from "../src/backend/wasm/tls-x509.js";'],
  testBlock: TEST_BLOCK,
};

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the modules they created are removed, and so is tls-x509b/
// if the run made it and it is left empty.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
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
// The test file lists every part.
const testText = readFileSync(TEST_FILE, "utf8");
for (const { exportName } of Object.values(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
}
