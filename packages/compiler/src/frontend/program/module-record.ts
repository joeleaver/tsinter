/* What a program module exports when it runs, asked of its source: the walk V8
 * does to link an import (ResolveExport), over the module as type stripping
 * leaves it (strip-model.ts).
 *
 * The checker cannot be asked where a `declare module "x"` block types an
 * import: its symbol is the block's, and one that a block in a .ts file
 * declares looks erased, although the file "x" leads to may export the name
 * (GH #1230). */
import * as ts from "../ts7/adapter.js";
import { declLeavesBinding, isStrippedDefaultExpression, isStrippedEsmSource, statementBindings } from "./strip-model.js";
import { namesErasedExport } from "./stripped-exports.js";

/** The binding an import of a name reads. */
interface Binding {
  readonly file: ts.SourceFile;
  readonly name: string;
}
type Found = Binding | "ambiguous" | null;

/** Is it certain that `module` provides an export `name`? `follow` says which
 * program module a specifier in a file loads, null for a builtin or a package. */
export function recordProvides(checker: ts.TypeChecker, module: ts.SourceFile, name: string, follow: (from: ts.SourceFile, spec: string) => ts.SourceFile | null): boolean {
  const asked = new Map<ts.SourceFile, Set<string>>();

  /** What `binding`, a name `from` imports or re-exports, stands for: `wanted`
   * of the module `spec` names. One the program's TypeScript does not define is
   * there if it is a value: whether that module has it is `from`'s own check. */
  const requested = (from: ts.SourceFile, spec: ts.Expression | undefined, wanted: string, binding: ts.Node): Found => {
    const target = spec !== undefined && ts.isStringLiteral(spec) ? follow(from, spec.text) : null;
    if (target !== null && isStrippedEsmSource(target)) return resolve(target, wanted);
    const sym = checker.getSymbolAtLocation(binding);
    if (sym === undefined) return null;
    const end = sym.flags & ts.SymbolFlags.Alias ? checker.rawGetAliasedSymbol(sym) : sym;
    return end.flags & ts.SymbolFlags.Value && !namesErasedExport(checker, binding) ? { file: from, name: binding.getText(from) } : null;
  };

  const resolve = (sf: ts.SourceFile, wanted: string): Found => {
    const met = asked.get(sf) ?? new Set();
    if (met.has(wanted)) return null; // leads back to itself
    asked.set(sf, met.add(wanted));
    const stars: ts.ExportDeclaration[] = [];
    for (const stmt of sf.statements) {
      if (ts.isExportDeclaration(stmt)) {
        if (stmt.isTypeOnly) continue;
        const clause = stmt.exportClause;
        if (clause === undefined) stars.push(stmt);
        else if (ts.isNamespaceExport(clause)) {
          if (clause.name.text === wanted) return { file: sf, name: wanted };
        } else {
          const el = clause.elements.find((e) => !e.isTypeOnly && e.name.text === wanted);
          if (el === undefined) continue;
          const of = (el.propertyName ?? el.name).text;
          return stmt.moduleSpecifier !== undefined ? requested(sf, stmt.moduleSpecifier, of, el.name) : local(sf, of);
        }
      } else if (isStrippedDefaultExpression(stmt)) {
        if (wanted === "default") return { file: sf, name: wanted };
      } else if (exportsBinding(stmt, wanted)) return { file: sf, name: wanted };
    }
    // `export *` passes on every name but the default.
    if (wanted === "default") return null;
    let found: Binding | null = null;
    for (const star of stars) {
      const spec = star.moduleSpecifier;
      const target = spec !== undefined && ts.isStringLiteral(spec) ? follow(sf, spec.text) : null;
      const next = target !== null && isStrippedEsmSource(target) ? resolve(target, wanted) : null;
      if (next === "ambiguous") return next;
      if (next === null) continue;
      if (found !== null && (found.file !== next.file || found.name !== next.name)) return "ambiguous";
      found = next;
    }
    return found;
  };

  /** The top-level binding `of` of `sf`: its own, or one it imports. */
  const local = (sf: ts.SourceFile, of: string): Found => {
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt)) {
        if (binds(stmt, of)) return { file: sf, name: of };
        continue;
      }
      const clause = stmt.importClause;
      if (clause === undefined || !declLeavesBinding(clause)) continue;
      if (clause.name?.text === of) return requested(sf, stmt.moduleSpecifier, "default", clause.name);
      const names = clause.namedBindings;
      if (names === undefined) continue;
      if (ts.isNamespaceImport(names)) {
        if (names.name.text === of) return { file: sf, name: of };
        continue;
      }
      const el = names.elements.find((e) => e.name.text === of && declLeavesBinding(e));
      if (el !== undefined) return requested(sf, stmt.moduleSpecifier, (el.propertyName ?? el.name).text, el.name);
    }
    return null;
  };

  const found = resolve(module, name);
  return found !== null && found !== "ambiguous";
}

/** Does `stmt` itself bind `name`? Not certain of an `import x = N.y`, which
 * may name a type. */
function binds(stmt: ts.Statement, name: string): boolean {
  if (ts.isImportEqualsDeclaration(stmt)) return false;
  const names = new Set<string>();
  statementBindings(stmt, names);
  return names.has(name);
}

/** Is `stmt` a declaration that exports a binding as `name`? */
function exportsBinding(stmt: ts.Statement, name: string): boolean {
  const modifiers = ts.canHaveModifiers(stmt) ? (ts.getModifiers(stmt) ?? []) : [];
  if (!modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
  if (modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return name === "default" && declLeavesBinding(stmt);
  return binds(stmt, name);
}
