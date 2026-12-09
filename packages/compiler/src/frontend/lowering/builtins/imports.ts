/* Builtin-module bindings: which identifiers are import, require or
 * destructured bindings of a supported node builtin module (and which name
 * an unsupported one, so their uses fence with the module's diagnostic). */
import { builtinModules } from "node:module";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { canonicalBuiltinModule, requireSpecOf } from "../../program.js";
import { createRequireSpecOf } from "./create-require.js";

/** Resolves an identifier to a supported builtin-module IMPORT BINDING:
   * a named import (through its alias, so `import { join as j }` matches)
   * whose declaration is an ImportSpecifier under a supported builtin
   * specifier — "fs"/"node:fs", "path"/"node:path", ... The SPECIFIER is
   * the provenance: user code can only acquire these bindings by importing
   * the module (preflight allowlists exactly these specifiers, and Node
   * itself resolves bare builtin names to the builtin — no npm shadowing),
   * and a same-named local or user function has a different symbol whose
   * declaration is not an import specifier. Returns the CANONICAL module
   * name and the EXPORTED member name (not the local alias). */
  export function builtinImportOf(L: Lowerer, ident: ts.Identifier): { module: string; member: string } | null {
    const symbol = L.checker.getSymbolAtLocation(ident);
    const decl = symbol ? L.checker.declarationsOf(symbol)[0] : undefined;
    if (!decl) return null;
    // The CommonJS twin of the named import: a destructured require
    // binding (`const { readFileSync } = require("fs")`, renames via
    // `{ readFileSync: rf }`) keys the same tables.
    if (ts.isBindingElement(decl) && decl.name !== undefined && ts.isIdentifier(decl.name)) {
      const varDecl = decl.parent.parent;
      if (
        ts.isObjectBindingPattern(decl.parent) &&
        ts.isVariableDeclaration(varDecl) &&
        varDecl.initializer !== undefined
      ) {
        const spec = requireSpecOf(varDecl.initializer);
        const module = spec !== null
          ? canonicalBuiltinModule(spec)
          // The one-hop alias twin: `const crypto = require('crypto');
          // const { createSign } = crypto;` — test/common's idiom. The
          // destructure re-binds module members under local names, so the
          // bindings key the same tables as the direct-require form.
          : builtinNamespaceDestructureModuleOf(L, varDecl);
        if (module === null) return null;
        const member = decl.propertyName && ts.isIdentifier(decl.propertyName)
          ? decl.propertyName.text
          : decl.name.text;
        return { module, member };
      }
      return null;
    }
    // The MEMBER-BINDING CommonJS twin: `const inspect =
    // require("util").inspect` binds ONE exported member under the const's
    // name. The declaration itself is alias plumbing and emits nothing
    // (builtinMemberRequireDecl — lowerVarDecl and collectGlobals both
    // skip it); uses key the same tables as any named import.
    if (
      ts.isVariableDeclaration(decl) &&
      ts.isIdentifier(decl.name) &&
      decl.initializer !== undefined &&
      ts.isPropertyAccessExpression(decl.initializer) &&
      !decl.initializer.questionDotToken
    ) {
      const spec = requireSpecOf(decl.initializer.expression);
      const module = spec !== null ? canonicalBuiltinModule(spec) : null;
      if (module === null) return null;
      return { module, member: decl.initializer.name.text };
    }
    if (!ts.isImportSpecifier(decl) && !ts.isExportSpecifier(decl)) return null;
    if (ts.isImportSpecifier(decl)) {
      const importDecl = decl.parent.parent.parent;
      if (!ts.isImportDeclaration(importDecl) || !ts.isStringLiteral(importDecl.moduleSpecifier)) {
        return null;
      }
      const module = canonicalBuiltinModule(importDecl.moduleSpecifier.text);
      if (module !== null) return { module, member: decl.propertyName?.text ?? decl.name.text };
    }
    // The RE-EXPORT FACADE hop: a binding acquired through a user module
    // that re-exports a builtin (`import { ok } from "./assert-facade.js"`
    // over `export { ok } from "node:assert"` — the formatter idiom's
    // universal/assert idiom; the namespace-member spelling resolves to
    // the facade's ExportSpecifier the same way). The specifier here is a
    // user module, so provenance comes from the ALIAS CHAIN instead: the
    // checker's ultimate target declaration lives inside the builtin's
    // ambient `declare module "<name>"` in a declaration file — the same
    // home a direct import of the builtin resolves to, so the binding
    // keys the same tables under the builtin's own member name.
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
      const target = L.checker.getAliasedSymbol(symbol);
      const tdecl = L.checker.declarationsOf(target)[0];
      if (tdecl !== undefined && tdecl.getSourceFile().isDeclarationFile) {
        for (let p: ts.Node | undefined = tdecl.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
          if (ts.isModuleDeclaration(p) && ts.isStringLiteral(p.name)) {
            const module = canonicalBuiltinModule(p.name.text);
            if (module !== null) return { module, member: target.name };
            break;
          }
        }
      }
    }
    return null;
  }

/** True for `const <name> = require("<builtin>").<member>` — the
   * member-binding require import builtinImportOf resolves. Both
   * declaration walks (lowerVarDecl, collectGlobals) skip these: like a
   * named import, the binding is alias plumbing with no storage — call
   * sites lower through the module tables, value uses fence per site. */
  export function builtinMemberRequireDecl(nameNode: ts.Node, init: ts.Expression | undefined): boolean {
    if (!ts.isIdentifier(nameNode) || !init) return false;
    if (!ts.isPropertyAccessExpression(init) || init.questionDotToken) return false;
    const spec = requireSpecOf(init.expression);
    return spec !== null && canonicalBuiltinModule(spec) !== null;
  }

/** The supported builtin module when `decl` destructures a builtin
   * NAMESPACE binding (`const crypto = require('crypto'); const {
   * createSign, sign: mySign } = crypto;` — test/common/crypto.js's
   * idiom; the `import * as ns` form rides the same resolution). Pure
   * alias plumbing: the bindings key the same tables as named imports
   * (builtinImportOf's alias hop), so no storage and no statement exist —
   * both declaration walks skip by this test. Plain identifier elements
   * and renames only: a rest element needs the namespace VALUE and a
   * default needs a missing-member probe — those keep the existing
   * namespace-as-value fence. The direct-require initializer answers null
   * here (its own arm already resolves it). */
  export function builtinNamespaceDestructureModuleOf(L: Lowerer, decl: ts.VariableDeclaration): string | null {
    if (decl.name === undefined || !ts.isObjectBindingPattern(decl.name) || decl.initializer === undefined) return null;
    // `const { join } = require("node:path")` through a createRequire
    // binding: the call IS the namespace — same table keying.
    let module: string | null = null;
    const init = stripTypeCasts(decl.initializer);
    if (ts.isCallExpression(init)) {
      const cr = createRequireSpecOf(L, init);
      module = cr !== null && cr.spec !== null ? canonicalBuiltinModule(cr.spec) : null;
    } else if (ts.isIdentifier(init)) {
      module = L.builtinNamespaceModuleOf(init);
    }
    if (module === null) return null;
    for (const el of decl.name.elements) {
      if (el.dotDotDotToken || el.initializer !== undefined || el.name === undefined || !ts.isIdentifier(el.name)) return null;
      if (el.propertyName !== undefined && !ts.isIdentifier(el.propertyName)) return null;
    }
    return module;
  }

/* ── node:module — createRequire's static erasure ─────────────────────
 * The config/version-reading pattern real CLIs ship:
 *   import { createRequire } from "node:module";
 *   const require = createRequire(import.meta.url);
 *   const pkg = require("../package.json");
 * A compiled program's module graph is fixed at build time, so the
 * indirection ERASES where the required specifier is a static string
 * literal naming something the compiler already handles: a builtin (the
 * binding is a namespace import in const clothing), a relative .json
 * document (the file bakes and parses like JSON.parse of its text), or
 * an installed npm package (the island's require-condition entry under
 * --dynamic). Dynamic specifiers and other targets fence by name. */

/** Strips the type-only wrappers the require pattern rides in typed
   * code (`require("node:os") as typeof import("node:os")` — the
   * fallback declarations answer `unknown`, so the cast IS the idiom),
   * plus parens, legacy assertions, and non-null suffixes. */
  export function stripTypeCasts(e: ts.Expression): ts.Expression {
    let cur = e;
    while (
      ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) ||
      ts.isTypeAssertion(cur) || ts.isNonNullExpression(cur)
    ) {
      cur = cur.expression;
    }
    return cur;
  }

/** The module specifier when `ident` is an import binding (named,
   * default, or namespace) from a node BUILTIN module with no scriptc
   * support — "child_process", "net", ... — or null. The coverage story's
   * use-site half: preflight fenced the import line; statements using the
   * binding poison with the same module-naming diagnostic. */
  export function fencedBuiltinImportOf(L: Lowerer, ident: ts.Identifier): string | null {
    const symbol = L.checker.getSymbolAtLocation(ident);
    const decl = symbol ? L.checker.declarationsOf(symbol)[0] : undefined;
    if (!decl) return null;
    // The CommonJS twins: `const x = require("net")` and
    // `const { createServer } = require("net")` — the require statement
    // was fenced at preflight; uses of the bindings poison with the same
    // module name.
    {
      const varDecl = ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent)
        ? decl.parent.parent
        : decl;
      if (ts.isVariableDeclaration(varDecl) && varDecl.initializer !== undefined) {
        const spec = requireSpecOf(varDecl.initializer);
        if (spec !== null) {
          const isBuiltin = spec.startsWith("node:") || builtinModules.includes(spec);
          return isBuiltin && canonicalBuiltinModule(spec) === null ? spec : null;
        }
      }
    }
    let importDecl: ts.Node;
    if (ts.isImportSpecifier(decl)) importDecl = decl.parent.parent.parent;
    else if (ts.isNamespaceImport(decl)) importDecl = decl.parent.parent;
    else if (ts.isImportClause(decl)) importDecl = decl.parent;
    else return null;
    if (!ts.isImportDeclaration(importDecl) || !ts.isStringLiteral(importDecl.moduleSpecifier)) {
      return null;
    }
    const spec = importDecl.moduleSpecifier.text;
    const isBuiltin = spec.startsWith("node:") || builtinModules.includes(spec);
    if (!isBuiltin || canonicalBuiltinModule(spec) !== null) return null;
    return spec;
  }
