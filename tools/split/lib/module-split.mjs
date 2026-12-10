/* What a codemod needs to split a file of top-level functions into a
 * directory of modules and delete it (no facade), beyond what
 * lib/assembler-parts.mjs already gives every unit (collect, makeRefs,
 * makeSpan, importLines): the module-evaluation-order checks, repointing
 * the deleted file's importers, and the SIZE_PENDING entries of the
 * modules that stay over the ceiling. First used by
 * tools/split/l1-lower-exprs.mjs.
 *
 * The new modules may import each other in cycles (functions calling
 * functions across modules are hoisted, so a cycle is harmless), but no
 * code that runs while a module EVALUATES may read a binding a cycle can
 * leave uninitialized. evalSafetyProblems states that rule over the split
 * file's own top-level statements; importerEvalProblems over its
 * importers.
 *
 * Every helper throws (with the caller's tag) rather than guess. */
import ts from "typescript";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { isTopLevelBinding, spec, walk } from "./assembler-parts.mjs";

/* The identifiers under `node` that run when the statement itself runs:
 * function bodies (and other function-like nodes), a class's instance
 * field initializers (they run at each construction) and type positions
 * are skipped, since they run later or never. */
function evalTimeIdentifiers(node) {
  const out = [];
  const visit = (n) => {
    if (n !== node && ts.isFunctionLike(n)) return;
    const p = n.parent;
    if (p && ts.isPropertyDeclaration(p) && p.initializer === n && ts.isClassLike(p.parent) &&
      !(ts.getModifiers(p) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return;
    if (ts.isTypeNode(n)) return;
    if (ts.isIdentifier(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/* Problems (strings) with the split file's top-level statements, given
 * each declaration's module (`moduleOf`, by collect's name):
 *   - a variable statement's evaluation-time read of another top-level
 *     declaration must stay in its module (a sibling module in a cycle may
 *     not have evaluated yet);
 *   - its evaluation-time read of an import must come from one of
 *     `safeSources` (import specifiers whose modules never import back
 *     into the cycle);
 *   - a `let` (mutable module state) may be assigned only by its own
 *     module (an import binding cannot be assigned). Another module may
 *     read it: an import of a `let` is a live binding, so it reads the
 *     current value, as the reference in one file did. */
export function evalSafetyProblems({ psf, checker, decls, imports, moduleOf, safeSources }) {
  const problems = [];
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const importOfDecl = new Map([...imports].map(([name, i]) => [i.node, { name, ...i }]));
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== psf) n = n.parent;
    return n;
  };
  const resolve = (id) => {
    const sym = ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
      ? checker.getShorthandAssignmentValueSymbol(id.parent)
      : checker.getSymbolAtLocation(id);
    const found = [];
    for (const decl of sym?.declarations ?? []) {
      if (importOfDecl.has(decl)) found.push({ import: importOfDecl.get(decl) });
      else {
        const top = topOf(decl);
        const owner = top && declOfNode.get(top);
        if (owner && isTopLevelBinding(decl, top)) found.push({ local: owner });
      }
    }
    return found;
  };
  for (const d of decls) {
    if (!ts.isVariableStatement(d.node)) continue;
    const mod = moduleOf.get(d.name);
    for (const id of evalTimeIdentifiers(d.node)) {
      for (const r of resolve(id)) {
        if (r.local && r.local !== d && moduleOf.get(r.local.name) !== mod) {
          problems.push(`${d.name} (${mod}) reads ${r.local.name} (${moduleOf.get(r.local.name)}) while its module evaluates`);
        }
        if (r.import && !safeSources.includes(r.import.source)) {
          problems.push(`${d.name} (${mod}) reads ${r.import.name} from ${r.import.source} while its module evaluates; not a safe source`);
        }
      }
    }
  }
  const lets = decls.filter((d) => ts.isVariableStatement(d.node) && (d.node.declarationList.flags & ts.NodeFlags.Let));
  for (const d of lets) {
    const mod = moduleOf.get(d.name);
    for (const other of decls) {
      if (moduleOf.get(other.name) === mod) continue;
      const visit = (n) => {
        if (ts.isIdentifier(n) && isWritten(n) && resolve(n).some((r) => r.local === d)) {
          problems.push(`${other.name} (${moduleOf.get(other.name)}) assigns the module-level let ${d.name} (${mod})`);
        }
        ts.forEachChild(n, visit);
      };
      visit(other.node);
    }
  }
  return problems;
}

/* Whether identifier `n` is written: an assignment's target (plain or
 * compound, or inside a destructuring target), or ++/--'s operand.
 * Conservative: an identifier anywhere inside a destructuring target
 * counts. */
function isWritten(n) {
  let c = n;
  for (let p = c.parent; p; c = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p) ||
      ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) {
      if (ts.isPropertyAssignment(p) && p.name === c) return false;
      continue;
    }
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      return p.left === c && k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
    }
    if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) {
      return p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken;
    }
    if (ts.isForOfStatement(p) || ts.isForInStatement(p)) return p.initializer === c;
    return false;
  }
  return false;
}

/* Every .ts file under `roots` (except `src`) that imports `src`, with
 * its import declarations of it. A dynamic `import()` of it is refused:
 * none exists, and a destructured name there would not be repointed. */
function importersOf(src, roots, tag) {
  const base = src.replace(/\.ts$/, "");
  const name = `${base.split("/").at(-1)}.js`;
  const target = `${base}.js`;
  const resolves = (file, lit) => lit && ts.isStringLiteral(lit) && join(dirname(file), lit.text) === target;
  const out = [];
  for (const root of roots) {
    for (const file of walk(root)) {
      if (file === src) continue;
      const text = readFileSync(file, "utf8");
      if (!text.includes(name)) continue;
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      ts.forEachChild(sf, function visit(n) {
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && resolves(file, n.arguments[0])) {
          throw new Error(`${tag}: ${file} imports ${name} dynamically; not handled`);
        }
        ts.forEachChild(n, visit);
      });
      const decls = sf.statements.filter((s) =>
        (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && resolves(file, s.moduleSpecifier));
      if (decls.length > 0) out.push({ file, text, sf, decls });
    }
  }
  return out;
}

/* Problems (strings) with the importers of `src`: none may read a name
 * it imports from `src` while its own module evaluates (the name's new
 * module may sit later in a cycle). A test file (`*.test.ts`) that no
 * file under `roots` imports is exempt: the runner loads it as an entry,
 * so it is the root of its module graph, in no cycle, and every module
 * it imports has finished evaluating before its own body runs. */
export function importerEvalProblems(src, roots, tag) {
  const problems = [];
  for (const { file, sf, decls } of importersOf(src, roots, tag)) {
    if (file.endsWith(".test.ts") && importersOf(file, roots, tag).length === 0) continue;
    const names = new Set();
    for (const s of decls) {
      const nb = s.importClause?.namedBindings;
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.add(el.name.text);
    }
    for (const s of sf.statements) {
      if (ts.isImportDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
      for (const id of evalTimeIdentifiers(s)) {
        if (names.has(id.text)) problems.push(`${file}: a top-level statement reads ${id.text} while the module evaluates`);
      }
    }
  }
  return problems;
}

/* The new text of every importer of `src` (a Map file → text): its
 * imports of `src` become one import per module (`moduleOfName`: an
 * exported name → its module, a path under `out` without extension) and
 * per `import type`-ness, in the order the names first appear, written
 * where the first of them stood; each element keeps its own text. A
 * re-export (`export { ... } from src`) is split the same way into
 * re-exports. A default or namespace import, a namespace re-export, or a
 * name `src` does not export is refused. */
export function repointedImporters(src, out, moduleOfName, roots, tag) {
  const result = new Map();
  for (const { file, text, sf, decls } of importersOf(src, roots, tag)) {
    const groups = new Map(); // `${module} ${typeOnly}` → { mod, typeOnly, els }
    for (const s of decls) {
      // A re-export (`export { a, b } from src`) is repointed like an
      // import: one re-export per module, each element keeping its text.
      const kw = ts.isExportDeclaration(s) ? "export" : "import";
      let typeOnly;
      let elements;
      if (kw === "export") {
        if (!s.exportClause || !ts.isNamedExports(s.exportClause)) throw new Error(`${tag}: ${file}: unexpected re-export shape of ${src}`);
        typeOnly = s.isTypeOnly;
        elements = s.exportClause.elements;
      } else {
        const clause = s.importClause;
        if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
          throw new Error(`${tag}: ${file}: unexpected import shape of ${src}`);
        }
        typeOnly = clause.isTypeOnly;
        elements = clause.namedBindings.elements;
      }
      for (const el of elements) {
        const name = (el.propertyName ?? el.name).text;
        const mod = moduleOfName.get(name);
        if (!mod) throw new Error(`${tag}: ${file} ${kw}s ${name}, which ${src} does not export`);
        const key = `${kw} ${mod} ${typeOnly}`;
        if (!groups.has(key)) groups.set(key, { kw, mod, typeOnly, els: [] });
        groups.get(key).els.push(el.getText(sf));
      }
    }
    const lines = [...groups.values()].map(({ kw, mod, typeOnly, els }) =>
      `${kw} ${typeOnly ? "type " : ""}{ ${els.join(", ")} } from "${spec(dirname(file), join(out, `${mod}.ts`))}";`);
    // The first import is replaced; every later one goes with its line.
    const edits = [[decls[0].getStart(sf), decls[0].end, lines.join("\n")]];
    for (const s of decls.slice(1)) {
      const lineStart = text.lastIndexOf("\n", s.getStart(sf) - 1) + 1;
      if (text.slice(lineStart, s.getStart(sf)).trim() !== "" || text[s.end] !== "\n") {
        throw new Error(`${tag}: ${file}: an import of ${src} shares its line with other code`);
      }
      edits.push([lineStart, s.end + 1, ""]);
    }
    let next = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) next = next.slice(0, a) + rep + next.slice(b);
    result.set(file, next);
  }
  return result;
}

/* eslint.config.mjs's new text: `src`'s SIZE_PENDING entry is replaced by
 * one entry per new module over the config's SIZE_CEILING (`written`:
 * [path, lines] pairs), each preceded by its reason from `reasons` (by
 * module name, relative to `out`, without extension). A module over the
 * ceiling without a reason, or a reason for one within it, is refused. */
export function sizePendingText(config, src, out, written, reasons, tag) {
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(config)?.[1]);
  if (!ceiling) throw new Error(`${tag}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(config)?.[1];
  if (!root) throw new Error(`${tag}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, n] of written) {
    const mod = relative(out, path).replace(/\.ts$/, "");
    if (n <= ceiling) {
      if (reasons[mod]) throw new Error(`${tag}: ${mod} is ${n} lines, within the ceiling; drop its reason`);
      continue;
    }
    if (!reasons[mod]) throw new Error(`${tag}: ${mod} is ${n} lines, over the ${ceiling}-line ceiling, with no reason`);
    entries.push(`  // ${reasons[mod]}\n  "${relative(root, path)}",\n`);
  }
  const from = `  "${relative(root, src)}",\n`;
  const i = config.indexOf(from);
  if (i < 0 || config.indexOf(from, i + 1) >= 0) throw new Error(`${tag}: expected exactly one SIZE_PENDING entry for ${src}`);
  return config.slice(0, i) + entries.join("") + config.slice(i + from.length);
}
