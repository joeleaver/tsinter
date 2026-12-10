/* The npm package boundary fences for node_modules-declared symbols: the
 * package a type or symbol is declared by, and the static build's
 * chokepoint for member reads and method calls on one. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { npmDeclaredOnlyDiag, requiresDynamicPackageDiag } from "../../../diagnostics/registry/dynamic.js";
import { isDtsMirrorPath } from "../../npm-static.js";
import { locOf, npmPackageNameOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";

/** The npm package a type is declared by ("commander", "@scope/pkg"),
   * or null when the type isn't package-declared. Union parts are searched
   * too: `string | Command` fails mapping as a whole, but the blame (and
   * the --dynamic attribution) belongs to the package-declared part. */
  export function npmPackageOf(L: Lowerer, type: ts.Type): string | null {
    const pkg = L.npmPackageOfSymbol(type.getAliasSymbol() ?? type.getSymbol());
    if (pkg) return pkg;
    if (type.isUnionType()) {
      for (const part of type.getTypes()) {
        const partPkg = L.npmPackageOf(part);
        if (partPkg) return partPkg;
      }
    }
    return null;
  }

/** The npm chokepoint for member reads and method calls in a STATIC
   * build: a receiver whose type (or member whose symbol) a package's
   * .d.ts declares means the operation runs in the embedded engine —
   * attribute the site to the package instead of the generic property/
   * method rejection. No-op under --dynamic (the island paths claimed
   * these) and for non-package receivers, so callers' fallbacks apply. */
  export function npmMemberFence(L: Lowerer, access: ts.PropertyAccessExpression): void {
    if (L.engine) return;
    // SEMANTICS.md S133: a member still answering its mirrored declaration
    // has no JS counterpart (dts-bridge.ts maps every one it can find).
    {
      const memberSym = L.checker.getSymbolAtLocation(access.name);
      const memberDecl = memberSym ? L.checker.declarationsOf(memberSym)[0] : undefined;
      if (memberDecl !== undefined && isDtsMirrorPath(memberDecl.getSourceFile().fileName) && !ts.isPropertySignature(memberDecl) && memberDecl.kind !== ts.SyntaxKind.MethodSignature) {
        L.pushDiag(npmDeclaredOnlyDiag(npmPackageNameOf(memberDecl.getSourceFile().fileName) ?? "the", access.name.text, locOf(access)));
        throw new PoisonError();
      }
    }
    const pkg =
      L.npmPackageOf(L.typeOf(access.expression)) ??
      L.npmPackageOfSymbol(L.checker.getSymbolAtLocation(access.name));
    if (!pkg) return;
    // SEMANTICS.md S133: under a declared-surface view the package's JS is
    // compiled — a member still answering its declaration has no JS
    // counterpart (dts-bridge.ts maps every one it can find).
    const memberSym = L.checker.getSymbolAtLocation(access.name);
    const memberDecl = memberSym ? L.checker.declarationsOf(memberSym)[0] : undefined;
    if (memberDecl !== undefined && isDtsMirrorPath(memberDecl.getSourceFile().fileName)) {
      L.pushDiag(npmDeclaredOnlyDiag(pkg, access.name.text, locOf(access)));
      throw new PoisonError();
    }
    L.pushDiag(requiresDynamicPackageDiag(pkg, locOf(access)));
    throw new PoisonError();
  }

/** The npm package a SYMBOL is declared by, or null. The symbol half of
   * npmPackageOf, also asked directly for import-alias bindings (whose
   * aliased symbol is the package's export). */
  export function npmPackageOfSymbol(L: Lowerer, sym: ts.Symbol | undefined): string | null {
    const decls = sym ? L.checker.declarationsOf(sym) : undefined;
    if (!decls || decls.length === 0) return null;
    if (!decls.every((d) => L.isNpmFile(d.getSourceFile()))) return null;
    // SEMANTICS.md S133: a TYPE the declared surface spells (a callback's
    // function type, an options interface) is just a type — its values are
    // the program's or the compiled package's own, never engine values.
    if (decls.every((d) => isDtsMirrorPath(d.getSourceFile().fileName) && !ts.isClassDeclaration(d) && !ts.isFunctionDeclaration(d) && !ts.isVariableDeclaration(d) && !ts.isMethodDeclaration(d) && !ts.isPropertyDeclaration(d))) return null;
    return npmPackageNameOf(decls[0]!.getSourceFile().fileName);
  }
