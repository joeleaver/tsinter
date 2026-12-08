#!/usr/bin/env node
/* Unit J1: backend/wasm/json.ts (5,901 lines, almost all of it class
 * JsonBuilder: JSON.parse's recursive-descent parser, the Simple Decimal
 * Conversion and the number formatters over it, and JSON.stringify's
 * output buffer, re-indenter, circular check and dyn walk) is split into
 * parts under backend/wasm/jsonb/, the partial-class pattern of the
 * Assembler, DynBuilder, ObjModel and StreamBuilder splits
 * (assembler/install-part.ts). Three steps, each refusing before it writes:
 *
 *   1. json.ts's module-level consts the methods read (the depth cap, the
 *      eq heap type, the seen frame's field indices and V8's snippet
 *      bounds) move verbatim (lib/decls-to-modules.mjs) to
 *      jsonb/layout.ts. A part cannot import a value from json.ts (json.ts
 *      imports the parts: a cycle). Every importer of a moved name
 *      imports it from its new module.
 *   2. JsonBuilder's two statics (the Simple Decimal Conversion's buffer
 *      size and shift bound) become exported module-level consts in
 *      jsonb/sdc-bounds.ts (lib/statics-to-module.mjs): every
 *      `JsonBuilder.X` becomes the bare `X`. The section header above them
 *      stays in json.ts (keepLead `upTo`), over the buffer's fields.
 *   3. The methods move into parts (lib/method-move-unit.mjs with
 *      JsonBuilder's host and `init`, its first unit): `private` comes off
 *      what stays, the parts are installed after the class and listed in
 *      wasm-install-part.test.ts, with the check that a real JsonBuilder
 *      has no field hiding a part method.
 *
 * What stays in json.ts: its header (the design of both directions), the
 * JsonDeps interface, the fields under their section headers and the
 * constructor (a part carries methods only), the installPart calls, and
 * jsonQuote (a compile-time helper the emitter imports; no method uses it).
 *
 * Comments elsewhere that name json.ts for a moved method or declaration
 * are repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/j1-json.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { staticsToModules } from "./lib/statics-to-module.mjs";
import { PARTS, REPOINTS } from "./j1-json-parts.mjs";

const TAG = "j1";
const HOST = {
  src: join(WASM, "json.ts"),
  out: join(WASM, "jsonb"),
  className: "JsonBuilder",
  listStart: "  const jsonParts: [string, object][] = [\n",
};

const DECLS = {
  layout: {
    header:
      "JSON's constants: the depth cap (C's SCR_JSON_MAX_DEPTH), the eq heap\n" +
      " * type circular detection compares by, a seen frame's field indices\n" +
      " * and V8's snippet bounds. What json.ts's JsonBuilder and its parts\n" +
      " * (jsonb/) share.",
    names: ["MAX_DEPTH", "EQ_HEAP", "EQ_REF", "SEEN_PTR", "SEEN_IS_ARRAY", "SEEN_PROP", "SEEN_INDEX", "SNIPPET_WHOLE_MAX", "SNIPPET_RADIUS"],
  },
};

const STATICS = {
  modules: {
    "sdc-bounds": {
      header:
        "The Simple Decimal Conversion's bounds: its digit buffer's size and\n" +
        " * the per-step shift, which JsonBuilder's sdc parts (jsonb/sdc*.ts)\n" +
        " * and the formatters read.",
      names: ["SDC_DIGITS", "SDC_MAX_SHIFT"],
    },
  },
  keepLead: [
    // The Simple Decimal Conversion's section header: it stays in json.ts,
    // over the buffer's fields.
    { name: "SDC_DIGITS", upTo: "/** Digits a double can ever need" },
  ],
};

const TEST_BLOCK = `describe("the JsonBuilder's parts", () => {
  const jsonParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts json.ts installs", () => {
    const listed = jsonParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(JsonBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on JsonBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of jsonParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(JsonBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a JsonBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof JsonBuilder>[0];
    const deps = {} as ConstructorParameters<typeof JsonBuilder>[1];
    const jb = new JsonBuilder(mb, deps);
    const names = installedPartMethods(JsonBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(jb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(jb, "fns")).toBe(true);
    expect(Object.hasOwn(jb, "jbDepthG")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* JsonBuilder's methods that live in part files (jsonb/, assembler/install-part.ts). */",
  testImports: ['import { JsonBuilder } from "../src/backend/wasm/json.js";'],
  testBlock: TEST_BLOCK,
};

// The three steps; if a later one refuses, the files the earlier ones
// wrote get their text back and the modules they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  created.push(...staticsToModules({ tag: TAG, host: HOST, ...STATICS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}
