#!/usr/bin/env node
/* Unit L1 of the oversize-file split: frontend/lowering/lower-exprs.ts
 * (15,237 lines of top-level functions) becomes the `exprs/` directory,
 * one module per responsibility, and is deleted (no facade: every
 * importer is repointed at the module that now holds each name).
 *
 * A PURE MOVE. Every top-level declaration is copied verbatim, with its
 * leading comments, from the TypeScript AST span of the original file
 * (lib/assembler-parts.mjs's makeSpan). The only edits are around the
 * declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use (the original import specifiers, re-pathed one level down, plus
 *     the sibling modules that hold the other moved declarations; a type
 *     is imported with `type`);
 *   - a declaration another module now uses gets an `export ` keyword;
 *   - every importer of lower-exprs.ts gets each name from its module
 *     (lib/module-split.mjs's repointedImporters), and lower-exprs.ts is
 *     deleted;
 *   - eslint.config.mjs's SIZE_PENDING drops lower-exprs.ts and lists, in
 *     its place, the three modules that hold one function each too long
 *     for any module (OVERSIZE_REASONS); every other module is within
 *     700 lines (a module over that is refused);
 *   - comments and SEMANTICS.md entries that name lower-exprs.ts name the
 *     module now holding the code they mean (REPOINTS in
 *     l1-lower-exprs-repoints.mjs). Dated design docs and survey results
 *     (docs/design/, tests/real-apps-round3/) cite line numbers of their
 *     day and are left as written.
 *
 * Module evaluation order: the modules import each other in cycles (as
 * lower-exprs.ts and its importers already did), so the run refuses a
 * top-level statement whose evaluation reads a sibling module's binding
 * or an import outside EVAL_SAFE_SOURCES, a module-level `let` used
 * outside its module, and an importer that reads a moved name while it
 * evaluates (lib/module-split.mjs).
 *
 * References are resolved with a one-file type checker, so a local that
 * shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/l1-lower-exprs.mjs
 * It refuses if a declaration is assigned twice, not assigned, or not
 * found. Every file's new text is computed, and every check made, before
 * anything is written. On a tree where the split is already applied
 * (lower-exprs.ts gone, exprs/ present) it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collect, importLines, lineCount, makeRefs, makeSpan, MAX_LINES, oneFileHost, writeOut } from "./lib/assembler-parts.mjs";
import { replacedOnce } from "./lib/method-move-unit.mjs";
import { evalSafetyProblems, importerEvalProblems, repointedImporters, sizePendingText } from "./lib/module-split.mjs";
import { MODULES, OVERSIZE_REASONS } from "./l1-lower-exprs-modules.mjs";
import { REPOINTS } from "./l1-lower-exprs-repoints.mjs";

const TAG = "l1";
const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lower-exprs.ts");
const OUT = join(LOWERING, "exprs");
const SIZE_CONFIG_FILE = "eslint.config.mjs";
const IMPORTER_ROOTS = ["packages", "tests"];

/* Import specifiers (as lower-exprs.ts writes them) a top-level statement
 * may read while its module evaluates: ir/nodes never imports frontend/,
 * so it has always finished evaluating first. */
const EVAL_SAFE_SOURCES = ["../../ir/nodes.js"];

function main() {
  if (!existsSync(SRC)) {
    if (existsSync(OUT)) {
      console.log(`${TAG}: already applied (lower-exprs.ts is gone, exprs/ exists); nothing to do`);
      return;
    }
    throw new Error(`${TAG}: ${SRC} not found; run from the repo root`);
  }
  if (existsSync(OUT)) throw new Error(`${TAG}: ${OUT} exists beside lower-exprs.ts; start from a fresh checkout`);

  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { imports, importDecls, decls } = collect(psf, TAG, { requireClass: false });
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const span = makeSpan(text, psf, TAG);

  // Each declaration in exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`${TAG}: ${n} assigned twice`);
      if (!byName.has(n)) throw new Error(`${TAG}: ${n} is not a top-level declaration of lower-exprs.ts`);
      moduleOf.set(n, mod);
    }
  }
  const unassigned = decls.filter((d) => !moduleOf.has(d.name)).map((d) => d.name);
  if (unassigned.length) throw new Error(`${TAG}: not assigned to a module: ${unassigned.join(", ")}`);

  const problems = [
    ...evalSafetyProblems({ psf, checker, decls, imports, moduleOf, safeSources: EVAL_SAFE_SOURCES }),
    ...importerEvalProblems(SRC, IMPORTER_ROOTS, TAG),
  ];
  if (problems.length) throw new Error(`${TAG}: module evaluation order:\n  ${problems.join("\n  ")}`);

  const recs = new Map(decls.map((d, i) => [d.name, { ...d, span: span(d.node, i === 0), ...refsOf(d.node, d) }]));

  // A declaration another module uses is exported.
  const needsExport = new Set();
  for (const r of recs.values()) {
    for (const l of r.locals) if (moduleOf.get(l) !== moduleOf.get(r.name)) needsExport.add(l);
  }

  // The modules: declarations in their original order.
  const rendered = [];
  for (const [mod, { header }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod).map((d) => recs.get(d.name));
    const lines = [`/* ${header} */`, ...importLines(members, imports, importDecls, OUT, mod, moduleOf, byName, TAG, { base: LOWERING, out: OUT })];
    const bodies = members.map((r) => r.span.lead + (needsExport.has(r.name) && !r.exported ? "export " : "") + r.span.body);
    rendered.push([join(OUT, `${mod}.ts`), lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n", Boolean(OVERSIZE_REASONS[mod])]);
  }
  for (const [file, out, oversize] of rendered) {
    const n = lineCount(out);
    if (n > MAX_LINES && !oversize) throw new Error(`${TAG}: ${file} would be ${n} lines, over ${MAX_LINES}`);
  }

  // Importers, the size guard and the repointed comments.
  const moduleOfName = new Map();
  for (const d of decls) for (const n of d.names) moduleOfName.set(n, moduleOf.get(d.name));
  const staged = repointedImporters(SRC, OUT, moduleOfName, IMPORTER_ROOTS, TAG);
  const importers = staged.size;
  const stagedText = (file) => staged.get(file) ?? readFileSync(file, "utf8");
  const written = rendered.map(([file, out]) => [file, lineCount(out)]);
  staged.set(SIZE_CONFIG_FILE, sizePendingText(stagedText(SIZE_CONFIG_FILE), SRC, OUT, written, OVERSIZE_REASONS, TAG));
  for (const [file, from, to] of REPOINTS) staged.set(file, replacedOnce(stagedText(file), file, from, to, TAG));

  // Every check has passed: write.
  for (const [file, out, oversize] of rendered) writeOut(file, out, TAG, oversize);
  for (const [file, out] of staged) writeFileSync(file, out);
  rmSync(SRC);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${file}`);
  console.log(`${TAG}: repointed ${importers} importers and ${REPOINTS.length} comments; deleted ${SRC}`);
}

main();
