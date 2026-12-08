#!/usr/bin/env node
/* Unit I1: backend/wasm/inspect.ts (7,181 lines, almost all of it class
 * InspectBuilder, util.inspect's runtime half over WasmGC) is split into
 * parts under backend/wasm/inspb/, the partial-class pattern of the
 * Assembler, DynBuilder and StreamBuilder splits (assembler/install-part.ts).
 * Two steps, each refusing before it writes:
 *
 *   1. inspect.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): Node's inspect defaults, this
 *      tier's caps and the eq heap type to inspb/consts.ts, and the
 *      InspectDeps interface to inspb/deps.ts. A part cannot import a value
 *      from inspect.ts (inspect.ts imports the parts: a cycle), so the
 *      consts the methods read must live elsewhere first. Every importer of
 *      a moved name imports it from its new module.
 *   2. The methods move into parts (lib/method-move-unit.mjs with
 *      InspectBuilder's host and `init`, its first unit): `private` comes
 *      off what stays, the parts are installed after the class and listed
 *      in wasm-install-part.test.ts, with the check that a real
 *      InspectBuilder has no field hiding a part method.
 *
 * What stays in inspect.ts: its header (the design of the inspect port),
 * the fields (with the section headers over them), the constructor, the
 * build cache (cached) and the buffer accessor (ib), and the installPart
 * calls.
 *
 * Two methods are each one build over shared locals and closures, which a
 * pure move cannot cut: dynV (the dyn walker, 1,096 lines;
 * inspb/dyn-walk.ts) and cfValue (assert's failure-message printer, 879
 * lines; inspb/cf-value.ts). Both files go on eslint.config.mjs's
 * SIZE_PENDING with that reason.
 *
 * Comments elsewhere that name inspect.ts for a moved method or
 * declaration are repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/i1-inspect.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS } from "./i1-inspect-parts.mjs";

const TAG = "i1";
const HOST = {
  src: join(WASM, "inspect.ts"),
  out: join(WASM, "inspb"),
  className: "InspectBuilder",
  listStart: "  const inspParts: [string, object][] = [\n",
};

const DECLS = {
  consts: {
    header:
      "util.inspect's constants: Node's inspect defaults (maxStringLength,\n" +
      " * maxArrayLength, breakLength, compact, kMinLineLength), this tier's\n" +
      " * dyn-walker depth cap (S029) and assert's render depth, the fixed\n" +
      " * texts, and the eq heap type. What inspect.ts's InspectBuilder and its\n" +
      " * parts (inspb/) share.",
    names: [
      "MAX_STRING_LENGTH", "MAX_ARRAY_LENGTH", "MAX_DYN_DEPTH", "ASSERT_RENDER_DEPTH_OPTION", "INTERRUPTED", "NULL_PROTO",
      "MIN_LINE_LENGTH", "BREAK_LENGTH", "COMPACT", "EQ_HEAP", "EQ_REF",
    ],
  },
  deps: {
    header:
      "What inspect.ts's InspectBuilder needs from the module it builds into:\n" +
      " * InspectDeps (the emitter's string types, literals and number\n" +
      " * printing, and the dyn, BigInt and error surfaces it calls).",
    names: ["InspectDeps"],
  },
};

const TEST_BLOCK = `describe("the InspectBuilder's parts", () => {
  const inspParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts inspect.ts installs", () => {
    const listed = inspParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(InspectBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on InspectBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of inspParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(InspectBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an InspectBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof InspectBuilder>[0];
    const deps = {} as ConstructorParameters<typeof InspectBuilder>[1];
    const ib = new InspectBuilder(mb, deps);
    const names = installedPartMethods(InspectBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ib, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ib, "fns")).toBe(true);
    expect(Object.hasOwn(ib, "ibField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* InspectBuilder's methods that live in part files (inspb/, assembler/install-part.ts). */",
  testImports: ['import { InspectBuilder } from "../src/backend/wasm/inspect.js";'],
  testBlock: TEST_BLOCK,
};

const OVERSIZE = {
  "dyn-walk":
    "one 1096-line method (dynV: the dyn walker) whose body is one build over shared locals and closures; not cut by a\n" +
    "  // pure move",
  "cf-value":
    "one 879-line method (cfValue: assert's failure-message printer) whose body is one build over shared locals and\n" +
    "  // closures; not cut by a pure move",
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS, oversize: OVERSIZE });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}
