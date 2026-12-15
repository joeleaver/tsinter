/* A class's inert fields, out of its file into a chain of state base
 * classes (unit F5: frontend/lowering/lowerer.ts's Lowerer, whose fields
 * and constructor alone were over 700 lines once its methods had moved
 * into parts with lib/method-move-unit.mjs).
 *
 * A field moves only if its initializer is INERT: a literal (null,
 * true/false, a number, a string), an array or object literal of inert
 * values, `new Map()`, `new Set()`, `new WeakMap()`, `new WeakSet()`
 * (with no arguments, type arguments allowed), or `new C()` / `f()` with
 * no arguments for a constructor or function the unit names in
 * `inert.constructors` / `inert.calls` (the unit's author has read them:
 * they touch no module-level state and read nothing a field of the class
 * sets). An inert initializer reads no `this` and has no effect another
 * initializer could see, so running it in a base class (before the
 * class's own fields, rather than at its place among them) changes
 * nothing a program can observe; the instance's own-key order and the
 * prototype chain's depth do change (the unit lists what reads them).
 * Two more forms are inert when the unit opts in (unit R1; F5 did not):
 * a negated number literal (`-1`) with `inert.negatedNumbers`, and the
 * global `undefined` with `inert.undefined`.
 *
 * A base may instead be CONSTRUCTOR-SET (`constructorSet: true`, unit
 * R1): it takes fields with no initializer that the constructor assigns,
 * for a class whose constructor body then leaves the class (unit R1's
 * init function sets them through a writable view). Each moves verbatim
 * except for a `!` after its name: TypeScript cannot see the assignment
 * in another function, and the unit restores that check another way.
 * With useDefineForClassFields such a field is still an own property
 * (undefined) from construction, as it was in the class.
 *
 * A PURE MOVE of the fields: each goes verbatim, with its leading
 * comments (and a comment trailing its last line), into its base, in
 * source order. The edits:
 *   1. Each base `<out>/<module>.ts` gets its header, the original
 *      imports its fields use (re-pathed, each keeping its `type` and its
 *      `as`), the import of the base before it (a value: it extends it),
 *      and `export class <Name> extends <Previous> {` (the first extends
 *      nothing) with its fields.
 *   2. The class's file loses the fields, drops the imports only they
 *      used, imports the last base after its last import, and the class
 *      gets ` extends <Last>` after its name and `super();` as its
 *      constructor's first statement (TypeScript requires it there in a
 *      derived class with parameter properties; it runs the bases' field
 *      initializers, then the class's own, as before).
 *
 * It refuses, before writing anything, if a named field is missing, not
 * a plain field (a modifier other than `readonly`, a decorator, a
 * computed or private name), or not inert; if an inert field the
 * constructor does not assign is left unnamed (the class keeps exactly
 * the fields that cannot move); if a field's code references a value the
 * class's file keeps (a cycle); if a base's value imports can reach the
 * class's file (loading the class's file would then meet a base still in
 * its temporal dead zone); if the class already has an `extends` clause
 * or no constructor; or if a new or rewritten file would exceed 700
 * lines. On a tree where it has run (every base exists and the class
 * extends the last) it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  MAX_LINES,
  applyEdits,
  collect,
  importLines,
  importPruneEdits,
  isValueDecl,
  lineCount,
  loadEmitter,
  makeRefs,
  makeSpan,
  spec,
  writeOut,
} from "./assembler-parts.mjs";

const BUILTIN_CTORS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);

/* `host`: { src, out, className }. `bases`: [{ module (path under `out`,
 * no extension), className, header (without the comment's opening and
 * closing), fields (names), constructorSet (optional) }], root first.
 * `inert`: { constructors, calls } (identifiers), and optionally
 * negatedNumbers and undefined (booleans). `hostOverCeiling`: the class's
 * file may stay over MAX_LINES (a later step of the unit brings it under,
 * and checks it). Returns the files it created. */
export function moveToStateBases({ tag, host, bases, inert, hostOverCeiling = false }) {
  const { src: SRC_FILE, out: OUT, className: CLS } = host;
  const files = bases.map((b) => join(OUT, `${b.module}.ts`));
  const last = bases.at(-1).className;
  const text = readFileSync(SRC_FILE, "utf8");
  const present = files.filter((f) => existsSync(f));
  const extendsLast = new RegExp(`\\bclass ${CLS} extends ${last} \\{`).test(text);
  if (present.length === files.length && extendsLast) {
    console.log(`${tag}: state bases already applied; nothing to do`);
    return [];
  }
  if (present.length > 0 || extendsLast) throw new Error(`${tag}: state bases half applied (${present.length} base files); start from a fresh checkout`);

  const { checker, psf } = loadEmitter(host);
  const { imports, importDecls, decls, cls } = collect(psf, tag, { className: CLS });
  if (cls.heritageClauses?.length) throw new Error(`${tag}: ${CLS} already has a heritage clause`);
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  if (!ctor?.body) throw new Error(`${tag}: ${CLS} has no constructor body`);
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const span = makeSpan(text, psf, tag);
  const refsOf = makeRefs(checker, psf, imports, declOfNode);

  // The fields the constructor assigns (`this.x = ...`) stay: a `readonly`
  // one may only be assigned by its declaring class's constructor.
  const ctorAssigned = new Set();
  const visitCtor = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
      ctorAssigned.add(n.left.name.text);
    }
    ts.forEachChild(n, visitCtor);
  };
  visitCtor(ctor.body);

  const isInert = (e) => {
    if (ts.isParenthesizedExpression(e)) return isInert(e.expression);
    if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
    if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
    if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => !ts.isSpreadElement(x) && isInert(x));
    if (ts.isObjectLiteralExpression(e)) return e.properties.every((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && isInert(p.initializer));
    if (ts.isNewExpression(e)) {
      if (!ts.isIdentifier(e.expression) || (e.arguments?.length ?? 0) > 0) return false;
      return BUILTIN_CTORS.has(e.expression.text) || inert.constructors.includes(e.expression.text);
    }
    if (ts.isCallExpression(e)) return ts.isIdentifier(e.expression) && e.arguments.length === 0 && !e.typeArguments && inert.calls.includes(e.expression.text);
    if (inert.negatedNumbers && ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) return ts.isNumericLiteral(e.operand);
    // The global `undefined`: a declaration of that name in the file would resolve here instead.
    if (inert.undefined && ts.isIdentifier(e) && e.text === "undefined") return (checker.getSymbolAtLocation(e)?.declarations ?? []).every((d) => d.getSourceFile() !== psf);
    return false;
  };
  const fieldName = (m) => (ts.isPropertyDeclaration(m) && ts.isIdentifier(m.name) ? m.name.text : null);
  const movable = (m) => {
    if (!ts.isPropertyDeclaration(m) || !ts.isIdentifier(m.name)) return "it is not a field with a plain name";
    for (const mod of m.modifiers ?? []) if (mod.kind !== ts.SyntaxKind.ReadonlyKeyword) return `it has the modifier ${mod.getText(psf)}`;
    if (m.questionToken || m.exclamationToken) return "it is optional or definitely assigned";
    if (!m.initializer) return "it has no initializer";
    if (!isInert(m.initializer)) return "its initializer is not inert";
    if (ctorAssigned.has(m.name.text)) return "the constructor assigns it";
    return null;
  };
  // A constructor-set base's field: plain, no initializer, assigned by the constructor.
  const movableSet = (m) => {
    if (!ts.isPropertyDeclaration(m) || !ts.isIdentifier(m.name)) return "it is not a field with a plain name";
    for (const mod of m.modifiers ?? []) if (mod.kind !== ts.SyntaxKind.ReadonlyKeyword) return `it has the modifier ${mod.getText(psf)}`;
    if (m.questionToken || m.exclamationToken) return "it is optional or definitely assigned";
    if (m.initializer) return "it has an initializer";
    if (!ctorAssigned.has(m.name.text)) return "the constructor does not assign it";
    return null;
  };

  // Each field named once, movable; every movable field named.
  const baseOf = new Map(); // field name → base index
  bases.forEach((b, i) => {
    for (const n of b.fields) {
      if (baseOf.has(n)) throw new Error(`${tag}: field ${n} named twice`);
      baseOf.set(n, i);
    }
  });
  const recs = bases.map(() => []);
  const moved = new Set();
  for (const m of cls.members) {
    const n = fieldName(m);
    const why = n === null ? "unnamed" : movable(m);
    if (n === null || !baseOf.has(n)) {
      if (why === null) throw new Error(`${tag}: ${CLS}.${n} is inert but named in no base; the class keeps only the fields that cannot move`);
      continue;
    }
    const set = bases[baseOf.get(n)].constructorSet === true;
    const whyNot = set ? movableSet(m) : why;
    if (whyNot !== null) throw new Error(`${tag}: ${CLS}.${n} cannot move into ${set ? "a constructor-set" : "a state"} base: ${whyNot}`);
    const s = span(m, false);
    if (set) {
      const at = m.name.end - m.getStart(psf);
      s.body = `${s.body.slice(0, at)}!${s.body.slice(at)}`;
    }
    const rec = { node: m, span: s, ...refsOf(m, null) };
    for (const l of rec.locals) {
      if (isValueDecl(byName.get(l))) throw new Error(`${tag}: ${CLS}.${n} references ${l}, which stays in ${SRC_FILE} (an import cycle)`);
      if (!byName.get(l).exported) throw new Error(`${tag}: ${CLS}.${n} references the type ${l}, which ${SRC_FILE} does not export`);
    }
    recs[baseOf.get(n)].push(rec);
    moved.add(m);
  }
  for (const n of baseOf.keys()) if (![...moved].some((m) => fieldName(m) === n)) throw new Error(`${tag}: ${CLS} has no field ${n}`);

  // The bases' files.
  const rendered = [];
  bases.forEach((b, i) => {
    const file = files[i];
    const dir = dirname(file);
    const lines = [`/* ${b.header} */`];
    lines.push(...importLines(recs[i], imports, importDecls, dir, `base:${b.module}`, new Map(), byName, tag, host));
    // A local of the class's file a field names is an exported type (refused otherwise above).
    const hostTypes = [...new Set(recs[i].flatMap((r) => [...r.locals]))];
    if (hostTypes.length) lines.push(`import type { ${hostTypes.join(", ")} } from "${spec(dir, SRC_FILE)}";`);
    if (i > 0) lines.push(`import { ${bases[i - 1].className} } from "${spec(dir, files[i - 1])}";`);
    const body = recs[i].map((r) => r.span.lead + r.span.body).join("\n");
    const ext = i > 0 ? ` extends ${bases[i - 1].className}` : "";
    rendered.push([file, `${lines.join("\n")}\n\nexport class ${b.className}${ext} {\n${body}\n}\n`]);
  });

  // The class's file: the fields cut, the imports pruned, the last base
  // imported and extended, super() first in the constructor.
  const keptImports = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    for (const x of refsOf(s, null, moved).imports) keptImports.add(x);
  }
  const edits = [...moved].map((m) => {
    const s = span(m, false);
    return [s.cut, s.end, ""];
  });
  edits.push(...importPruneEdits(text, psf, keptImports));
  const lastImport = psf.statements.filter(ts.isImportDeclaration).at(-1);
  const at = text.indexOf("\n", lastImport.end) + 1;
  edits.push([at, at, `import { ${last} } from "${spec(dirname(SRC_FILE), files.at(-1))}";\n`]);
  edits.push([cls.name.end, cls.name.end, ` extends ${last}`]);
  const open = ctor.body.getStart(psf) + 1;
  const indent = /\n([ \t]*)\S/.exec(text.slice(open))?.[1] ?? "    ";
  edits.push([open, open, `\n${indent}super();`]);
  const out = applyEdits(text, edits, tag);
  if (lineCount(out) > MAX_LINES && !hostOverCeiling) throw new Error(`${tag}: ${SRC_FILE} would be ${lineCount(out)} lines, over ${MAX_LINES}`);

  // Load order: no base's imports may reach the class's file.
  for (const [file, baseText] of rendered) {
    const hit = reaches(file, baseText, SRC_FILE, new Set(files));
    if (hit) throw new Error(`${tag}: ${file}'s imports reach ${SRC_FILE} (${hit.join(" → ")}): loading it would meet a base in its temporal dead zone`);
  }

  for (const [file, t] of rendered) writeOut(file, t, tag);
  writeFileSync(SRC_FILE, out);
  for (const [file, t] of rendered) console.log(`${String(lineCount(t)).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(out)).padStart(5)}  ${SRC_FILE}`);
  return files;
}

/* The import path from `file` (whose text is `text`) to `target` over
 * imports that run at load (`import type` and type-only specifiers are
 * skipped; an import whose names are only used as types also counts,
 * which can only refuse more), or null. `pending` maps files not yet
 * written to nothing: their imports are read from the rendered text. */
export function reaches(file, text, target, pending) {
  const seen = new Set();
  const stack = [[file, text, [file]]];
  while (stack.length) {
    const [f, t, path] = stack.pop();
    const sf = ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const s of sf.statements) {
      if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier) continue;
      if (ts.isImportDeclaration(s)) {
        const c = s.importClause;
        if (c?.isTypeOnly) continue;
        const nb = c?.namedBindings;
        if (c && !c.name && nb && ts.isNamedImports(nb) && nb.elements.length > 0 && nb.elements.every((e) => e.isTypeOnly)) continue;
      } else if (s.isTypeOnly) continue;
      const spec = s.moduleSpecifier.text;
      if (!spec.startsWith(".")) continue;
      let next = join(dirname(f), spec).replace(/\.js$/, ".ts");
      if (!existsSync(next) && !pending.has(next)) next = join(dirname(f), spec, "index.ts");
      if (next === target) return [...path, next];
      if (seen.has(next) || pending.has(next) || !existsSync(next)) continue;
      seen.add(next);
      stack.push([next, readFileSync(next, "utf8"), [...path, next]]);
    }
  }
  return null;
}
