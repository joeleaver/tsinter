#!/usr/bin/env node
/* Unit RI1: backend/wasm/regex-interpreter.ts (3,640 lines, almost all of
 * it class RegexInterpreterBuilder, the WasmGC port of libregexp.c's
 * lre_exec) is split into parts under backend/wasm/reinterp/, the
 * partial-class pattern of the Assembler, HttpBuilder, PathBuilder and
 * the other builders' splits (assembler/install-part.ts). Two steps, each
 * refusing before it writes:
 *
 *   1. regex-interpreter.ts's top-level declarations other than the class
 *      move verbatim (lib/decls-to-modules.mjs): the FixedRangeTable
 *      interface to reinterp/range-table.ts and the REExecStateEnum
 *      constants to reinterp/exec-state.ts. A part cannot import a value
 *      from regex-interpreter.ts (it imports the parts: a cycle), so the
 *      consts the methods read must live elsewhere first.
 *   2. The methods move into parts (lib/method-move-unit.mjs with
 *      RegexInterpreterBuilder's host and `init`, its first unit):
 *      `private` comes off what stays, the parts are installed after the
 *      class and listed in wasm-install-part.test.ts, with the check that
 *      a real RegexInterpreterBuilder has no field hiding a part method.
 *
 * What stays in regex-interpreter.ts: its header (the design of the
 * port), the fields (with their comments), the constructor, the `casing`
 * accessor, and the installPart calls.
 *
 * execAt (the matcher, one 1,526-line method) is a part of its own,
 * reinterp/exec-at.ts, listed in SIZE_PENDING: a pure move cannot cut it.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ri1-regex-interp.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS } from "./ri1-regex-interp-parts.mjs";

const TAG = "ri1";
const HOST = {
  src: join(WASM, "regex-interpreter.ts"),
  out: join(WASM, "reinterp"),
  className: "RegexInterpreterBuilder",
  listStart: "  const reInterpParts: [string, object][] = [\n",
};

const DECLS = {
  "range-table": {
    header: "The fixed range table RegexInterpreterBuilder embeds for REOP_space /\n * REOP_not_space.",
    names: ["FixedRangeTable"],
  },
  "exec-state": {
    header: "The backtrack-entry type tags of RegexInterpreterBuilder's matcher\n * (libregexp.c's REExecStateEnum).",
    names: ["RE_EXEC_STATE_SPLIT", "RE_EXEC_STATE_LOOKAHEAD", "RE_EXEC_STATE_NEGATIVE_LOOKAHEAD"],
  },
};

const TEST_BLOCK = `describe("the RegexInterpreterBuilder's parts", () => {
  const reInterpParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts regex-interpreter.ts installs", () => {
    const listed = reInterpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexInterpreterBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on RegexInterpreterBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of reInterpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(RegexInterpreterBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a RegexInterpreterBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor builds the bytecode and capture array types and the
    // \\s / \\S tables, so it needs a real ModuleBuilder.
    const mb = new ModuleBuilder();
    const ri = new RegexInterpreterBuilder(mb, mb.arrayType("i16", true));
    const names = installedPartMethods(RegexInterpreterBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ri, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ri, "fns")).toBe(true);
    expect(Object.hasOwn(ri, "scratchGlobals")).toBe(true);
  });
});
`;

const INIT = {
  installComment:
    "/* RegexInterpreterBuilder's methods that live in part files (reinterp/, assembler/install-part.ts). */",
  testImports: ['import { RegexInterpreterBuilder } from "../src/backend/wasm/regex-interpreter.js";'],
  testBlock: TEST_BLOCK,
};

const OVERSIZE = {
  "exec-at":
    "one 1,526-line method (execAt: the lre_exec port proper, one dispatch loop over every opcode on shared\n" +
    "  // locals); not cut by a pure move",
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

// The bookkeeping that follows the move: each edit applies once, and a
// re-run (already applied) finds it done.
const edits = [
  ["eslint.config.mjs", '  "backend/wasm/regex-interpreter.ts",\n', "", '  "backend/wasm/reinterp/exec-at.ts",\n'],
  [
    "AGENTS.md",
    "`PathBuilder` (`backend/wasm/path.ts`, parts under `backend/wasm/pathb/`) and\n" +
      "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`)\n",
    "`PathBuilder` (`backend/wasm/path.ts`, parts under `backend/wasm/pathb/`),\n" +
      "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`) and\n" +
      "`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under\n" +
      "`backend/wasm/reinterp/`)\n",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * (net.ts, parts under netb/), PathBuilder (path.ts, parts under\n * pathb/) and HttpBuilder (http.ts, parts under httpb/). */",
    " * (net.ts, parts under netb/), PathBuilder (path.ts, parts under\n * pathb/), HttpBuilder (http.ts, parts under httpb/) and\n" +
      " * RegexInterpreterBuilder (regex-interpreter.ts, parts under\n * reinterp/). */",
  ],
];
// An edit is done when its result is present (for a deletion: when its
// anchor is gone and the given marker of the move having run is there);
// otherwise its anchor must be there, so a base whose text moved fails
// loudly instead of skipping the edit.
for (const [file, from, to, doneMarker] of edits) {
  const text = readFileSync(file, "utf8");
  if (doneMarker === undefined ? text.includes(to) : !text.includes(from) && text.includes(doneMarker)) continue; // done
  if (!text.includes(from)) throw new Error(`${TAG}: ${file}: anchor not found (has the base moved?)`);
  writeFileSync(file, replacedOnce(text, file, from, to, TAG));
}
