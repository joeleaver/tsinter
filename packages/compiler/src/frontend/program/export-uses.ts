/* Preflight's fences on uses of exports Node does not have: names conflicting
 * `export *` sources share, and names only the declarations export. */

import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { npmDeclaredOnlyDiag } from "../../diagnostics/registry/dynamic.js";
import { isNodeModulesPath } from "../resolve.js";
import { isUnmappedDeclaredExport } from "../dts-bridge.js";
import { isDtsMirrorPath, npmStaticDtsViews } from "../npm-static.js";
import { npmPackageNameOf } from "../shared.js";
import type { LoadResult } from "./load-result.js";
import { locOf7 } from "./module-forms.js";

/** GH #243, SEMANTICS.md S133 (n): a name that two `export *` sources of a
 * module both export (distinct bindings, no local export of it) is
 * AMBIGUOUS. Node leaves it out of the module's namespace (`ns.dup` is
 * undefined) and fails a named import of it at link time ("The requested
 * module … contains conflicting star exports for name 'dup'"). Both uses
 * refuse by name at build time, in TypeScript and JavaScript importers
 * alike; a local export shadowing the stars, and stars that re-export the
 * same binding, are not ambiguous. */
export function starConflictUses(load: Pick<LoadResult, "program">): ScrDiagnostic[] {
  const checker = load.program.getTypeChecker();
  const out: ScrDiagnostic[] = [];
  const moduleOf = (spec: ts.Expression): ts.SourceFile | null => {
    const sym = checker.getSymbolAtLocation(spec);
    if (sym === undefined) return null;
    // A viewed package's declaration module names its JS module through the
    // declared-surface redirect (declarationsOf follows it).
    const sf = checker.declarationsOf(sym).find((d): d is ts.SourceFile => ts.isSourceFile(d));
    return sf !== undefined && !sf.isDeclarationFile ? sf : null;
  };
  const hasExportModifier = (n: ts.Node): boolean =>
    ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  // Origins of export `name` from module `sf`: a set of binding keys, or
  // "ambiguous" when two star sources disagree.
  const memo = new Map<string, Set<string> | "ambiguous">();
  const originsOf = (sf: ts.SourceFile, name: string, depth = 0): Set<string> | "ambiguous" => {
    const key = `${sf.fileName}\u0000${name}`;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    memo.set(key, new Set()); // cycle guard
    let local: Set<string> | null = null;
    const stars: ts.SourceFile[] = [];
    for (const st of sf.statements) {
      if (ts.isExportDeclaration(st)) {
        if (st.isTypeOnly) continue;
        if (st.exportClause === undefined) {
          const m = st.moduleSpecifier !== undefined ? moduleOf(st.moduleSpecifier) : null;
          if (m !== null) stars.push(m);
          continue;
        }
        if (ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            if (el.isTypeOnly || el.name.text !== name) continue;
            const from = (el.propertyName ?? el.name) as ts.Identifier;
            const m = st.moduleSpecifier !== undefined ? moduleOf(st.moduleSpecifier) : null;
            local = m !== null && depth < 32 ? (() => {
              const o = originsOf(m, from.text, depth + 1);
              return o === "ambiguous" ? new Set([`${m.fileName}#${from.text}`]) : o;
            })() : new Set([`${sf.fileName}#${from.text}`]);
          }
        } else if (st.exportClause.name.text === name) {
          local = new Set([`${sf.fileName}#*${name}`]);
        }
      } else if (ts.isVariableStatement(st) && hasExportModifier(st)) {
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) local = new Set([`${sf.fileName}#${name}`]);
      } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && hasExportModifier(st) && st.name?.text === name) {
        local = new Set([`${sf.fileName}#${name}`]);
      }
    }
    let result: Set<string> | "ambiguous";
    if (local !== null || name === "default") {
      result = local ?? new Set();
    } else {
      const union = new Set<string>();
      let ambiguous = false;
      for (const m of stars) {
        if (depth >= 32) break;
        const o = originsOf(m, name, depth + 1);
        if (o === "ambiguous") ambiguous = true;
        else for (const k of o) union.add(k);
      }
      result = ambiguous || union.size > 1 ? "ambiguous" : union;
    }
    memo.set(key, result);
    return result;
  };
  for (const sf of load.program.getSourceFiles()) {
    if (sf.isDeclarationFile || isNodeModulesPath(sf.fileName)) continue;
    const stack: ts.Node[] = [sf];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (ts.isImportSpecifier(n) && !n.isTypeOnly && (n.parent.parent as ts.ImportClause).phaseModifier !== ts.SyntaxKind.TypeKeyword) {
        const decl = n.parent.parent.parent as ts.ImportDeclaration;
        const m = moduleOf(decl.moduleSpecifier);
        const name = (n.propertyName ?? n.name) as ts.Identifier;
        if (m !== null && ts.isIdentifier(name) && originsOf(m, name.text) === "ambiguous") {
          out.push(unsupportedDiag("SC1013", locOf7(n), `importing '${name.text}' from '${(decl.moduleSpecifier as ts.StringLiteral).text}', which two of its \`export *\` sources both export (Node fails the import at link time: the module contains conflicting star exports for that name)`));
        }
      } else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && ts.isIdentifier(n.name)) {
        const sym = checker.getSymbolAtLocation(n.expression);
        const nsDecl = sym === undefined ? undefined : checker.rawDeclarationsOf(sym).find((d) => ts.isNamespaceImport(d));
        if (nsDecl !== undefined) {
          const decl = nsDecl.parent.parent as ts.ImportDeclaration;
          const m = moduleOf(decl.moduleSpecifier);
          if (m !== null && originsOf(m, n.name.text) === "ambiguous") {
            out.push(unsupportedDiag("SC1013", locOf7(n), `reading '${n.name.text}' through the namespace of '${(decl.moduleSpecifier as ts.StringLiteral).text}', where two \`export *\` sources both export it (Node leaves it out of the namespace: undefined)`));
          }
        }
      }
      ts.forEachChild(n, (c) => {
        stack.push(c);
        return undefined;
      });
    }
  }
  return out;
}

/** SEMANTICS.md S133 (b): a program use of a value a viewed package's
 * declarations EXPORT but its loaded JavaScript does not (the redirect found
 * no export of that name) refuses at build time. It covers the use forms
 * that bind an export without a member read: an import specifier (Node's
 * ESM link fails the whole program there: "does not provide an export
 * named"), an object-pattern binding of `require(...)`, and a member read
 * of the module object. Node's CommonJS side answers `undefined` instead;
 * the static build cannot type that `undefined` against the declaration. */
export function declaredOnlyExportUses(load: LoadResult): ScrDiagnostic[] {
  if (npmStaticDtsViews().size === 0) return [];
  const checker = load.program.getTypeChecker();
  const out: ScrDiagnostic[] = [];
  const inMirror = (d: ts.Node): boolean => isDtsMirrorPath(d.getSourceFile().fileName);
  // A TOP-LEVEL value declaration of the declarations file: a member of a
  // declared namespace (`sql.raw` under `declare namespace sql`) is a
  // member, which the member fences judge where it is read.
  const isValueDecl = (d: ts.Node): boolean =>
    ((ts.isFunctionDeclaration(d) || ts.isClassDeclaration(d) || ts.isEnumDeclaration(d)) && ts.isSourceFile(d.parent)) ||
    (ts.isVariableDeclaration(d) && ts.isSourceFile(d.parent.parent.parent));
  const unimplemented = (sym: ts.Symbol | undefined): ts.Node | null => {
    if (sym === undefined) return null;
    const raw = checker.rawDeclarationsOf(sym);
    if (raw.length === 0 || !raw.every(inMirror) || !raw.some(isValueDecl)) return null;
    // Only an export the bridge (dts-bridge.ts) judged and found no JS
    // export for — the view's entry exports and those of namespace exports
    // nested in it (`z.iso.date`, under `export * as iso`). A declaration
    // the bridge never maps is not missing because of that.
    return isUnmappedDeclaredExport(load.program, sym) ? raw[0]! : null;
  };
  const report = (site: ts.Node, name: string, decl: ts.Node): void => {
    out.push(npmDeclaredOnlyDiag(npmPackageNameOf(decl.getSourceFile().fileName) ?? "the", name, locOf7(site)));
  };
  const isRequireCall = (e: ts.Expression | undefined): boolean =>
    e !== undefined && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "require";
  for (const sf of load.program.getSourceFiles()) {
    if (sf.isDeclarationFile || isNodeModulesPath(sf.fileName)) continue;
    const stack: ts.Node[] = [sf];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (ts.isImportSpecifier(n) && !n.isTypeOnly && (n.parent.parent as ts.ImportClause).phaseModifier !== ts.SyntaxKind.TypeKeyword) {
        let sym = checker.getSymbolAtLocation(n.name);
        if (sym !== undefined && sym.flags & ts.SymbolFlags.Alias) sym = checker.rawGetAliasedSymbol(sym);
        const d = unimplemented(sym);
        if (d !== null) report(n, (n.propertyName ?? n.name).text, d);
      } else if (
        ts.isExportSpecifier(n) && !n.isTypeOnly &&
        ts.isExportDeclaration(n.parent.parent) && !n.parent.parent.isTypeOnly && n.parent.parent.moduleSpecifier !== undefined
      ) {
        // A re-export from the package (`export { flavor as f2 } from
        // "pkg"`): Node links it at load, so a missing export fails the
        // whole program there too.
        let sym = checker.getSymbolAtLocation((n.propertyName ?? n.name) as ts.Node);
        if (sym !== undefined && sym.flags & ts.SymbolFlags.Alias) sym = checker.rawGetAliasedSymbol(sym);
        const d = unimplemented(sym);
        if (d !== null) report(n, ((n.propertyName ?? n.name) as ts.Identifier).text, d);
      } else if (ts.isPropertyAccessExpression(n)) {
        const d = unimplemented(checker.getSymbolAtLocation(n.name));
        if (d !== null) report(n.name, n.name.text, d);
      } else if (ts.isBindingElement(n) && !n.dotDotDotToken && ts.isObjectBindingPattern(n.parent) && ts.isVariableDeclaration(n.parent.parent) && isRequireCall(n.parent.parent.initializer)) {
        const key = (n.propertyName ?? n.name) as ts.Node;
        if (ts.isIdentifier(key)) {
          const prop = checker.getPropertyOfType(checker.getTypeAtLocation(n.parent.parent.initializer!), key.text);
          const d = unimplemented(prop);
          if (d !== null) report(key, key.text, d);
        }
      }
      ts.forEachChild(n, (c) => {
        stack.push(c);
        return undefined;
      });
    }
  }
  return out;
}
