#!/usr/bin/env node
/* Unit SM1: backend/wasm/statemachine.ts (4,136 lines: the resumable
 * lowering's design header, its output IR, its tables and scans, and
 * class FunctionLowering, which lowers one async function or generator)
 * is split under backend/wasm/smb/, the partial-class pattern of the
 * other builder splits (assembler/install-part.ts). Three steps, each
 * refusing before it writes:
 *
 *   1. statemachine.ts's top-level declarations other than the class, the
 *      entry point and the Refuse sink move verbatim
 *      (lib/decls-to-modules.mjs): the output IR to smb/wir.ts, the IR
 *      predicates to smb/predicates.ts, the box sites and jump scopes to
 *      smb/box-sites.ts, the suspension shapes to smb/suspensions.ts, the
 *      hoistable positions to smb/hoist-slots.ts, AsyncBail to
 *      smb/bail.ts and the pass's own names to smb/frame-names.ts. Every
 *      importer of a moved name imports it from its new module. The
 *      "the pass" section header, which led AsyncBail, stays in
 *      statemachine.ts over lowerResumableFunctions.
 *   2. The class FunctionLowering moves verbatim to
 *      smb/function-lowering.ts (lib/class-to-module.mjs), importing the
 *      Refuse type back from statemachine.ts (type-only: erased).
 *   3. Its methods move into parts (lib/method-move-unit.mjs with
 *      FunctionLowering's host and `init`, its first unit): `private`
 *      comes off what stays, the parts are installed after the class and
 *      listed in wasm-install-part.test.ts, with the check that a real
 *      FunctionLowering has no field hiding a part method. A part method
 *      that calls `this.decline(...)` (`: never`) as a statement gets an
 *      explicit `this: FunctionLowering` parameter, erased at emit, so
 *      the narrowing that call does in the class body still holds
 *      (lib/narrowing-this-param.mjs).
 *
 * What stays in statemachine.ts: its header (the design of the lowering,
 * which comments and tests cite by section), the Refuse type and
 * lowerResumableFunctions. What stays in smb/function-lowering.ts: the
 * class's doc, its fields (with their comments), the constructor, and the
 * installPart calls. Comments elsewhere that say "statemachine.ts" are
 * left as they are (a later comment unit repoints them).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/sm1-statemachine.mjs
 * On a tree where it has already run it does nothing. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { classToModule } from "./lib/class-to-module.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { addNarrowingThisParams } from "./lib/narrowing-this-param.mjs";
import { DECLS, PARTS } from "./sm1-statemachine-parts.mjs";

const TAG = "sm1";
const SM = join(WASM, "statemachine.ts");
const OUT = join(WASM, "smb");
const FL = join(OUT, "function-lowering.ts");
const BAIL = join(OUT, "bail.ts");
const CLS = "FunctionLowering";

const TEST_BLOCK = `describe("the FunctionLowering's parts", () => {
  const smbParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts function-lowering.ts installs", () => {
    const listed = smbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FunctionLowering)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FunctionLowering.prototype, as installed, not enumerable", () => {
    for (const [name, part] of smbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FunctionLowering.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FunctionLowering instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the function's loc, name, return type,
    // generator and locals.
    const mod = {} as ConstructorParameters<typeof FunctionLowering>[0];
    const fn = { locals: [] } as unknown as ConstructorParameters<typeof FunctionLowering>[1];
    const fl = new FunctionLowering(mod, fn, () => {});
    const names = installedPartMethods(FunctionLowering);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fl, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fl, "states")).toBe(true);
    expect(Object.hasOwn(fl, "refuse")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* FunctionLowering's methods that live in part files (smb/, assembler/install-part.ts). */",
  testImports: ['import { FunctionLowering } from "../src/backend/wasm/smb/function-lowering.js";'],
  testBlock: TEST_BLOCK,
};

const PASS_HEADER = "/* ── the pass ──────────────────────────────────────────────────────────── */\n\n";

// The steps; if a later one refuses, the files the earlier ones wrote get
// their text back and the files they created are removed.
const backup = new Map();
const created = [];
try {
  // Once the class has moved (step 2, which runs only after step 1), the
  // declarations step has nothing to find the class by: it ran.
  if (existsSync(FL)) {
    for (const m of Object.keys(DECLS)) if (!existsSync(join(OUT, `${m}.ts`))) throw new Error(`${TAG}: ${FL} exists but smb/${m}.ts does not; start from a fresh checkout`);
  } else created.push(...declsToModules({ tag: TAG, host: { src: SM, out: OUT, className: CLS }, modules: DECLS, backup }));
  // The section header that led AsyncBail heads the pass again.
  const bail = readFileSync(BAIL, "utf8");
  if (bail.includes(PASS_HEADER)) {
    const sm = readFileSync(SM, "utf8");
    backup.set(SM, backup.get(SM) ?? sm);
    writeFileSync(BAIL, replacedOnce(bail, BAIL, PASS_HEADER, "", TAG));
    writeFileSync(SM, replacedOnce(sm, SM, "/** Rewrite every resumable function in `mod` into ordinary IR.", PASS_HEADER + "/** Rewrite every resumable function in `mod` into ordinary IR.", TAG));
  }
  if (!readFileSync(SM, "utf8").includes(PASS_HEADER)) throw new Error(`${TAG}: the pass's section header is not in ${SM}`);
  created.push(
    ...classToModule({
      tag: TAG,
      host: { src: SM, className: CLS },
      dest: FL,
      header:
        "FunctionLowering: the resumable lowering of ONE async function or\n" +
        " * generator (statemachine.ts's header has the design;\n" +
        " * lowerResumableFunctions there runs it per function). Its fields and\n" +
        " * constructor live here; its methods live in parts under smb/,\n" +
        " * installed below (assembler/install-part.ts).",
      backup,
    }),
  );
  runMethodMoveUnit({
    tag: TAG,
    host: { src: FL, out: OUT, className: CLS, listStart: "  const smbParts: [string, object][] = [\n" },
    init: INIT,
    parts: PARTS,
  });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file, { force: true });
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

// A part method that calls `this.decline(...)` (declared `: never`) as a
// statement gets an explicit `this: FunctionLowering` (lib/narrowing-this-param.mjs).
addNarrowingThisParams({ tag: TAG, files: Object.keys(PARTS).map((p) => join(OUT, `${p}.ts`)), className: CLS });

// The bookkeeping that follows the move: each edit applies once, and a
// re-run (already applied) finds it done.
const edits = [
  ["eslint.config.mjs", '  "backend/wasm/statemachine.ts",\n', "", '  "backend/wasm/strings.ts",\n'],
  [
    "AGENTS.md",
    "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`) and\n" +
      "`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under\n" +
      "`backend/wasm/reinterp/`)\n",
    "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`),\n" +
      "`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under\n" +
      "`backend/wasm/reinterp/`) and\n" +
      "`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`)\n",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * pathb/), HttpBuilder (http.ts, parts under httpb/) and\n * RegexInterpreterBuilder (regex-interpreter.ts, parts under\n * reinterp/). */",
    " * pathb/), HttpBuilder (http.ts, parts under httpb/),\n * RegexInterpreterBuilder (regex-interpreter.ts, parts under\n * reinterp/) and FunctionLowering (smb/function-lowering.ts, parts\n * under smb/). */",
  ],
];
// An edit is done when its result (or, for a deletion, the given marker of
// the move having run plus the deleted text's absence) is present;
// otherwise its anchor must be there, so a base whose text moved fails
// loudly instead of skipping the edit.
for (const [file, from, to, doneMarker] of edits) {
  const text = readFileSync(file, "utf8");
  const done = doneMarker === undefined ? text.includes(to) : text.includes(doneMarker) && !text.includes(from);
  if (done) continue;
  if (!text.includes(from)) throw new Error(`${TAG}: ${file}: anchor not found (has the base moved?)`);
  const out = replacedOnce(text, file, from, to, TAG);
  if (to !== "" && !out.includes(to)) throw new Error(`${TAG}: ${file}: edit did not land`);
  writeFileSync(file, out);
}
