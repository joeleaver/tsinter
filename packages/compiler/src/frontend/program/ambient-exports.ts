/* Node's link-time check of named imports of ambient-only exports.
 *
 * `export declare const ek: number;` (or an exported `declare function`,
 * `declare class`, `declare enum`, `declare namespace`) defines nothing:
 * Node's type stripping erases the whole statement, so the module does not
 * export `ek` at all. A named import or re-export of it (`import { ek } from
 * "./a.ts"`) therefore fails Node's instantiate phase with V8's SyntaxError
 * "The requested module './a.ts' does not provide an export named 'ek'",
 * before any module evaluates. The checker binds the import happily, and the
 * lowering would answer it as the ambient global (ambient-globals.ts), so
 * the link check (cjs-link-check.ts) asks this module first and reproduces
 * Node's startup crash instead. A member read through a namespace import
 * (`ns.ek`) is Node's `undefined`, refused by name (ambientOnlyNamespaceReads). */

import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic, unsupportedDiag } from "../../diagnostics/diagnostic.js";
import { nsZeroRuntime } from "../lowering/lower-namespaces.js";
import { isNodeEsmFile7, locOf7 } from "./module-forms.js";

/** Is `dep` an ES module the program's own TypeScript source defines (the
 * files whose exports Node sees after type stripping)? */
export function isStrippedEsmSource(dep: ts.SourceFile): boolean {
  return !dep.isDeclarationFile && /\.(ts|mts|tsx)$/.test(dep.fileName) && isNodeEsmFile7(dep);
}

function isAmbientDecl(d: ts.Node): boolean {
  return (ts.getCombinedModifierFlags(d as ts.Declaration) & ts.ModifierFlags.Ambient) !== 0 || (d.flags & ts.NodeFlags.Ambient) !== 0;
}

/** True when `sym` (an export, aliases resolved) has value declarations and
 * every one is ambient in program source: the export Node's type stripping
 * erases. Type-only declarations (interfaces, aliases, and a non-ambient
 * namespace whose body is only types, which Node's transform emits nothing
 * for) are skipped: `export declare const ek` merged with
 * `export namespace ek { export type T = number }` is still ambient-only. */
function ambientOnly(checker: ts.TypeChecker, sym: ts.Symbol | undefined): boolean {
  if (sym === undefined) return false;
  if (sym.flags & ts.SymbolFlags.Alias) sym = checker.rawGetAliasedSymbol(sym);
  let sawValue = false;
  for (const d of checker.rawDeclarationsOf(sym)) {
    if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) continue;
    if (ts.isModuleDeclaration(d) && !isAmbientDecl(d) && nsZeroRuntime(d)) continue;
    if (d.getSourceFile().isDeclarationFile || !isAmbientDecl(d)) return false;
    sawValue = true;
  }
  return sawValue;
}

/** True when the import or re-export element `el` names an ambient-only
 * export. An import's local name is the alias; a re-export's exported name
 * (`export { ek as e2 } from`) is too: either resolves to the target. */
export function namesAmbientOnlyExport(checker: ts.TypeChecker, el: ts.ImportSpecifier | ts.ExportSpecifier): boolean {
  return ambientOnly(checker, checker.getSymbolAtLocation(el.name));
}

/** The member reads `ns.ek` of a namespace import (`import * as ns`) of a
 * program ES module, where `ek` is an ambient-only export: Node's namespace
 * object has no such member and the read answers `undefined`, which the
 * declared type cannot carry, so each such read refuses by name (rather
 * than read the ambient global the declaration names). */
export function ambientOnlyNamespaceReads(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): ScrDiagnostic[] {
  const out: ScrDiagnostic[] = [];
  const isNamespaceOfStrippedEsm = (id: ts.Identifier): string | null => {
    const sym = checker.getSymbolAtLocation(id);
    if (sym === undefined || !(sym.flags & ts.SymbolFlags.Alias)) return null;
    const imp = checker.rawDeclarationsOf(sym).find(ts.isNamespaceImport);
    if (imp === undefined) return null;
    const importDecl = imp.parent.parent;
    if (!ts.isImportDeclaration(importDecl)) return null;
    const spec = importDecl.moduleSpecifier;
    const target = checker.rawDeclarationsOf(checker.rawGetAliasedSymbol(sym)).find(ts.isSourceFile);
    return target !== undefined && isStrippedEsmSource(target) && ts.isStringLiteral(spec) ? spec.text : null;
  };
  for (const sf of files) {
    const stack: ts.Node[] = [sf];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && ts.isIdentifier(n.name)) {
        const spec = isNamespaceOfStrippedEsm(n.expression);
        if (spec !== null && ambientOnly(checker, checker.getSymbolAtLocation(n.name))) {
          out.push(
            unsupportedDiag(
              "SC1090",
              locOf7(n.name),
              `reading '${n.name.text}' through the namespace of '${spec}', whose only declaration of it is ambient (type stripping erases it, so the module does not export it and Node reads undefined)`,
            ),
          );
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
