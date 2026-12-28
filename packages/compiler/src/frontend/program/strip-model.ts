/* What Node runs of a TypeScript file: the program with its type-only
 * syntax erased (Node 24's type stripping, and --experimental-transform-
 * types for enums and namespaces). One model answers every question about
 * a name the checker binds but Node may not:
 *
 *   1. A DECLARATION leaves a runtime binding (declLeavesBinding) unless
 *      stripping erases it: anything in a .d.ts, anything ambient (`declare`,
 *      or inside `declare namespace` / `declare global`), the type world
 *      (interfaces, type aliases, a namespace with no runtime body), a
 *      function signature with no body, and a type-only import. Enums
 *      (const enums included: the transform emits them) and instantiated
 *      namespaces leave one.
 *   2. A module's SCOPE holds exactly the names its surviving top-level
 *      declarations bind (moduleScopeBindings). V8 checks a local `export
 *      { x }` against that scope when it parses the module: an unbound `x`
 *      is the SyntaxError "Export 'x' is not defined in module", before
 *      anything runs (unboundLocalExport).
 *   3. A module's RECORD exports a name only through a surviving
 *      declaration, so a named import or re-export of an export whose every
 *      declaration is erased is the link-time SyntaxError "does not provide
 *      an export named" (exportLeavesBinding; cjs-link-check.ts), and a
 *      namespace object's member of that name reads undefined. An `export
 *      default <expression>` always binds `default`: its expression is a
 *      runtime read when the module runs (item 4), whatever it names.
 *   4. An IDENTIFIER whose symbol has no surviving declaration resolves past
 *      it at run time: at a global scope, to the global object
 *      (lowering/ambient-globals.ts).
 *
 * Declarations outside the program's own TypeScript (JavaScript, npm
 * packages, the standard library) are not stripped: they say what their
 * JavaScript defines, and keep their own checks (null from
 * exportLeavesBinding). */

import * as ts from "../ts7/adapter.js";
import { nsZeroRuntime } from "../lowering/namespaces/collect.js";
import { isNodeEsmFile7 } from "./module-forms.js";

/** Is `sf` TypeScript source Node type-strips (not a declaration file)? */
export function isStrippedSource(sf: ts.SourceFile): boolean {
  return !sf.isDeclarationFile && /\.(ts|mts|cts|tsx)$/.test(sf.fileName);
}

/** Is `dep` an ES module the program's own TypeScript source defines (the
 * files whose module records Node builds after type stripping)? */
export function isStrippedEsmSource(dep: ts.SourceFile): boolean {
  return isStrippedSource(dep) && !dep.fileName.endsWith(".cts") && isNodeEsmFile7(dep);
}

function isAmbient(d: ts.Node): boolean {
  return (d.flags & ts.NodeFlags.Ambient) !== 0 || (ts.getCombinedModifierFlags(d as ts.Declaration) & ts.ModifierFlags.Ambient) !== 0;
}

/** Is the import binding `d` (a clause, namespace import or named element)
 * type-only (`import type`, `import { type x }`)? */
function typeOnlyImport(d: ts.ImportClause | ts.NamespaceImport | ts.ImportSpecifier): boolean {
  if (ts.isImportSpecifier(d) && d.isTypeOnly) return true;
  let p: ts.Node | undefined = d;
  while (p !== undefined && !ts.isImportClause(p)) p = p.parent;
  return p !== undefined && p.phaseModifier === ts.SyntaxKind.TypeKeyword;
}

/** True when the declaration `d` survives type stripping as a runtime
 * binding (model item 1). Judged syntactically, as Node strips. */
export function declLeavesBinding(d: ts.Node): boolean {
  const sf = d.getSourceFile();
  if (sf.isDeclarationFile) return false;
  if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || ts.isTypeParameterDeclaration(d)) return false;
  if (ts.isModuleDeclaration(d)) return !nsZeroRuntime(d);
  if (isAmbient(d)) return false;
  if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) return d.body !== undefined;
  if (ts.isImportClause(d) || ts.isNamespaceImport(d) || ts.isImportSpecifier(d)) return !typeOnlyImport(d);
  if (ts.isImportEqualsDeclaration(d)) return !d.isTypeOnly;
  return true;
}

/** A type-world declaration: it never leaves a binding, and a name it
 * shares with a value takes nothing from it (merge partners). */
export function isTypeWorldDecl(d: ts.Node): boolean {
  return ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d) || (ts.isModuleDeclaration(d) && !isAmbient(d) && nsZeroRuntime(d));
}

function bindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const el of name.elements) {
    if (!ts.isOmittedExpression(el) && el.name !== undefined) bindingNames(el.name, out);
  }
}

/** Adds the names the top-level statement `stmt` binds after type
 * stripping. */
export function statementBindings(stmt: ts.Statement, out: Set<string>): void {
  if (ts.isImportDeclaration(stmt)) {
    const clause = stmt.importClause;
    if (clause === undefined || !declLeavesBinding(clause)) return;
    if (clause.name !== undefined) out.add(clause.name.text);
    const nb = clause.namedBindings;
    if (nb !== undefined && ts.isNamespaceImport(nb)) out.add(nb.name.text);
    else if (nb !== undefined) for (const e of nb.elements) if (declLeavesBinding(e)) out.add(e.name.text);
  } else if (ts.isVariableStatement(stmt)) {
    for (const d of stmt.declarationList.declarations) if (declLeavesBinding(d)) bindingNames(d.name, out);
  } else if (
    ts.isFunctionDeclaration(stmt) ||
    ts.isClassDeclaration(stmt) ||
    ts.isEnumDeclaration(stmt) ||
    ts.isModuleDeclaration(stmt) ||
    ts.isImportEqualsDeclaration(stmt)
  ) {
    if (stmt.name !== undefined && ts.isIdentifier(stmt.name) && declLeavesBinding(stmt)) out.add(stmt.name.text);
  }
}

/** The names a module's top-level scope binds after type stripping (model
 * item 2): the declarations that leave a binding, merged by name. */
export function moduleScopeBindings(sf: ts.SourceFile): Set<string> {
  const out = new Set<string>();
  for (const stmt of sf.statements) statementBindings(stmt, out);
  return out;
}

/** The first local export specifier (`export { x }` / `export { x as y }`,
 * no `from`, not type-only) whose local name the module's stripped scope
 * does not bind: V8 refuses the module when it parses it (model item 2),
 * with "Export '<local>' is not defined in module". */
export function unboundLocalExport(sf: ts.SourceFile): { local: string; node: ts.ExportSpecifier } | null {
  let bound: Set<string> | null = null;
  for (const stmt of sf.statements) {
    if (!ts.isExportDeclaration(stmt) || stmt.isTypeOnly || stmt.moduleSpecifier !== undefined) continue;
    if (stmt.exportClause === undefined || !ts.isNamedExports(stmt.exportClause)) continue;
    for (const el of stmt.exportClause.elements) {
      if (el.isTypeOnly) continue;
      const local = el.propertyName ?? el.name;
      if (!ts.isIdentifier(local)) continue;
      bound ??= moduleScopeBindings(sf);
      if (!bound.has(local.text)) return { local: local.text, node: el };
    }
  }
  return null;
}

/** Is `d` an `export default <expression>` of stripped source? The
 * statement survives stripping whatever the expression names: it binds the
 * module record's `default` and evaluates the expression when the module
 * runs (an erased name reads the global object, so `interface I {} export
 * default I` throws Node's ReferenceError there). */
export function isStrippedDefaultExpression(d: ts.Node): d is ts.ExportAssignment {
  return ts.isExportAssignment(d) && !d.isExportEquals && isStrippedSource(d.getSourceFile());
}

/** Does the export `sym` (aliases resolved to the declarations they name)
 * leave a runtime binding (model item 3)? An alias chain through an
 * `export default <expression>` of stripped source does, whatever the
 * expression names (isStrippedDefaultExpression). Null when any
 * declaration lies outside stripped program source: what that JavaScript
 * defines is not this model's to judge. */
export function exportLeavesBinding(checker: ts.TypeChecker, sym: ts.Symbol): boolean | null {
  for (const s of checker.rawAliasChain(sym)) {
    if (checker.rawDeclarationsOf(s).some(isStrippedDefaultExpression)) return true;
  }
  const target = sym.flags & ts.SymbolFlags.Alias ? checker.rawGetAliasedSymbol(sym) : sym;
  const decls = checker.rawDeclarationsOf(target);
  if (decls.length === 0) return null;
  let leaves = false;
  for (const d of decls) {
    if (!isStrippedSource(d.getSourceFile())) return null;
    if (declLeavesBinding(d)) leaves = true;
  }
  return leaves;
}
