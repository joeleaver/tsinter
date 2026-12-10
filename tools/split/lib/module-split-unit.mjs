/* The whole run of a module-split unit (a file of top-level declarations
 * becomes a directory of modules and is deleted, with no facade), shared by
 * tools/split/l1-lower-exprs.mjs and tools/split/l2-lower-calls.mjs. A unit
 * supplies only its paths and tables; the steps are:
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
 *   - a relative specifier in an import TYPE (`import("./fn-ctx.js").FnCtx`)
 *     inside a declaration is re-pathed one level down, like the import
 *     lines (only the string literal changes); a relative dynamic
 *     `import()` call is refused;
 *   - every importer of the source gets each name from its module
 *     (lib/module-split.mjs's repointedImporters), and the source is
 *     deleted; a name the source only re-exported from an import
 *     (`import { a } from "../x.js"; export { a };`) is dropped with it,
 *     and its importers get it from the module it is imported from;
 *   - eslint.config.mjs's SIZE_PENDING drops the source and lists, in its
 *     place, the modules the unit names in `oversizeReasons`; every other
 *     module is within MAX_LINES (a module over that is refused);
 *   - comment edits (`repoints`: [file, exact text, replacement], each
 *     text found exactly once) name the module now holding the code.
 *
 * Module evaluation order: the modules may import each other in cycles,
 * so the run refuses a top-level statement whose evaluation reads a
 * sibling module's binding or an import outside `safeSources`, a
 * module-level `let` used outside its module, and an importer that reads
 * a moved name while it evaluates (lib/module-split.mjs).
 *
 * References are resolved with a one-file type checker, so a local that
 * shadows a top-level name never produces a spurious import.
 *
 * It refuses if a declaration is assigned twice, not assigned, or not
 * found. Every file's new text is computed, and every check made, before
 * anything is written. On a tree where the split is already applied (the
 * source gone, the directory present) it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { collect, importLines, lineCount, makeRefs, makeSpan, MAX_LINES, oneFileHost, repath, writeOut } from "./assembler-parts.mjs";
import { replacedOnce } from "./method-move-unit.mjs";
import { evalSafetyProblems, importerEvalProblems, repointedImporters, sizePendingText } from "./module-split.mjs";

/* `tag`: the unit's name in messages; `base`: the directory the source's
 * import specifiers are relative to; `src`: the file to split; `out`: the
 * new directory; `modules`: module (path under `out`, no extension) →
 * { header, decls } (a variable statement is named by its declarators
 * joined with commas; a module writes its declarations in their original
 * order); `oversizeReasons`: module → why it stays over the ceiling;
 * `repoints`: comment edits; `safeSources`: import specifiers (as the
 * source writes them) a top-level statement may read while its module
 * evaluates; `importerRoots`: where to look for importers;
 * `sizeConfigFile`: the file holding SIZE_PENDING; `voidReads`: names
 * whose top-level `void <name>;` line (a statement that only keeps an
 * otherwise unused import referenced) is dropped before the split, since
 * each module imports only what its declarations use (each must be an
 * import of the source, its line found exactly once); `importComments`:
 * import specifiers (as the source writes them) whose import declaration's
 * leading comments (an eslint-disable line and its reason, say) are
 * carried verbatim onto the import line of every module that imports from
 * it (each must be one import declaration of the source with a leading
 * comment, and at least one module must import from it). */
/* `body` (the text of `node` from its start, as makeSpan cuts it) with
 * every relative import-type specifier re-pathed from `base` to `out`. */
function repathedImportTypes(node, body, psf, base, out, tag) {
  const start = node.getStart(psf);
  const edits = [];
  const visit = (n) => {
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const lit = n.arguments[0];
      if (!lit || !ts.isStringLiteral(lit) || lit.text.startsWith(".")) {
        throw new Error(`${tag}: a dynamic import() in a moved declaration; not handled`);
      }
    }
    if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
      const lit = n.argument.literal;
      if (lit.text.startsWith(".")) {
        const q = lit.getText(psf)[0];
        edits.push([lit.getStart(psf) - start, lit.end - start, `${q}${repath(out, lit.text, base)}${q}`]);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  let next = body;
  for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) next = next.slice(0, a) + rep + next.slice(b);
  return next;
}

/* The leading comments of the one import declaration of `source` in
 * `psf`, verbatim from the first comment to the end of the last. */
function leadingImportComment(psf, text, source, tag) {
  const found = psf.statements.filter((s) => ts.isImportDeclaration(s) &&
    ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === source);
  if (found.length !== 1) throw new Error(`${tag}: importComments: ${found.length} import declarations of ${source}, expected 1`);
  const ranges = ts.getLeadingCommentRanges(text, found[0].getFullStart()) ?? [];
  if (ranges.length === 0) throw new Error(`${tag}: importComments: the import of ${source} has no leading comment`);
  return text.slice(ranges[0].pos, ranges[ranges.length - 1].end);
}

export function runModuleSplit({ tag, base, src, out, modules, oversizeReasons, repoints, safeSources,
  importerRoots = ["packages", "tests"], sizeConfigFile = "eslint.config.mjs", voidReads = [], importComments = [] }) {
  const srcName = basename(src);
  if (!existsSync(src)) {
    if (existsSync(out)) {
      console.log(`${tag}: already applied (${srcName} is gone, ${basename(out)}/ exists); nothing to do`);
      return;
    }
    throw new Error(`${tag}: ${src} not found; run from the repo root`);
  }
  if (existsSync(out)) throw new Error(`${tag}: ${out} exists beside ${srcName}; start from a fresh checkout`);

  let text = readFileSync(src, "utf8");
  for (const name of voidReads) {
    const line = `\nvoid ${name};\n`;
    if (text.split(line).length !== 2) throw new Error(`${tag}: \`void ${name};\` is not one top-level line of ${srcName}`);
    text = text.replace(line, "\n");
  }
  const sf = ts.createSourceFile(src, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [src],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(src);
  const { imports, importDecls, decls, reexports } = collect(psf, tag, { requireClass: false, localReexports: true });
  for (const name of voidReads) if (!imports.has(name)) throw new Error(`${tag}: void ${name}: not an import of ${srcName}`);
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const span = makeSpan(text, psf, tag);
  const importComment = new Map(importComments.map((source) => [source, leadingImportComment(psf, text, source, tag)]));

  // Each declaration in exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(modules)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`${tag}: ${n} assigned twice`);
      if (!byName.has(n)) throw new Error(`${tag}: ${n} is not a top-level declaration of ${srcName}`);
      moduleOf.set(n, mod);
    }
  }
  const unassigned = decls.filter((d) => !moduleOf.has(d.name)).map((d) => d.name);
  if (unassigned.length) throw new Error(`${tag}: not assigned to a module: ${unassigned.join(", ")}`);

  const problems = [
    ...evalSafetyProblems({ psf, checker, decls, imports, moduleOf, safeSources }),
    ...importerEvalProblems(src, importerRoots, tag),
  ];
  if (problems.length) throw new Error(`${tag}: module evaluation order:\n  ${problems.join("\n  ")}`);

  const recs = new Map(decls.map((d, i) => [d.name, { ...d, span: span(d.node, i === 0), ...refsOf(d.node, d) }]));

  // A declaration another module uses is exported.
  const needsExport = new Set();
  for (const r of recs.values()) {
    for (const l of r.locals) if (moduleOf.get(l) !== moduleOf.get(r.name)) needsExport.add(l);
  }

  // The modules: declarations in their original order.
  const rendered = [];
  const carried = new Set();
  for (const [mod, { header }] of Object.entries(modules)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod).map((d) => recs.get(d.name));
    const lines = [`/* ${header} */`, ...importLines(members, imports, importDecls, out, mod, moduleOf, byName, tag, { base, out })];
    for (const [source, comment] of importComment) {
      const from = ` from "${repath(out, source, base)}";`;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].endsWith(from)) {
          lines[i] = `${comment}\n${lines[i]}`;
          carried.add(source);
        }
      }
    }
    const bodies = members.map((r) => r.span.lead + (needsExport.has(r.name) && !r.exported ? "export " : "") +
      repathedImportTypes(r.node, r.span.body, psf, base, out, tag));
    rendered.push([join(out, `${mod}.ts`), lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n", Boolean(oversizeReasons[mod])]);
  }
  for (const source of importComment.keys()) {
    if (!carried.has(source)) throw new Error(`${tag}: importComments: no module imports from ${source}`);
  }
  for (const [file, body, oversize] of rendered) {
    const n = lineCount(body);
    if (n > MAX_LINES && !oversize) throw new Error(`${tag}: ${file} would be ${n} lines, over ${MAX_LINES}`);
  }

  // Importers, the size guard and the repointed comments.
  const moduleOfName = new Map();
  for (const d of decls) for (const n of d.names) moduleOfName.set(n, moduleOf.get(d.name));
  // A re-exported import: its importers get it from its own module (a
  // path relative to `out`, without extension, as repointedImporters joins it).
  for (const [name, { source }] of reexports) {
    if (!source.startsWith(".") || !source.endsWith(".js")) throw new Error(`${tag}: re-export of ${name} from ${source}; not handled`);
    if (moduleOfName.has(name)) throw new Error(`${tag}: ${name} is both declared and re-exported`);
    moduleOfName.set(name, relative(out, join(base, source.slice(0, -".js".length))));
  }
  const staged = repointedImporters(src, out, moduleOfName, importerRoots, tag);
  const importers = staged.size;
  const stagedText = (file) => staged.get(file) ?? readFileSync(file, "utf8");
  const written = rendered.map(([file, body]) => [file, lineCount(body)]);
  staged.set(sizeConfigFile, sizePendingText(stagedText(sizeConfigFile), src, out, written, oversizeReasons, tag));
  for (const [file, from, to] of repoints) staged.set(file, replacedOnce(stagedText(file), file, from, to, tag));

  // Every check has passed: write.
  for (const [file, body, oversize] of rendered) writeOut(file, body, tag, oversize);
  for (const [file, body] of staged) writeFileSync(file, body);
  rmSync(src);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${file}`);
  console.log(`${tag}: repointed ${importers} importers and ${repoints.length} comments; deleted ${src}`);
}
