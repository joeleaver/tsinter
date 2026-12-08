#!/usr/bin/env node
/* Unit V1 of the oversize-file split: ir/validate.ts (5,873 lines: a
 * 1,215-line table, a 3,979-line validateFunction, validateModule and a
 * few helpers) becomes the `validate/` directory and is deleted (no
 * facade: every importer is repointed at the module holding each name).
 *
 * Three steps, each a pure move whose library header says what it edits,
 * why the result is the same program, and what it refuses:
 *
 *   1. lib/closure-switch.mjs cuts validateFunction's closures: most of
 *      checkExpr's cases (all but its default) and checkStmt's store cases
 *      move into top-level segment functions, routed from the closures'
 *      switches, reading validateFunction's bindings through one context
 *      object (`cx: CheckCx`). checkExpr's libCall case, a 1,090-line
 *      chain of `if (e.fn === ...)` checks, is cut further into four chain
 *      segments. Clauses that read validateFunction's mutable state (its
 *      `let`s: loop/break depths, finally depth) stay in checkStmt, so
 *      checkStmt's control-flow cases stay put.
 *   2. lib/table-parts.mjs splits LIB_FN_SIGS's literal into three part
 *      modules, spread back in order (same keys, order and values).
 *   3. lib/module-split-unit.mjs moves every top-level declaration, now
 *      including the segments, into the modules of MODULES.
 *
 * The chain segments read `e.kind` again after earlier ones ran, so the
 * run first proves nothing under ir/ assigns a `.kind` property and no
 * module under ir/ imports anything outside it at run time (the validator
 * calls only into ir/).
 *
 * Tables: tools/split/v1-ir-validate-tables.mjs.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/v1-ir-validate.mjs
 * On a tree where the split is already applied (validate.ts gone,
 * validate/ present) it does nothing. If step 3 refuses, validate.ts is
 * restored and nothing is written. */
import ts from "typescript";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { lineCount, MAX_LINES, writeOut } from "./lib/assembler-parts.mjs";
import { refuseAssignedProperty, segmentClosureSwitches } from "./lib/closure-switch.mjs";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { splitTable } from "./lib/table-parts.mjs";
import { CLOSURES, CTX, MODULES, SIG_PARTS } from "./v1-ir-validate-tables.mjs";

const TAG = "v1";
const IR = "packages/compiler/src/ir";
const SRC = join(IR, "validate.ts");
const OUT = join(IR, "validate");

if (!existsSync(SRC)) {
  if (existsSync(OUT)) {
    console.log(`${TAG}: already applied (validate.ts is gone, validate/ exists); nothing to do`);
    process.exit(0);
  }
  throw new Error(`${TAG}: ${SRC} not found; run from the repo root`);
}
if (existsSync(OUT)) throw new Error(`${TAG}: ${OUT} exists beside validate.ts; start from a fresh checkout`);

// The validator runs only code under ir/, and none of it assigns `.kind`.
const files = refuseAssignedProperty(IR, "kind", TAG);
refuseImportsLeaving(IR, TAG);
console.log(`${TAG}: no .kind assignment and no run-time import leaving ir/ in ${files} files`);

const original = readFileSync(SRC, "utf8");
const segmented = segmentClosureSwitches({ tag: TAG, file: SRC, text: original, host: "validateFunction", ctx: CTX, closures: CLOSURES });
const table = splitTable({
  tag: TAG, file: SRC, text: segmented, base: IR, out: OUT, name: "LIB_FN_SIGS", parts: SIG_PARTS,
  /* arrayOf and bytesOf (ir/nodes/types.ts) return a fresh `{ kind, elem }`
   * and change nothing. */
  pureCalls: ["arrayOf", "bytesOf"],
});
for (const [file, body] of table.files) {
  if (lineCount(body) > MAX_LINES) throw new Error(`${TAG}: ${file} would be ${lineCount(body)} lines, over ${MAX_LINES}`);
}

writeFileSync(SRC, table.text);
try {
  runModuleSplit({
    tag: TAG,
    base: IR,
    src: SRC,
    out: OUT,
    modules: MODULES,
    oversizeReasons: {},
    repoints: [],
    /* Import specifiers (as validate.ts writes them) a top-level statement
     * may read while its module evaluates: ir/nodes and the table parts
     * import nothing under ir/validate/, so they have always finished
     * evaluating first. */
    safeSources: ["./nodes.js", ...table.specs],
  });
} catch (e) {
  writeFileSync(SRC, original);
  throw e;
}
for (const [file, body] of table.files) {
  const [, n] = writeOut(file, body, TAG);
  console.log(`${String(n).padStart(5)}  ${file}`);
}

/* Refuses a run-time import (not `import type`) under `dir` whose relative
 * specifier leaves it. */
function refuseImportsLeaving(dir, tag) {
  const walk = (d) => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
  });
  for (const file of walk(dir)) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const s of sf.statements) {
      if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier) continue;
      const typeOnly = ts.isImportDeclaration(s) ? s.importClause?.isTypeOnly : s.isTypeOnly;
      if (typeOnly) continue;
      const target = join(dirname(file), s.moduleSpecifier.text);
      if (!s.moduleSpecifier.text.startsWith(".") || relative(dir, target).startsWith("..")) {
        throw new Error(`${tag}: ${file} imports ${s.moduleSpecifier.text} at run time; the validator may call outside ir/`);
      }
    }
  }
}
