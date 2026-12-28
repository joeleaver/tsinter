/* What a program module exports when it runs, asked of its source: the walk V8
 * does to link an import (ResolveExport).
 *
 * The checker cannot be asked where a `declare module "x"` block types an
 * import: its symbol is the block's, and one that a block in a .ts file
 * declares looks erased, although the file "x" leads to may export the name
 * (GH #1230).
 *
 * The answer takes an error back, so it is yes only where the name links for
 * certain. What is known of a module depends on its kind:
 *   - TypeScript and JavaScript ES modules: their source, as type stripping
 *     leaves it (strip-model.ts; it takes nothing from JavaScript);
 *   - CommonJS JavaScript and JSON: the names Node's lexer sees, and `default`;
 *   - a Node builtin: the names of its module object, and `default`;
 *   - anything else (a declaration file whose JavaScript is not in the program,
 *     a package, a block no file implements, a .cts file): nothing. No type is
 *     taken for a value here: a declaration can name what its module lacks.
 * A name such a module may have is "unsure". Beside an `export *` from it, a
 * name another `export *` finds is unsure too: two that find different
 * bindings are V8's error. A name the module itself exports is not, as it
 * hides those. */
import { createRequire, isBuiltin } from "node:module";
import * as ts from "../ts7/adapter.js";
import { isJsSourceFileName } from "../shared.js";
import { isCjsJsFile7, isNodeEsmFile7 } from "./module-forms.js";
import { declLeavesBinding, isStrippedEsmSource, statementBindings } from "./strip-model.js";

/** The binding an import of a name reads: the module that has it (a builtin by
 * its name), and the name there. */
interface Binding {
  readonly module: ts.SourceFile | string;
  readonly name: string;
}
/** Null: the module has no such export. "unsure": it may have, or V8 refuses
 * the name as ambiguous. */
type Found = Binding | "unsure" | null;

export interface Modules {
  /** The program's file that a specifier in `from` loads; null for a builtin, a
   * package, and a file that is not in the program. */
  readonly follow: (from: ts.SourceFile, spec: string) => ts.SourceFile | null;
  /** Does Node's facade of a CommonJS or JSON file have the name? */
  readonly facadeHas: (file: ts.SourceFile, name: string) => boolean;
}

/** Is it certain that `import { name } from "spec"` in `from` links? */
export function linksForCertain(from: ts.SourceFile, spec: ts.Expression, name: string, modules: Modules): boolean {
  const asked = new Map<ts.SourceFile, Set<string>>();

  /** What `wanted` is of the module that `spec` names in `at`. */
  const requested = (at: ts.SourceFile, spec: ts.Expression | undefined, wanted: string): Found => {
    if (spec === undefined || !ts.isStringLiteral(spec)) return "unsure";
    const target = modules.follow(at, spec.text);
    if (target === null) {
      const names = builtinNames(spec.text);
      if (names === null) return "unsure";
      return names.has(wanted) ? { module: spec.text.replace(/^node:/, ""), name: wanted } : null;
    }
    if (target.isDeclarationFile) return "unsure";
    if (isStrippedEsmSource(target) || (isJsSourceFileName(target.fileName) && isNodeEsmFile7(target))) return resolve(target, wanted);
    if (isCjsJsFile7(target) || target.fileName.endsWith(".json")) return modules.facadeHas(target, wanted) ? { module: target, name: wanted } : null;
    return "unsure";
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
          if (clause.name.text === wanted) return { module: sf, name: wanted };
        } else {
          const el = clause.elements.find((e) => !e.isTypeOnly && e.name.text === wanted);
          if (el === undefined) continue;
          const of = (el.propertyName ?? el.name).text;
          return stmt.moduleSpecifier !== undefined ? requested(sf, stmt.moduleSpecifier, of) : local(sf, of);
        }
      } else if (ts.isExportAssignment(stmt)) {
        if (wanted === "default") return stmt.isExportEquals || !namesValue(sf, stmt.expression) ? "unsure" : { module: sf, name: wanted };
      } else {
        const own = exported(stmt, wanted);
        if (own !== "no") return own === "unsure" ? own : { module: sf, name: wanted };
      }
    }
    // `export *` passes on every name but the default.
    if (wanted === "default") return null;
    let found: Binding | null = null;
    for (const star of stars) {
      const next = requested(sf, star.moduleSpecifier, wanted);
      if (next === "unsure") return next;
      if (next === null) continue;
      if (found !== null && (found.module !== next.module || found.name !== next.name)) return "unsure";
      found = next;
    }
    return found;
  };

  /** The top-level binding `of` of `sf`: its own, or one it imports. */
  const local = (sf: ts.SourceFile, of: string): Found => {
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt)) {
        const own = binds(stmt, of);
        if (own !== "no") return own === "unsure" ? own : { module: sf, name: of };
        continue;
      }
      const clause = stmt.importClause;
      if (clause === undefined || !declLeavesBinding(clause)) continue;
      if (clause.name?.text === of) return requested(sf, stmt.moduleSpecifier, "default");
      const names = clause.namedBindings;
      if (names === undefined) continue;
      if (ts.isNamespaceImport(names)) {
        if (names.name.text === of) return { module: sf, name: of };
        continue;
      }
      const el = names.elements.find((e) => e.name.text === of && declLeavesBinding(e));
      if (el !== undefined) return requested(sf, stmt.moduleSpecifier, (el.propertyName ?? el.name).text);
    }
    return null;
  };

  const found = requested(from, spec, name);
  return found !== null && found !== "unsure";
}

/** The names `import { … }` finds in a Node builtin, or null for another
 * module and for one this Node does not load. */
function builtinNames(spec: string): ReadonlySet<string> | null {
  if (!isBuiltin(spec)) return null;
  try {
    return new Set([...Object.keys(createRequire(import.meta.url)(spec) as object), "default"]);
  } catch {
    return null;
  }
}

/** Is `e`, a default export, a value for certain? The loader drops one that
 * only names a type; a name that `sf` does not declare itself is not followed. */
function namesValue(sf: ts.SourceFile, e: ts.Expression): boolean {
  return !ts.isIdentifier(e) || sf.statements.some((stmt) => binds(stmt, e.text) === "yes");
}

/** Does `stmt` itself bind `name`? "unsure" for `import name = N.y`, which may
 * name a type. */
function binds(stmt: ts.Statement, name: string): "yes" | "no" | "unsure" {
  if (ts.isImportEqualsDeclaration(stmt)) return stmt.name.text === name && !stmt.isTypeOnly ? "unsure" : "no";
  const names = new Set<string>();
  statementBindings(stmt, names);
  return names.has(name) ? "yes" : "no";
}

/** Is `stmt` a declaration that exports a binding as `name`? */
function exported(stmt: ts.Statement, name: string): "yes" | "no" | "unsure" {
  const modifiers = ts.canHaveModifiers(stmt) ? (ts.getModifiers(stmt) ?? []) : [];
  if (!modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return "no";
  if (modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return name === "default" && declLeavesBinding(stmt) ? "yes" : "no";
  return binds(stmt, name);
}
