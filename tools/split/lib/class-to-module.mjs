/* A whole class, out of its file into a module of its own (unit SM1:
 * statemachine.ts's FunctionLowering to smb/function-lowering.ts, which
 * lib/method-move-unit.mjs then splits into parts). decls-to-modules.mjs
 * moves a class's neighbours, never the class; this moves the class.
 *
 * A PURE MOVE. The class goes verbatim, with its leading comments, into
 * the new module, `export` added if it had none. The edits:
 *   1. The module gets its header, the original imports the class uses
 *      (re-pathed, each keeping its `type` and its `as`), and, as a type
 *      from the class's old file, each exported type that file keeps and
 *      the class uses.
 *   2. The old file loses the class, drops the imports only it used, and,
 *      if its remaining code names the class, imports it from the module
 *      (after its last import, a line of its own).
 *   3. Every file under packages/ and tests/ that imports the class from
 *      the old file imports it from the module instead
 *      (decls-to-modules.mjs's importerEdits).
 *
 * The module is not held to 700 lines: the step that follows (the class's
 * methods into parts) must bring it under, and its own check refuses
 * otherwise. It refuses, before writing anything, if the class is missing,
 * or references a value its old file keeps (the module would import its
 * importer: a cycle) or a type that file keeps without exporting it. On a
 * tree where the module exists and the old file has no such class, it does
 * nothing; with the module present and the class still there, it refuses
 * (half converted). */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  applyEdits,
  collect,
  importLine,
  importLines,
  importPruneEdits,
  isValueDecl,
  loadEmitter,
  makeRefs,
  makeSpan,
  spec,
  writeOut,
} from "./assembler-parts.mjs";
import { importerEdits } from "./decls-to-modules.mjs";

/* `host`: { src, className } (the class's file and name). `dest`: the new
 * module's path (.ts). `header`: its header comment, without the opening
 * and closing. `backup`, if given (a Map), gets the text of each existing
 * file before it is overwritten. Returns the files it created. */
export function classToModule({ tag, host, dest, header, backup = null }) {
  const { src: SRC_FILE, className: CLS } = host;
  const { text, checker, psf } = loadEmitter(host);
  const { imports, importDecls, decls, cls } = collect(psf, tag, { className: CLS, requireClass: false });
  if (!cls) {
    if (existsSync(dest)) {
      console.log(`${tag}: ${dest} exists and ${SRC_FILE} has no class ${CLS}; class step already applied`);
      return [];
    }
    throw new Error(`${tag}: no class ${CLS} in ${SRC_FILE}`);
  }
  if (existsSync(dest)) throw new Error(`${tag}: ${dest} exists but ${SRC_FILE} still holds ${CLS}; start from a fresh checkout`);

  const byName = new Map();
  for (const d of decls) for (const n of d.names) byName.set(n, d);
  const self = decls.find((d) => d.node === cls);
  const refsOf = makeRefs(checker, psf, imports, new Map(decls.map((d) => [d.node, d])));
  const span = makeSpan(text, psf, tag)(cls, false);
  const refs = refsOf(cls, self);

  // The declarations the old file keeps that the class uses: exported
  // types only.
  const keptTypes = [];
  for (const l of [...refs.locals].sort((a, b) => byName.get(a).node.pos - byName.get(b).node.pos)) {
    const d = byName.get(l);
    if (isValueDecl(d)) throw new Error(`${tag}: ${CLS} references ${l}, which stays in ${SRC_FILE} (an import cycle)`);
    if (!d.exported) throw new Error(`${tag}: ${CLS} references the type ${l}, which ${SRC_FILE} does not export`);
    keptTypes.push(...d.names);
  }

  // The module.
  const dir = dirname(dest);
  const lines = [
    `/* ${header} */`,
    ...importLines([{ imports: refs.imports, locals: new Set() }], imports, importDecls, dir, null, new Map(), byName, tag, host),
  ];
  if (keptTypes.length) lines.push(importLine(true, keptTypes, spec(dir, SRC_FILE)));
  const moduleText = lines.join("\n") + "\n\n" + span.lead + (self.exported ? "" : "export ") + span.body + "\n";

  // The old file.
  const keptImports = new Set();
  let named = false;
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s) || s === cls) continue;
    const r = refsOf(s, null);
    for (const x of r.imports) keptImports.add(x);
    if (r.locals.has(self.name)) named = true;
  }
  const pruned = importPruneEdits(text, psf, keptImports);
  // As in decls-to-modules.mjs: an import that goes where the class's cut
  // starts at its newline goes with the newline before it instead.
  const edits = pruned.map(([a, b, rep]) => (rep === "" && a < span.cut && span.cut < b ? [a - 1, span.cut, ""] : [a, b, rep]));
  edits.push([span.cut, span.end, ""]);
  if (named) {
    const goes = (s) => pruned.some(([a, b, rep]) => rep === "" && a <= s.getStart(psf) && b >= s.end);
    const lastImport = [...psf.statements].filter((s) => ts.isImportDeclaration(s) && !goes(s)).at(-1);
    edits.push([lastImport.end, lastImport.end, `\n${importLine(false, [CLS], spec(dirname(SRC_FILE), dest))}`]);
  }
  const out = applyEdits(text, edits, tag);

  // The importers.
  const staged = importerEdits(SRC_FILE, dir, new Map([[CLS, basename(dest, ".ts")]]), tag);

  if (backup) for (const file of [SRC_FILE, ...staged.keys()]) if (!backup.has(file)) backup.set(file, readFileSync(file, "utf8"));
  writeOut(dest, moduleText, tag, true);
  writeFileSync(SRC_FILE, out);
  for (const [file, t] of staged) writeFileSync(file, t);
  console.log(`${tag}: ${CLS} → ${dest}; repointed the imports of ${staged.size} files`);
  return [dest];
}
