/* A class's file's top-level declarations, other than the class, to
 * modules of their own under the class's parts directory (unit D1:
 * dyn.ts's kind codes, field indices and DynDeps interfaces, before
 * DynBuilder's methods move into parts). A part cannot import a value
 * from the class's file (a cycle: the class's file imports the parts), so
 * the consts the methods read must live elsewhere first; the types go
 * with them so the class's file keeps only the class.
 *
 * A PURE MOVE. Each named declaration goes verbatim, with its leading
 * comments, into the module named for it, `export` added where it had
 * none; declarations adjacent in the original stay adjacent. The edits:
 *   1. Each module imports the original imports its declarations use
 *      (re-pathed), and the moved declarations of the other new modules
 *      it uses (a type as a type).
 *   2. The class's file loses the declarations, drops the imports only
 *      they used, and imports from the modules what its remaining code
 *      uses (after its last import, a line of its own per module).
 *   3. Every file under packages/ and tests/ that imports a moved name
 *      from the class's file imports it from its module instead, keeping
 *      `type` (on the import or the name) and `as`; the names that stay
 *      are still imported from the class's file.
 *
 * It refuses, before writing anything, if a name is not a top-level
 * declaration of the class's file, is the class, or is named twice; a
 * moved declaration references a declaration that stays (the class
 * included: a cycle); the new modules would import each other in a
 * cycle; a module would exceed 700 lines; or a file re-exports from the
 * class's file, or imports from it dynamically, by namespace or by
 * default. On a tree where every module exists and none of the names is
 * left in the class's file, it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  applyEdits,
  assertAcyclic,
  collect,
  importLine,
  importLines,
  importPruneEdits,
  isValueDecl,
  lineCount,
  loadEmitter,
  makeRefs,
  makeSpan,
  spec,
  walk,
  writeOut,
} from "./assembler-parts.mjs";

/* `host`: { src, out, className } (assembler-parts.mjs's host). `modules`:
 * module path under host.out (no extension) → { header (its header
 * comment, without the opening and closing), names (the declarations it
 * holds) }. `backup`, if given (a Map), gets the text of each existing
 * file before it is overwritten. Returns the files it created. */
export function declsToModules({ tag, host, modules: modulesSpec, backup = null }) {
  const { src: SRC_FILE, out: OUT_DIR, className: CLS } = host;
  const modules = Object.entries(modulesSpec);
  const fileOf = (m) => join(OUT_DIR, `${m}.ts`);
  const { text, checker, psf } = loadEmitter(host);
  const { imports, importDecls, decls, cls } = collect(psf, tag, { className: CLS });
  const byName = new Map();
  for (const d of decls) for (const n of d.names) byName.set(n, d);
  const moduleOf = new Map(); // collect's declaration name → module
  for (const [m, { names }] of modules) {
    for (const n of names) {
      const d = byName.get(n);
      if (!d) {
        if (modules.every(([mm]) => existsSync(fileOf(mm)))) continue; // checked below
        throw new Error(`${tag}: ${n} is not a top-level declaration of ${SRC_FILE}`);
      }
      if (d.node === cls) throw new Error(`${tag}: ${n} is the class`);
      if (d.names.length !== 1) throw new Error(`${tag}: ${n} is declared with others in one statement`);
      if (moduleOf.has(d.name)) throw new Error(`${tag}: ${n} named twice`);
      moduleOf.set(d.name, m);
    }
  }
  const present = modules.filter(([m]) => existsSync(fileOf(m)));
  if (moduleOf.size === 0 && present.length === modules.length) {
    console.log(`${tag}: every declarations module exists and ${SRC_FILE} holds none of their names; declarations step already applied`);
    return [];
  }
  if (present.length > 0 || moduleOf.size !== modules.reduce((k, [, { names }]) => k + names.length, 0)) {
    throw new Error(`${tag}: half converted (${present.length} declarations modules exist); start from a fresh checkout`);
  }

  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const span = makeSpan(text, psf, tag);
  const moved = decls.filter((d) => moduleOf.has(d.name)); // source order
  for (const d of moved) {
    Object.assign(d, { span: span(d.node, false), ...refsOf(d.node, d) });
    for (const l of d.locals) {
      if (!moduleOf.has(l)) throw new Error(`${tag}: ${d.name} references ${l}, which stays in ${SRC_FILE} (an import cycle)`);
    }
  }

  // The modules.
  const graph = new Map();
  const rendered = [];
  for (const [m, { header }] of modules) {
    const own = moved.filter((d) => moduleOf.get(d.name) === m);
    const dir = dirname(fileOf(m));
    graph.set(m, [...new Set(own.flatMap((d) => [...d.locals].filter((l) => moduleOf.get(l) !== m && isValueDecl(byName.get(l))).map((l) => moduleOf.get(l))))]);
    const lines = [`/* ${header} */`, ...importLines(own, imports, importDecls, dir, m, moduleOf, byName, tag, host)];
    let body = "";
    own.forEach((d, i) => {
      // Declarations adjacent in the original (consecutive statements, no
      // blank line between) stay adjacent.
      if (i > 0) {
        const prev = own[i - 1];
        const consecutive = psf.statements.indexOf(d.node) === psf.statements.indexOf(prev.node) + 1;
        body += consecutive && !/\n[ \t]*\n/.test(text.slice(prev.span.end, d.node.getStart(psf))) ? "\n" : "\n\n";
      }
      body += d.span.lead + (d.exported ? "" : "export ") + d.span.body;
    });
    const out = (lines.length > 1 ? lines.join("\n") : lines[0]) + "\n\n" + body + "\n";
    if (lineCount(out) > 700) throw new Error(`${tag}: ${fileOf(m)} would be ${lineCount(out)} lines, over 700`);
    rendered.push([fileOf(m), out]);
  }
  assertAcyclic(graph, tag);

  // The class's file.
  const movedNodes = new Set(moved.map((d) => d.node));
  const keptImports = new Set();
  const keptLocals = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s) || movedNodes.has(s)) continue;
    const r = refsOf(s, null);
    for (const x of r.imports) keptImports.add(x);
    for (const l of r.locals) if (moduleOf.has(l)) keptLocals.add(l);
  }
  const pruned = importPruneEdits(text, psf, keptImports);
  // An import line that goes where the first moved declaration's cut
  // starts at its newline (unit S1: the last import, used only by moved
  // code): it goes with the newline before it instead, so the two edits
  // do not overlap and the kept import before it ends as it did.
  const cuts = moved.map((d) => d.span.cut);
  const edits = pruned.map(([a, b, rep]) => {
    const c = rep === "" ? cuts.find((x) => a < x && x < b) : undefined;
    return c === undefined ? [a, b, rep] : [a - 1, c, ""];
  });
  for (const d of moved) edits.push([d.span.cut, d.span.end, ""]);
  const newImports = [];
  for (const [m] of modules) {
    const used = moved.filter((d) => moduleOf.get(d.name) === m && keptLocals.has(d.name));
    if (used.length === 0) continue;
    const allType = used.every((d) => !isValueDecl(d));
    newImports.push(importLine(allType, used.map((d) => (!allType && !isValueDecl(d) ? `type ${d.name}` : d.name)), spec(dirname(SRC_FILE), fileOf(m))));
  }
  // At the end of the last import the pruning keeps (the first moved
  // declaration's cut may start at that line's newline; an import only the
  // moved declarations used goes, line and all, unit S1).
  const goes = (s) => pruned.some(([a, b, rep]) => rep === "" && a <= s.getStart(psf) && b >= s.end);
  const lastImport = [...psf.statements].filter((s) => ts.isImportDeclaration(s) && !goes(s)).at(-1);
  if (newImports.length) edits.push([lastImport.end, lastImport.end, newImports.map((l) => `\n${l}`).join("")]);
  const out = applyEdits(text, edits, tag);

  // The importers. When no moved declaration was exported (unit CK1:
  // ts7/checker.ts's helpers), a re-export from the class's file names
  // none of them, `export *` included, and stays as it is.
  const noneExported = [...moduleOf.keys()].every((n) => !byName.get(n).exported);
  const staged = importerEdits(SRC_FILE, OUT_DIR, moduleOf, tag, { reexportsUnaffected: noneExported });

  for (const [file, t] of rendered) writeOut(file, t, tag);
  if (backup) for (const file of [SRC_FILE, ...staged.keys()]) if (!backup.has(file)) backup.set(file, readFileSync(file, "utf8"));
  writeFileSync(SRC_FILE, out);
  for (const [file, t] of staged) writeFileSync(file, t);
  for (const [file, t] of rendered) console.log(`${String(lineCount(t)).padStart(5)}  ${file}`);
  console.log(`${tag}: repointed the imports of ${staged.size} files`);
  return rendered.map(([file]) => file);
}

/* file → its new text, for every file under packages/ and tests/ that
 * imports a moved name from `srcFile` (`moduleOf`: name → module path
 * under `outDir`, without its extension). lib/class-to-module.mjs uses it
 * too. A re-export from `srcFile` refuses, unless the caller knows it
 * cannot name a moved declaration (`reexportsUnaffected`: none of them
 * was exported), when it needs no edit. */
export function importerEdits(srcFile, outDir, moduleOf, tag, { reexportsUnaffected = false } = {}) {
  const target = srcFile.replace(/\.ts$/, ".js");
  const base = target.split("/").at(-1);
  const staged = new Map();
  for (const file of [...walk("packages"), ...walk("tests")]) {
    if (file === srcFile) continue;
    const text = readFileSync(file, "utf8");
    if (!text.includes(base)) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const isTarget = (n) => n && ts.isStringLiteral(n) && n.text.startsWith(".") && join(dirname(file), n.text) === target;
    const edits = [];
    const visit = (n) => {
      if (ts.isExportDeclaration(n) && isTarget(n.moduleSpecifier)) {
        if (reexportsUnaffected) return;
        throw new Error(`${tag}: ${file} re-exports from ${base}; not handled`);
      }
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && isTarget(n.arguments[0])) {
        // `const { a, b } = await import(...)` naming no moved declaration
        // (unit CD1: a test that loads Code lazily) needs no edit; any
        // other dynamic import refuses.
        const decl = ts.isAwaitExpression(n.parent) ? n.parent.parent : null;
        const pattern = decl && ts.isVariableDeclaration(decl) && decl.initializer === n.parent ? decl.name : null;
        const names = pattern && ts.isObjectBindingPattern(pattern)
          ? pattern.elements.map((el) => (el.dotDotDotToken ? null : el.propertyName ?? el.name)).map((k) => (k && ts.isIdentifier(k) ? k.text : null))
          : [null];
        if (names.some((k) => k === null || moduleOf.has(k))) {
          throw new Error(`${tag}: ${file} imports ${base} dynamically; not handled`);
        }
        return;
      }
      if (ts.isImportDeclaration(n) && isTarget(n.moduleSpecifier)) {
        const clause = n.importClause;
        const nb = clause?.namedBindings;
        if (!clause || clause.name || !nb || !ts.isNamedImports(nb)) throw new Error(`${tag}: ${file}: an import of ${base} that is not named imports only`);
        const isMoved = (el) => moduleOf.has((el.propertyName ?? el.name).text);
        if (!nb.elements.some(isMoved)) return;
        const t = clause.isTypeOnly ? "type " : "";
        const groups = new Map([[null, []]]);
        for (const el of nb.elements) {
          const m = isMoved(el) ? moduleOf.get((el.propertyName ?? el.name).text) : null;
          if (!groups.has(m)) groups.set(m, []);
          groups.get(m).push(el.getText(sf));
        }
        const lines = [];
        for (const [m, els] of groups) {
          if (els.length === 0) continue;
          const from = m === null ? n.moduleSpecifier.text : spec(dirname(file), join(outDir, `${m}.ts`));
          const allType = !t && els.every((e) => e.startsWith("type "));
          const shown = allType ? els.map((e) => e.slice(5)) : els;
          lines.push(`import ${t || (allType ? "type " : "")}{ ${shown.join(", ")} } from "${from}";`);
        }
        edits.push([n.getStart(sf), n.end, lines.join("\n")]);
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    if (edits.length) staged.set(file, applyEdits(text, edits, tag));
  }
  return staged;
}

