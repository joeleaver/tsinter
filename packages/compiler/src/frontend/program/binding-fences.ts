/* Preflight's fences on bindings read before Node initializes them, and on
 * namespace bindings. */

import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { requireSpecOf7, isRequireStatement7 } from "./module-forms.js";

/** True for top-level statements that cannot run user code: directives,
 * empty statements, hoisted declarations, require statements themselves,
 * and literal-initialized variables. A require preceded ONLY by these can
 * never have its bindings observed early — nothing above it executes. */
export function purePrefixStmt7(s: ts.Statement): boolean {
  if (ts.isEmptyStatement(s) || ts.isFunctionDeclaration(s)) return true;
  if (ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)) return true; // directive
  if (isRequireStatement7(s)) return true;
  if (ts.isVariableStatement(s)) {
    return s.declarationList.declarations.every(
      (d) =>
        d.initializer === undefined ||
        requireSpecOf7(d.initializer) !== null ||
        ts.isStringLiteralLike(d.initializer) ||
        ts.isNumericLiteral(d.initializer) ||
        d.initializer.kind === ts.SyntaxKind.TrueKeyword ||
        d.initializer.kind === ts.SyntaxKind.FalseKeyword ||
        d.initializer.kind === ts.SyntaxKind.NullKeyword,
    );
  }
  return false;
}

/** Can code that runs BEFORE the require statement at index `k` reach one
 * of the require's bindings? Node initializes them AT the require (TDZ —
 * earlier access is a ReferenceError), but the lowering aliases reads
 * through to the exporter's storage with no TDZ state, so a reachable
 * early read would silently diverge. Conservative reachability: earlier
 * statements' whole subtrees (arrows and function expressions included)
 * read the binding directly, or reference a hoisted function/class whose
 * body (transitively through other hoisted declarations) reads it — a
 * referenced function value may be invoked immediately by whatever takes
 * it. Asynchronously-scheduled callbacks run after the whole module body,
 * hence after the require: never an early read. Returns the first
 * reachable binding's name, or null when position is provably free.
 * (The CheckerFacade memoizes symbol queries, and 7's client dedupes
 * symbol identity by server handle, so the Map-keyed-by-Symbol discipline
 * carries over from the 5.9.3 original unchanged.) */
export function requireTdzRisk7(
  program: ts.Program,
  sf: ts.SourceFile,
  k: number,
  decl: ts.VariableDeclaration,
): string | null {
  const checker = program.getTypeChecker();
  const bound: ts.Identifier[] = [];
  if (ts.isIdentifier(decl.name)) bound.push(decl.name);
  else if (ts.isObjectBindingPattern(decl.name)) {
    for (const el of decl.name.elements) if (el.name !== undefined && ts.isIdentifier(el.name)) bound.push(el.name);
  }
  const bindings = new Map<ts.Symbol, string>();
  for (const id of bound) {
    const sym = checker.getSymbolAtLocation(id);
    if (sym) bindings.set(sym, id.text);
  }
  if (bindings.size === 0) return null;
  const stmts = sf.statements;
  const hoisted = new Map<ts.Symbol, ts.Statement>();
  for (const s of stmts) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) {
      const sym = checker.getSymbolAtLocation(s.name);
      if (sym) hoisted.set(sym, s);
    }
  }
  let hit: string | null = null;
  const scanned = new Set<ts.Statement>();
  const work: ts.Statement[] = [];
  const scan = (root: ts.Node): void => {
    // Iterative walk (walkPreorder): a statement's subtree can be
    // pathologically deep (the binderBinaryExpressionStress chains), and
    // this scan must survive it so the nesting fence can answer later.
    ts.walkPreorder(root, (n) => {
      if (ts.isIdentifier(n)) {
        const sym = checker.getSymbolAtLocation(n);
        if (sym) {
          const name = bindings.get(sym);
          if (name !== undefined) {
            hit = name;
            return "stop";
          }
          const target = hoisted.get(sym);
          if (target && !scanned.has(target)) {
            scanned.add(target);
            work.push(target);
          }
        }
      }
      return undefined;
    });
  };
  for (let i = 0; i < k && hit === null; i++) {
    const s = stmts[i]!;
    if (ts.isFunctionDeclaration(s)) continue;
    scan(s);
  }
  while (hit === null && work.length > 0) {
    scan(work.pop()!);
  }
  return hit;
}

/** The self-import TDZ fences: for `import { x } from "<self>"` (default
 * and namespace forms included), any TOP-LEVEL reference lexically above
 * the aliased declaration observes Node's temporal dead zone — the direct
 * spelling of the same read is tsc's own TS2448, which the import
 * indirection dodges, so preflight restores the bar with SC1030. Function
 * aliases hoist (initialized at link — readable anywhere); references
 * inside function-like bodies follow the direct spelling's existing
 * policy (tsc accepts those too) and are not fenced here. Namespace
 * bindings fence per MEMBER access (`self.x` above x's declaration);
 * the bare namespace binding itself is never TDZ. */
export function selfImportTdzFences7(
  program: ts.Program,
  sf: ts.SourceFile,
  clause: ts.ImportClause,
  diags: ScrDiagnostic[],
): void {
  const checker = program.getTypeChecker();
  const insideFunction = (node: ts.Node): boolean => {
    for (let p = node.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
      if (ts.isFunctionLike(p)) return true;
    }
    return false;
  };
  // The aliased declaration's TDZ horizon: the position after which reads
  // are initialized. Hoisted functions have none.
  const tdzEndOf = (aliased: ts.Symbol): number | null => {
    const d = checker.valueDeclarationOf(aliased) ?? checker.declarationsOf(aliased)[0];
    if (d === undefined || d.getSourceFile() !== sf) return null;
    if (ts.isFunctionDeclaration(d)) return null;
    return d.getEnd();
  };
  const fence = (ref: ts.Identifier, name: string): void => {
    diags.push(
      unsupportedDiag(
        "SC1030",
        { file: sf.fileName, start: ref.getStart(sf), end: ref.getEnd() },
        `the self-import binding '${name}' read above its declaration (the import aliases this module's OWN binding — Node initializes it when the declaration executes, so this read throws ReferenceError; move the read below the declaration)`,
      ),
    );
  };
  const checkNamed = (bindingName: ts.Identifier): void => {
    const sym = checker.getSymbolAtLocation(bindingName);
    if (sym === undefined || !(sym.flags & ts.SymbolFlags.Alias)) return;
    const end = tdzEndOf(checker.getAliasedSymbol(sym));
    if (end === null) return;
    // Iterative (walkPreorder): a thousands-deep expression must not
    // overflow the JS stack.
    ts.walkPreorder(sf, (node) => {
      if (
        ts.isIdentifier(node) &&
        node !== bindingName &&
        node.text === bindingName.text &&
        node.getStart(sf) < end &&
        !insideFunction(node) &&
        checker.getSymbolAtLocation(node) === sym
      ) {
        fence(node, bindingName.text);
      }
      return undefined;
    });
  };
  if (clause.name !== undefined) checkNamed(clause.name);
  if (clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)) {
    for (const el of clause.namedBindings.elements) {
      if (!el.isTypeOnly) checkNamed(el.name);
    }
  }
  if (clause.namedBindings !== undefined && ts.isNamespaceImport(clause.namedBindings)) {
    const nsName = clause.namedBindings.name;
    const nsSym = checker.getSymbolAtLocation(nsName);
    if (nsSym === undefined) return;
    ts.walkPreorder(sf, (node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === nsName.text &&
        ts.isIdentifier(node.name) &&
        !insideFunction(node) &&
        checker.getSymbolAtLocation(node.expression) === nsSym
      ) {
        const memberSym = checker.getSymbolAtLocation(node.name);
        if (memberSym !== undefined) {
          const end = tdzEndOf(memberSym);
          if (end !== null && node.getStart(sf) < end) fence(node.expression, `${nsName.text}.${node.name.text}`);
        }
      }
      return undefined;
    });
  }
}

/** True when every reference to the namespace-import binding `nsName`
 * (outside its own declaration) is exactly a bare expression statement's
 * expression — the shape whose lowering is Node's no-op. A self-import's
 * references all live in the importing file, so one file-local scan
 * answers completely. */
export function nsBindingUsesAreBareStatements7(
  program: ts.Program,
  sf: ts.SourceFile,
  nsName: ts.Identifier,
): boolean {
  const checker = program.getTypeChecker();
  const bindingSym = checker.getSymbolAtLocation(nsName);
  if (bindingSym === undefined) return false;
  let bareOnly = true;
  // Iterative (walkPreorder): a thousands-deep expression must not
  // overflow the JS stack.
  ts.walkPreorder(sf, (node) => {
    if (
      ts.isIdentifier(node) &&
      node !== nsName &&
      node.text === nsName.text &&
      checker.getSymbolAtLocation(node) === bindingSym
    ) {
      if (!(node.parent !== undefined && ts.isExpressionStatement(node.parent) && node.parent.expression === node)) {
        bareOnly = false;
        return "stop";
      }
    }
    return undefined;
  });
  return bareOnly;
}
