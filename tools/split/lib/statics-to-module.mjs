/* Static members of the Assembler class to exported module-level consts
 * (unit E11). A part cannot read `Assembler.X` at run time: it would import
 * emitter.ts, a cycle. So a method that reads a static could not move until
 * the static became a const in a module of its own under assembler/, which
 * emitter.ts and the parts both import.
 *
 * The one edit that is not a pure move. Each `static readonly X: T = init;`
 * becomes `export const X: T = init;` in the module named for it: its
 * leading comments, type annotation and initializer go verbatim, dedented
 * from the class body to the top level. Every `Assembler.X` (and `typeof
 * Assembler.X`) in emitter.ts, the initializers included, becomes the bare
 * `X`, imported from the module. A static's leading comment named in
 * `keepLead` stays in emitter.ts where the static was (a section header
 * over the members after it); the const then has no leading comment.
 *
 * Why the behavior is unchanged: a static readonly initializer runs once,
 * when the class is defined, and reads nothing but its imports and the
 * statics above it; a module const runs once, when its module is first
 * imported (before emitter.ts's body), and reads the same values. The new
 * modules import nothing from emitter.ts, so there is no cycle and no
 * order to get wrong.
 *
 * It refuses, before writing anything, if:
 *   - a static is not named in `modules`, or a name is not a static, or
 *     is named twice;
 *   - a static is not `static readonly` with an initializer (a mutable
 *     static could be assigned through the class), or has another
 *     modifier, a decorator or a computed name;
 *   - an initializer spans a template literal over lines (dedenting would
 *     change its value), or reads a declaration of emitter.ts other than
 *     another static;
 *   - emitter.ts uses the class as a value other than `Assembler.X` for a
 *     static X, the installPart calls and `new Assembler(…)` (anything that
 *     could reflect on its statics, like `Object.keys(Assembler)`), or
 *     uses `this.constructor`;
 *   - an identifier spelled like a moved static, other than its declaration
 *     and the `.X` of a rewritten `Assembler.X`, appears in emitter.ts (the
 *     bare name might then not mean the import);
 *   - any other file under packages/ or tests/ names a moved static (a
 *     reference elsewhere, or a test that pins it);
 *   - the new modules would import each other in a cycle.
 * On a tree where the class has no statics and every module exists, it
 * does nothing.
 *
 * ANOTHER CLASS (unit D1, DynBuilder, whose members are still `private`
 * when its statics move): a `private static readonly` static moves the
 * same way (the module const has no accessibility to keep). A static
 * METHOD (`static m(…): T { … }`, optionally `private`, not a generator,
 * no `this` or `super` in it) becomes `export function m(…): T { … }`,
 * dedented the same way, its references rewritten like a field's. A
 * `keepLead` entry may be `{ name, upTo }`: only the part of the static's
 * leading comments before the comment that starts with `upTo` stays (a
 * section header over a static that has its own doc comment); the rest
 * leads the const. With `external: true`, another file's `<Class>.X` for a
 * moved static X, where that file imports the class from the class's
 * file, becomes the bare `X`, imported from X's module after that import
 * (and the class's name leaves that import, or the import goes when it
 * named only the class, if nothing else in the file names it); any other
 * spelling of `<Class>.X` outside the class's file (a string, a test
 * pinning the text) is refused, and so is a file that already binds the
 * name X. Without it, any mention of a moved static's name in another file
 * is refused, as before. `backup`, if given (a Map), gets the text of each
 * existing file before it is overwritten. */
import ts from "typescript";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ASSEMBLER,
  applyEdits,
  assertAcyclic,
  collect,
  importLines,
  importPruneEdits,
  lineCount,
  loadEmitter,
  makeRefs,
  makeSpan,
  memberName,
  spec,
  walk,
  writeOut,
} from "./assembler-parts.mjs";
import { runMethodMoveUnit } from "./method-move-unit.mjs";

/* Runs staticsToModules, then runMethodMoveUnit with the rest of the
 * arguments. If the move refuses, emitter.ts gets back its text from before
 * the statics step and the modules that step wrote are removed, so the tree
 * is untouched; the error is rethrown. */
export function runStaticsMoveUnit({ tag, statics, ...move }) {
  const host = move.host ?? ASSEMBLER;
  const before = readFileSync(host.src, "utf8");
  let written = [];
  try {
    written = staticsToModules({ tag, host, ...statics });
    runMethodMoveUnit({ tag, ...move });
  } catch (err) {
    if (readFileSync(host.src, "utf8") !== before) {
      writeFileSync(host.src, before);
      for (const f of written) rmSync(f);
      console.error(`${tag}: refused; emitter.ts restored and the statics modules removed`);
    }
    throw err;
  }
}

/* `modules`: module path under host.out (no extension) → { header (its
 * header comment, without its opening), names (the statics it holds) }.
 * `keepLead`: statics whose leading comment stays in emitter.ts. Returns
 * the module files it wrote ([] when already applied). */
export function staticsToModules({ tag, host = ASSEMBLER, modules: modulesSpec, keepLead: keepLeadSpec = [], external = false, backup = null }) {
  const keepLead = keepLeadSpec.map((k) => (typeof k === "string" ? k : k.name));
  const keepUpTo = new Map(keepLeadSpec.filter((k) => typeof k !== "string").map((k) => [k.name, k.upTo]));
  const { src: SRC_FILE, out: OUT_DIR, className: CLS } = host;
  const modules = Object.entries(modulesSpec);
  const fileOf = (m) => join(OUT_DIR, `${m}.ts`);
  const { text, checker, psf } = loadEmitter(host);
  const { imports, importDecls, decls, cls } = collect(psf, tag, { className: CLS });
  const statics = cls.members.filter((m) => (ts.getModifiers(m) ?? []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword));
  const present = modules.filter(([m]) => existsSync(fileOf(m)));
  if (statics.length === 0 && present.length === modules.length) {
    console.log(`${tag}: ${CLS} has no statics and every statics module exists; statics step already applied`);
    return [];
  }
  if (present.length > 0) throw new Error(`${tag}: half converted (${present.length} statics modules exist, ${statics.length} statics left)`);

  // Which module each static goes to; every static is named exactly once.
  const moduleOf = new Map(); // static name → module
  for (const [m, { names }] of modules) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`${tag}: static ${n} named twice`);
      moduleOf.set(n, m);
    }
  }
  const nodeOf = new Map(); // static name → its PropertyDeclaration
  for (const s of statics) {
    const n = memberName(s);
    const isMethod = n !== null && ts.isMethodDeclaration(s) && ts.isIdentifier(s.name);
    if (n === null || !(ts.isPropertyDeclaration(s) || isMethod) || !ts.isIdentifier(s.name)) throw new Error(`${tag}: a static of ${CLS} is not a plainly named property or method`);
    if (!moduleOf.has(n)) throw new Error(`${tag}: ${CLS}.${n} is static but no module names it`);
    let mods = (ts.getModifiers(s) ?? []).map((x) => x.kind);
    // A private static's accessibility has no meaning on a module const.
    if (mods[0] === ts.SyntaxKind.PrivateKeyword) mods = mods.slice(1);
    const want = isMethod ? [ts.SyntaxKind.StaticKeyword] : [ts.SyntaxKind.StaticKeyword, ts.SyntaxKind.ReadonlyKeyword];
    if (mods.length !== want.length || mods.some((k, i) => k !== want[i]) || ts.getDecorators(s)?.length) {
      throw new Error(`${tag}: ${CLS}.${n} is not exactly \`${isMethod ? "static" : "static readonly"}\``);
    }
    if (isMethod) {
      if (!s.body || s.asteriskToken) throw new Error(`${tag}: ${CLS}.${n} is a generator or has no body`);
      const usesThis = (x) => x.kind === ts.SyntaxKind.ThisKeyword || x.kind === ts.SyntaxKind.SuperKeyword || ts.forEachChild(x, usesThis);
      if (usesThis(s)) throw new Error(`${tag}: ${CLS}.${n} uses this or super`);
    } else {
      if (!s.initializer) throw new Error(`${tag}: ${CLS}.${n} has no initializer`);
      if (!s.getText(psf).endsWith(";")) throw new Error(`${tag}: ${CLS}.${n} does not end with a semicolon`);
    }
    const multiTemplate = (x) =>
      ((ts.isNoSubstitutionTemplateLiteral(x) || ts.isTemplateExpression(x)) && x.getText(psf).includes("\n")) || ts.forEachChild(x, multiTemplate);
    if (multiTemplate(s)) throw new Error(`${tag}: ${CLS}.${n} has a template literal over lines; dedenting would change it`);
    nodeOf.set(n, s);
  }
  for (const n of moduleOf.keys()) if (!nodeOf.has(n)) throw new Error(`${tag}: ${n} is not a static of ${CLS}`);
  for (const n of keepLead) if (!nodeOf.has(n)) throw new Error(`${tag}: keepLead names ${n}, which is not a moved static`);

  // Every use of the class as a value, and every identifier spelled like a
  // moved static.
  const clsSym = checker.getSymbolAtLocation(cls.name);
  const refEdits = []; // [start, end, name]: `Assembler.X` → `X`
  const refSite = new Map(); // a rewritten reference's start → the static it reads
  const visit = (n) => {
    if (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.ThisKeyword && n.name.text === "constructor") {
      throw new Error(`${tag}: ${SRC_FILE} reads this.constructor (line ${line(n)}); statics could be reached through it`);
    }
    if (ts.isIdentifier(n) && n !== cls.name && checker.getSymbolAtLocation(n) === clsSym) {
      const p = n.parent;
      const viaStatic = (ts.isPropertyAccessExpression(p) && p.expression === n && nodeOf.has(p.name.text))
        || (ts.isQualifiedName(p) && p.left === n && nodeOf.has(p.right.text));
      if (viaStatic) {
        const name = ts.isPropertyAccessExpression(p) ? p.name.text : p.right.text;
        refEdits.push([p.getStart(psf), p.end, name]);
        refSite.set(p.getStart(psf), name);
      } else if (!isTypePosition(n) && !isInstallOrNew(n)) {
        throw new Error(`${tag}: ${SRC_FILE} uses ${CLS} as a value at line ${line(n)} (${p.getText(psf).slice(0, 60)}); it could reach the statics`);
      }
    }
    if (ts.isIdentifier(n) && nodeOf.has(n.text) && n !== nodeOf.get(n.text).name) {
      const p = n.parent;
      const rewritten = (ts.isPropertyAccessExpression(p) && p.name === n && refSite.has(p.getStart(psf)))
        || (ts.isQualifiedName(p) && p.right === n && refSite.has(p.getStart(psf)));
      if (!rewritten) throw new Error(`${tag}: ${SRC_FILE} line ${line(n)} spells ${n.text} other than as ${CLS}.${n.text}`);
    }
    ts.forEachChild(n, visit);
  };
  const line = (n) => psf.getLineAndCharacterOfPosition(n.getStart(psf)).line + 1;
  visit(psf);

  // No other file names a moved static (a reference, or a test pinning
  // it), or, with `external`, only as `<Class>.X` in code, rewritten.
  const externalStaged = external ? externalEdits(SRC_FILE, CLS, nodeOf, moduleOf, fileOf, tag) : new Map(); // file → its new text
  if (!external) {
    const word = new RegExp(`\\b(${[...nodeOf.keys()].join("|")})\\b`);
    for (const file of [...walk("packages"), ...walk("tests")]) {
      if (file === SRC_FILE) continue;
      const m = word.exec(readFileSync(file, "utf8"));
      if (m) throw new Error(`${tag}: ${file} names ${m[1]}; repoint it first`);
    }
  }

  // The modules' text.
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const span = makeSpan(text, psf, tag);
  const graph = new Map(); // module → the statics modules it imports
  const rendered = [];
  const removeEdits = [];
  const staticNodes = new Set(nodeOf.values());
  for (const [m, { header, names }] of modules) {
    const ordered = [...names].sort((a, b) => nodeOf.get(a).pos - nodeOf.get(b).pos);
    const usedImports = new Set();
    const fromStatics = new Map(); // module → names it imports from there
    let body = "";
    ordered.forEach((n, i) => {
      const node = nodeOf.get(n);
      const s = span(node, false);
      const r = refsOf(node, null);
      for (const x of r.imports) usedImports.add(x);
      for (const l of r.locals) if (l !== CLS) throw new Error(`${tag}: ${CLS}.${n} reads ${l}, which stays in ${SRC_FILE} (an import cycle)`);
      // The body: `static readonly ` → `export const `, references rewritten.
      const start = node.getStart(psf);
      const edits = [[0, node.name.getStart(psf) - start, ts.isMethodDeclaration(node) ? "export function " : "export const "]];
      for (const [a, b, name] of refEdits) {
        if (a < start || b > s.end) continue;
        edits.push([a - start, b - start, name]);
        if (moduleOf.get(name) !== m) {
          if (!fromStatics.has(moduleOf.get(name))) fromStatics.set(moduleOf.get(name), new Set());
          fromStatics.get(moduleOf.get(name)).add(name);
        }
      }
      const kept = keepLead.includes(n);
      const indent = text.slice(text.lastIndexOf("\n", start) + 1, start);
      // With `upTo`, the kept part ends with the line before that comment
      // (and before the blank lines over it).
      let keptEnd = null; // the newline that ends the kept part
      if (keepUpTo.has(n)) {
        const at = text.indexOf(keepUpTo.get(n), s.cut);
        keptEnd = text.lastIndexOf("\n", at);
        if (at < 0 || at >= start || !/^[ \t]*$/.test(text.slice(keptEnd + 1, at))) throw new Error(`${tag}: keepLead: ${JSON.stringify(keepUpTo.get(n))} does not start a line of ${n}'s leading comments`);
        while (/^\n[ \t]*$/.test(text.slice(text.lastIndexOf("\n", keptEnd - 1), keptEnd))) keptEnd = text.lastIndexOf("\n", keptEnd - 1);
      }
      const lead = keptEnd !== null ? text.slice(keptEnd + 1, start).replace(/^([ \t]*\n)+/, "") : kept ? indent : s.lead;
      const decl = dedent(lead + applyEdits(s.body, edits, tag), tag, n);
      // Statics adjacent in the class stay adjacent (no blank line between
      // the previous one and this one's first comment or token).
      if (i > 0) {
        const prevEnd = nodeOf.get(ordered[i - 1]).end;
        const gap = text.slice(prevEnd, prevEnd + text.slice(prevEnd).search(/\S/));
        body += /\n[ \t]*\n/.test(gap) ? "\n\n" : "\n";
      }
      body += decl;
      // Removed from emitter.ts: the static with its leading comments, or,
      // with keepLead, from the end of the comment's line.
      removeEdits.push(keptEnd !== null ? [keptEnd, s.end, ""] : kept ? [text.lastIndexOf("\n", start), s.end, ""] : [s.cut, s.end, ""]);
    });
    graph.set(m, [...fromStatics.keys()]);
    const dir = dirname(fileOf(m));
    const lines = [`/* ${header} */`];
    lines.push(...importLines([{ imports: usedImports, locals: new Set() }], imports, importDecls, dir, m, new Map(), byName, tag, host));
    for (const [other, ns] of [...fromStatics].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`import { ${[...ns].sort((a, b) => nodeOf.get(a).pos - nodeOf.get(b).pos).join(", ")} } from "${spec(dir, fileOf(other))}";`);
    }
    rendered.push([fileOf(m), (lines.length > 1 ? lines.join("\n") : lines[0]) + "\n\n" + body + "\n"]);
  }
  assertAcyclic(graph, tag);

  // emitter.ts: the statics out, the references bare, the imports pruned
  // and the statics it still reads imported.
  const keptImports = new Set();
  const usedStatics = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    for (const x of refsOf(s, null, staticNodes).imports) keptImports.add(x);
  }
  const inStatic = (a) => [...staticNodes].some((node) => a >= node.getStart(psf) && a < node.end);
  const edits = [...removeEdits, ...importPruneEdits(text, psf, keptImports)];
  for (const [a, b, name] of refEdits) {
    if (inStatic(a)) continue;
    edits.push([a, b, name]);
    usedStatics.add(name);
  }
  const newImports = modules
    .map(([m, { names }]) => [m, names.filter((n) => usedStatics.has(n)).sort((a, b) => nodeOf.get(a).pos - nodeOf.get(b).pos)])
    .filter(([, ns]) => ns.length > 0)
    .map(([m, ns]) => `import { ${ns.join(", ")} } from "${spec(dirname(SRC_FILE), fileOf(m))}";`);
  // They go on the lines after emitter.ts's last import of a consts
  // module (else after its last import), as whole lines: the move step
  // that follows inserts at the end of the last import and prunes whole
  // import lines, so a line of its own here never meets either.
  const allImports = [...psf.statements].filter(ts.isImportDeclaration);
  const constsDir = spec(dirname(SRC_FILE), join(OUT_DIR, "consts")).replace(/\.js$/, "") + "/";
  const anchor = allImports.filter((s) => s.moduleSpecifier.text.startsWith(constsDir)).at(-1) ?? allImports.at(-1);
  const at = text.indexOf("\n", anchor.end) + 1;
  if (newImports.length) edits.push([at, at, newImports.map((l) => `${l}\n`).join("")]);
  const out = applyEdits(text, edits, tag);

  for (const [file, t] of rendered) writeOut(file, t, tag);
  if (backup) for (const file of [SRC_FILE, ...externalStaged.keys()]) if (!backup.has(file)) backup.set(file, readFileSync(file, "utf8"));
  writeFileSync(SRC_FILE, out);
  for (const [file, t] of externalStaged) writeFileSync(file, t);
  for (const [file, t] of rendered) console.log(`${String(lineCount(t)).padStart(5)}  ${file}`);
  return rendered.map(([file]) => file);
}

/* A class member's text at the top level: two spaces off every line that
 * has them (the class body's indent); refuses a line with less. */
function dedent(s, tag, name) {
  return s
    .split("\n")
    .map((l) => {
      if (l === "") return l;
      if (!l.startsWith("  ")) throw new Error(`${tag}: ${name}: a line is not indented as a class member: ${JSON.stringify(l.slice(0, 40))}`);
      return l.slice(2);
    })
    .join("\n");
}

/* The class's name in a type, a heritage clause or a type query. */
function isTypePosition(n) {
  for (let p = n.parent, c = n; p; c = p, p = p.parent) {
    if (ts.isTypeNode(p) || ts.isHeritageClause(p) || ts.isTypeQueryNode(p)) return true;
    if (ts.isQualifiedName(p)) continue;
    if (ts.isExpressionWithTypeArguments(p) && p.expression === c) continue;
    return false;
  }
  return false;
}

/* A use of a name that needs no value at run time: in a type, a type
 * query, an `implements` clause or an interface's `extends` (a class's
 * `extends` reads the value). */
function isTypeOnlyUse(n) {
  for (let p = n.parent, c = n; p; c = p, p = p.parent) {
    if (ts.isTypeQueryNode(p) || ts.isTypeNode(p)) return true;
    if (ts.isQualifiedName(p)) continue;
    if (ts.isExpressionWithTypeArguments(p) && p.expression === c && ts.isHeritageClause(p.parent)) {
      return p.parent.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(p.parent.parent);
    }
    return false;
  }
  return false;
}

/* `installPart(Assembler, part)` or `new Assembler(…)`. */
function isInstallOrNew(n) {
  const p = n.parent;
  if (ts.isNewExpression(p) && p.expression === n) return true;
  return ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "installPart" && p.arguments[0] === n;
}

/* `external`: file → its new text, for every file under packages/ and
 * tests/ (other than the class's) that spells `<Class>.X` for a moved
 * static X. Each spelling must be a property access on the class's name
 * as that file imports it from the class's file; it becomes the bare X,
 * imported from X's module on the line after that import, and the class's
 * name leaves that import (or the import goes, when it named only the
 * class) if nothing else in the file names it. When the file still names
 * the class, but only as a type, the import becomes `import type { Class }`
 * (or, beside other names, `type Class`). Refuses any other spelling, and
 * a file that already binds a name X. */
function externalEdits(srcFile, cls, nodeOf, moduleOf, fileOf, tag) {
  const target = srcFile.replace(/\.ts$/, ".js");
  const word = new RegExp(`\\b${cls}\\.(${[...nodeOf.keys()].join("|")})\\b`, "g");
  const staged = new Map();
  for (const file of [...walk("packages"), ...walk("tests")]) {
    if (file === srcFile) continue;
    const text = readFileSync(file, "utf8");
    const hits = [...text.matchAll(word)];
    if (hits.length === 0) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    // The import of the class from the class's file.
    const imp = sf.statements.find((s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.startsWith(".")
      && join(dirname(file), s.moduleSpecifier.text) === target);
    const nb = imp?.importClause?.namedBindings;
    const clsEl = nb && ts.isNamedImports(nb) ? nb.elements.find((el) => el.name.text === cls && !el.propertyName) : null;
    if (!clsEl || imp.importClause.isTypeOnly || clsEl.isTypeOnly) throw new Error(`${tag}: ${file} spells ${cls}.X but does not import ${cls} as a value from ${target}`);
    const sites = [];
    const bound = new Set(); // names the file binds
    let clsUses = 0;
    let clsValueUses = 0;
    const visit = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === cls && nodeOf.has(n.name.text)) {
        sites.push(n);
        return;
      }
      if (ts.isIdentifier(n) && n.text === cls && n !== clsEl.name) {
        clsUses++;
        if (!isTypeOnlyUse(n)) clsValueUses++;
      }
      if ((ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isParameter(n) || ts.isImportSpecifier(n)
        || ts.isBindingElement(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name && ts.isIdentifier(n.name)) bound.add(n.name.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    if (sites.length !== hits.length) throw new Error(`${tag}: ${file} spells ${cls}.X ${hits.length} times, ${sites.length} of them as code; repoint the rest first`);
    const names = [...new Set(sites.map((s) => s.name.text))];
    for (const x of names) if (bound.has(x)) throw new Error(`${tag}: ${file} already binds ${x}`);
    const edits = sites.map((s) => [s.getStart(sf), s.end, s.name.text]);
    // The class's name leaves the import (its comma and space with it), or
    // the whole import goes when it named only the class.
    const els = nb.elements;
    const dropImport = clsUses === 0 && els.length === 1;
    if (clsUses === 0 && !dropImport) {
      const i = els.indexOf(clsEl);
      edits.push(i < els.length - 1 ? [clsEl.getStart(sf), els[i + 1].getStart(sf), ""] : [els[i - 1].end, clsEl.end, ""]);
    }
    // Still named, but only as a type: a value import of it would read a
    // module the file no longer needs at run time.
    if (clsUses > 0 && clsValueUses === 0) {
      if (els.length === 1) edits.push([imp.importClause.getStart(sf), imp.importClause.getStart(sf), "type "]);
      else edits.push([clsEl.getStart(sf), clsEl.getStart(sf), "type "]);
    }
    const byModule = new Map();
    for (const x of names.sort((a, b) => nodeOf.get(a).pos - nodeOf.get(b).pos)) {
      const m = moduleOf.get(x);
      if (!byModule.has(m)) byModule.set(m, []);
      byModule.get(m).push(x);
    }
    const lines = [...byModule].sort(([a], [b]) => a.localeCompare(b)).map(([m, xs]) => `import { ${xs.join(", ")} } from "${spec(dirname(file), fileOf(m))}";`);
    if (dropImport) edits.push([imp.getStart(sf), imp.end, lines.join("\n")]);
    else edits.push([imp.end, imp.end, lines.map((l) => `\n${l}`).join("")]);
    staged.set(file, applyEdits(text, edits, tag));
  }
  return staged;
}
