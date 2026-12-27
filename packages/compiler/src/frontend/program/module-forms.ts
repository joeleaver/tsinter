/* Syntactic facts about a module: its require() forms, the kind Node loads it as,
 * and the type-only statements Node never sees. */

import * as ts from "../ts7/adapter.js";
import { nodePackageTypeOf } from "../node-conditions.js";
import { isJsSourceFileName } from "../shared.js";

/** The specifier of a `require("...")` call: the callee is the bare
 * identifier `require` and the single argument a string literal. The one
 * recognizer preflight edges, global collection, and statement lowering
 * share — anything require-shaped it does NOT match (computed specifiers,
 * extra arguments) is not a module edge and fences at its use site. */
export function requireSpecOf7(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  if (!ts.isIdentifier(node.expression) || node.expression.text !== "require") return null;
  if (node.arguments.length !== 1) return null;
  const arg = node.arguments[0]!;
  return ts.isStringLiteral(arg) ? arg.text : null;
}

/** True for statements that are CommonJS require IMPORTS at a module's top
 * level: `const x = require("s")` / `const { a, b } = require("s")`
 * (every declarator a require), and the bare side-effect `require("s");`.
 * These lower to NOTHING — the bindings are alias plumbing (tsc models
 * them as import aliases) and the module edge lives in the order walk. */
export function isRequireStatement7(stmt: ts.Statement): boolean {
  if (ts.isExpressionStatement(stmt)) return requireSpecOf7(stmt.expression) !== null;
  if (!ts.isVariableStatement(stmt)) return false;
  const decls = stmt.declarationList.declarations;
  return decls.length > 0 && decls.every((d) => d.initializer !== undefined && requireSpecOf7(d.initializer) !== null);
}

/** The require() occurrences of one top-level statement: the declaration
 * forms and the bare side-effect call. Empty for everything else. */
export function requiresOf7(
  stmt: ts.Statement,
): { spec: string; node: ts.Node; decl: ts.VariableDeclaration | null }[] {
  if (ts.isExpressionStatement(stmt)) {
    const spec = requireSpecOf7(stmt.expression);
    return spec !== null ? [{ spec, node: stmt.expression, decl: null }] : [];
  }
  if (!ts.isVariableStatement(stmt)) return [];
  const out: { spec: string; node: ts.Node; decl: ts.VariableDeclaration | null }[] = [];
  for (const decl of stmt.declarationList.declarations) {
    const spec = decl.initializer !== undefined ? requireSpecOf7(decl.initializer) : null;
    if (spec !== null) out.push({ spec, node: decl, decl });
  }
  return out;
}

/** Bare `require("...")` EXPRESSION STATEMENTS anywhere below the top
 * level of a file — inside top-level ifs/blocks/loops and inside function
 * bodies (the lazy-require idiom). No bindings, pure side-effect loads. */
export function nestedBareRequiresOf7(sf: ts.SourceFile): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  // Iterative walk (walkPreorder): this sweep sees every JS file whole,
  // including pathologically deep expression chains that must live to be
  // fenced by name, not crash a recursive visit.
  ts.walkPreorder(sf, (n) => {
    if (
      ts.isExpressionStatement(n) &&
      !ts.isSourceFile(n.parent) &&
      ts.isCallExpression(n.expression) &&
      requireSpecOf7(n.expression) !== null
    ) {
      out.push(n.expression);
    }
  });
  return out;
}

const packageTypeBySf = new WeakMap<ts.SourceFile, ReturnType<typeof nodePackageTypeOf>>();

/** True when Node would treat this file as an ES MODULE (never defining
 * require/__dirname there): .mjs always, .cjs never, and .js/.ts by the
 * nearest package.json "type", then syntactic module detection when the
 * scope names none (board #281; 5.9.3's bundler mode set
 * impliedNodeFormat only for the mjs/cjs families, and 7's client
 * SourceFile has no impliedNodeFormat at all). */
export function isNodeEsmFile7(sf: ts.SourceFile): boolean {
  if (sf.fileName.endsWith(".cjs") || sf.fileName.endsWith(".cts")) return false;
  if (sf.fileName.endsWith(".mjs") || sf.fileName.endsWith(".mts")) return true;
  // Board #281: Node decides a .js (and, type-stripping, a .ts) file by
  // its nearest package.json "type" FIRST — "module" loads it as ESM even
  // with no import/export, "commonjs" as CommonJS — and only an ambiguous
  // scope falls to syntax detection.
  if (!sf.isDeclarationFile && /\.(js|ts)$/.test(sf.fileName)) {
    // Per SourceFile (a program's own objects): the lowering asks often,
    // and the answer reads package.json files up the tree.
    let type = packageTypeBySf.get(sf);
    if (type === undefined) {
      type = nodePackageTypeOf(sf.fileName);
      packageTypeBySf.set(sf, type);
    }
    if (type === "module") return true;
    if (type === "commonjs") return false;
  }
  return ts.isExternalModule(sf);
}

/** A JavaScript source file Node treats as CommonJS (not an ES module):
 * ESM namespace/default machinery must not claim it — its export surface
 * is module.exports, read through the CJS interop paths and their own
 * fences. */
export function isCjsJsFile7(sf: ts.SourceFile): boolean {
  return isJsSourceFileName(sf.fileName) && !isNodeEsmFile7(sf);
}

/** The exported spelling of isCjsJsFile7 (the lowering's gate for
 * module.exports surfaces — `ts.isExternalModule` is NOT the CJS test:
 * tsgo marks CJS files with export assignments as external modules). */
export function isCjsJsFile(sf: ts.SourceFile): boolean {
  return isCjsJsFile7(sf);
}

export function locOf7(node: ts.Node): { file: string; start: number; end: number } {
  const sf = node.getSourceFile();
  return { file: sf.fileName, start: node.getStart(sf), end: node.getEnd() };
}

/** True for JavaScript source files (.js/.mjs/.cjs) — the files whose
 * types come entirely from inference (checkJs + JSDoc) and whose classes
 * declare fields by constructor assignment. */
export function isJsSourceFile(sf: ts.SourceFile): boolean {
  return isJsSourceFileName(sf.fileName);
}

/** Does the program hold a JavaScript file: one it compiles (its own, or
 * an npm package's; `moduleOrder` has those), or one only an `import()`
 * names? */
export function programHasJsFile(program: ts.Program, moduleOrder: readonly ts.SourceFile[]): boolean {
  const isJs = (sf: ts.SourceFile): boolean => !sf.isDeclarationFile && isJsSourceFile(sf);
  return moduleOrder.some(isJs) || program.getSourceFiles().some(isJs);
}

/** `import type …` declarations and named clauses whose every element is
 * `type`-qualified are ERASED by tsc at emit — Node's module graph has no
 * edge there, so module order, cycle detection, init calls, and the
 * startup-refusal probe must not count them either (zod v4's core modules
 * are "cyclic" only through `import type * as ns` namespaces — 27 phantom
 * SC1016 sites against 1 real value-level cycle; and a type-only import
 * of a module Node cannot resolve is NOT a startup crash — Node never
 * resolves it). Originated as the provenance-sources pilot's flag-gated
 * prototype (SCRIPTC_TYPE_ONLY_EDGES), promoted to always-on with the
 * full-suite differential green. Side-effect imports (no clause) stay
 * real edges. */
export function erasedTypeOnlyImport(stmt: ts.ImportDeclaration): boolean {
  const clause = stmt.importClause;
  if (clause === undefined) return false; // side-effect import: a real edge
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  return (
    clause.name === undefined &&
    clause.namedBindings !== undefined &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((e) => e.isTypeOnly)
  );
}

/** The re-export twin: `export { type X } from "./m"` with every element
 * `type`-qualified erases at emit exactly like `export type { X } from`
 * (which stmt.isTypeOnly already covers) — no module edge. */
export function erasedTypeOnlyReexport(stmt: ts.ExportDeclaration): boolean {
  return (
    stmt.exportClause !== undefined &&
    ts.isNamedExports(stmt.exportClause) &&
    stmt.exportClause.elements.length > 0 &&
    stmt.exportClause.elements.every((e) => e.isTypeOnly)
  );
}

/** Every module request of `sf` that Node makes when the code runs, by its
 * literal specifier: imports, re-exports, `import x = require("…")`,
 * `import("…")` and `require("…")` at any depth, the type-only ones left out. */
export function forEachRuntimeRequest(sf: ts.SourceFile, visit: (spec: ts.StringLiteralLike) => void): void {
  const add = (spec: ts.Node | undefined): void => {
    if (spec !== undefined && ts.isStringLiteralLike(spec)) visit(spec);
  };
  ts.walkPreorder(sf, (n) => {
    if (ts.isImportDeclaration(n)) {
      if (!erasedTypeOnlyImport(n)) add(n.moduleSpecifier);
      return "skip";
    }
    if (ts.isExportDeclaration(n)) {
      if (!n.isTypeOnly && !erasedTypeOnlyReexport(n)) add(n.moduleSpecifier);
      return "skip";
    }
    if (ts.isImportEqualsDeclaration(n)) {
      if (!n.isTypeOnly && ts.isExternalModuleReference(n.moduleReference)) add(n.moduleReference.expression);
      return "skip";
    }
    if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || requireSpecOf7(n) !== null)) add(n.arguments[0]);
    return undefined;
  });
}
