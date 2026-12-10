#!/usr/bin/env node
/* Unit TL1: backend/wasm/tls.ts (2,129 lines: node:tls and node:https on
 * the WasmGC tier, almost all of it class TlsBuilder) is split into parts
 * under backend/wasm/tlsb/, the partial-class pattern of the Assembler and
 * the other builders (assembler/install-part.ts). Two steps, each refusing
 * before it writes:
 *
 *   1. tls.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): TlsDeps to tlsb/deps.ts, tlsCall's ops
 *      to tlsb/abi.ts, the X509_V_ERR_* table to tlsb/verify.ts, and the
 *      eqref type, the dynamic kinds and the struct and closure layouts to
 *      tlsb/layout.ts. A part cannot import a value from tls.ts (which
 *      imports the parts: a cycle), so what the methods read must live
 *      elsewhere first. No other file imports a moved name.
 *   2. The methods move into parts by responsibility, following tls.ts's
 *      own sections (lib/method-move-unit.mjs with TlsBuilder's host and
 *      `init`, its first unit): `private` comes off what stays, the parts
 *      are installed after the class and listed in a new test file,
 *      wasm-install-part-tls.test.ts (created here first, since the lib
 *      requires its testFile to exist), with the check that a real
 *      TlsBuilder has no field hiding a part member.
 *
 * What stays in tls.ts: its header (the split between the host's TLS
 * engine and the module, and Node's sources), the fields, the constructor,
 * the plumbing (type getters, fn, the struct types), and the error,
 * dyn-reading and closure helpers every part builds through, and the
 * installPart calls.
 *
 * Then tls.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header name TlsBuilder and its test file
 * with the other split classes (REPOINTS). tls-x509.ts is not touched.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/tl1-tls.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { DECLS, PARTS, REPOINTS, TEST_FILE, TEST_FILE_HEAD } from "./tl1-tls-parts.mjs";

const TAG = "tl1";
const HOST = {
  src: join(WASM, "tls.ts"),
  out: join(WASM, "tlsb"),
  className: "TlsBuilder",
  testFile: TEST_FILE,
  listStart: "  const tlsParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the TlsBuilder's parts", () => {
  const tlsParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts tls.ts installs", () => {
    const listed = tlsParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(TlsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on TlsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of tlsParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(TlsBuilder.prototype, key);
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
  test("a TlsBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof TlsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof TlsBuilder>[1];
    const tb = new TlsBuilder(mb, deps);
    const names = installedPartMethods(TlsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(tb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(tb, "fns")).toBe(true);
    expect(Object.hasOwn(tb, "globalsField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* TlsBuilder's methods that live in part files (tlsb/, assembler/install-part.ts). */",
  testImports: ['import { TlsBuilder } from "../src/backend/wasm/tls.js";'],
  testBlock: TEST_BLOCK,
};

// The test file is new: created before the move (the lib requires it to
// exist), only on a tree where tls.ts installs no parts yet. A tree that
// has it without the installs is half converted.
const installs = readFileSync(HOST.src, "utf8").includes("installPart(TlsBuilder,");
if (existsSync(TEST_FILE) && !installs && readFileSync(TEST_FILE, "utf8") !== TEST_FILE_HEAD) {
  throw new Error(`${TAG}: ${TEST_FILE} exists but tls.ts installs no parts; start from a fresh checkout`);
}
if (installs && !existsSync(TEST_FILE)) throw new Error(`${TAG}: tls.ts installs parts but ${TEST_FILE} is missing`);

/* tls.ts ends with a local export list, `export { EV_SECURE, EV_TLS_ERROR,
 * X_HOSTID };`, which the libs do not handle. No file imports any of the
 * three from tls.ts (checked here), and each stays exported from where it
 * is declared: EV_SECURE and EV_TLS_ERROR from netb/abi.ts, X_HOSTID, like
 * every exported declaration the move takes out of tls.ts (TO_REJECT,
 * TO_CA, TO_CANAME), from its new module, tlsb/layout.ts. So the list
 * goes, before step 1, on a tree that has not been converted. */
const EXPORT_LIST = "\n\nexport { EV_SECURE, EV_TLS_ERROR, X_HOSTID };\n";
const LISTED = ["EV_SECURE", "EV_TLS_ERROR", "X_HOSTID"];

function importersOfListed() {
  const found = [];
  const walkDir = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === "node_modules" || ent.name === "dist") continue;
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walkDir(p);
      else if (/\.(ts|mts|cts|mjs|js)$/.test(ent.name)) {
        const text = readFileSync(p, "utf8");
        for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"[^"]*\/tls\.js"/g)) {
          if (LISTED.some((n) => new RegExp(`\\b${n}\\b`).test(m[1]))) found.push(p);
        }
      }
    }
  };
  walkDir("packages");
  walkDir("tests");
  return found;
}

function dropExportList() {
  const text = readFileSync(HOST.src, "utf8");
  if (installs) return;
  const at = text.indexOf(EXPORT_LIST);
  if (at < 0 || text.indexOf(EXPORT_LIST, at + 1) >= 0) throw new Error(`${TAG}: tls.ts's export list is not there exactly once`);
  const importers = importersOfListed();
  if (importers.length) throw new Error(`${TAG}: ${importers.join(", ")} import a listed name from tls.ts`);
  backup.set(HOST.src, text);
  writeFileSync(HOST.src, `${text.slice(0, at)}\n${text.slice(at + EXPORT_LIST.length)}`);
}

// The steps; if one refuses, the files the earlier ones wrote get their
// text back, the files they created are removed, and so is tlsb/ if the
// run created it.
const outExisted = existsSync(HOST.out);
const backup = new Map();
const created = [];
try {
  dropExportList();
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
// The new test file lists every part, and tls.ts installs every part.
const testText = readFileSync(TEST_FILE, "utf8");
const hostText = readFileSync(HOST.src, "utf8");
for (const [module, { exportName }] of Object.entries(PARTS)) {
  if (!testText.includes(`\n    ["${exportName}", ${exportName}],`)) {
    throw new Error(`${TAG}: ${TEST_FILE} does not list ${exportName}`);
  }
  if (!hostText.includes(`installPart(TlsBuilder, ${exportName});`)) throw new Error(`${TAG}: tls.ts does not install ${exportName}`);
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: tlsb/${module}.ts is missing`);
}
for (const module of Object.keys(DECLS)) {
  if (!existsSync(join(HOST.out, `${module}.ts`))) throw new Error(`${TAG}: tlsb/${module}.ts is missing`);
}
// The export list is gone, and nothing imports its names from tls.ts.
if (hostText.includes("export { EV_SECURE, EV_TLS_ERROR, X_HOSTID };")) throw new Error(`${TAG}: tls.ts still has its export list`);
if (importersOfListed().length) throw new Error(`${TAG}: a file imports a listed name from tls.ts`);
