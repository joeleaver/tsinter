/* The objects the language itself fills with the program's declarations,
 * by name (what may stand behind a member name, program.ts): the global
 * object holds a script's top-level functions and `var`s, and a module's
 * namespace object holds its exports. A member call on either reaches the
 * function stored under the name it spells (`f(globalThis)` or `f(ns)`
 * where `f(o: M)` calls `o.m()`).
 *
 * The global object is reachable in too many ways to follow (`globalThis`,
 * `this` in sloppy code, the library's own references), so a script's
 * globals always count. A namespace object counts once it may escape as a
 * value (program.ts decides: `namespacesEscape`). */
import * as ts from "../ts7/adapter.js";
import { isClassLike, isCodeFunction } from "./context.js";
import type { ProgramIndex } from "./program.js";

/** A script's functions and `var`s at its top level (in blocks too: `var`
 * is function-scoped, and a sloppy block's function declaration also binds
 * a global) are members of the global object. */
export function exposeScriptGlobals(ix: ProgramIndex, sf: ts.SourceFile): void {
  ts.walkPreorder(sf, (n) => {
    if (ts.isFunctionDeclaration(n)) {
      if (n.name !== undefined) ix.storeBinding(n.name.text, n.name);
      return "skip";
    }
    if (isCodeFunction(n) || isClassLike(n)) return "skip";
    if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.BlockScoped) === 0) {
      for (const d of n.declarations) bindings(d.name, (id) => ix.storeBinding(id.text, id));
    }
    return undefined;
  });
}

/** A module's exports are members of its namespace object, under their
 * exported names. */
export function exposeModuleExports(ix: ProgramIndex, sf: ts.SourceFile): void {
  const cx = ix.cx;
  for (const st of sf.statements) {
    const flags = ts.canHaveModifiers(st) ? ts.getCombinedModifierFlags(st) : ts.ModifierFlags.None;
    const exported = (flags & ts.ModifierFlags.Export) !== 0;
    if (ts.isFunctionDeclaration(st) && exported) {
      const u = ix.units.ofFunction(st);
      const name = (flags & ts.ModifierFlags.Default) !== 0 ? "default" : st.name?.text;
      if (u !== undefined && name !== undefined) ix.storeFunction(name, u);
    } else if (ts.isVariableStatement(st) && exported) {
      for (const d of st.declarationList.declarations) bindings(d.name, (id) => ix.storeBinding(id.text, id));
    } else if (ts.isExportAssignment(st) && st.isExportEquals !== true) {
      ix.storeValue("default", st.expression);
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      const clause = st.exportClause;
      if (clause === undefined) {
        // `export * from "m"`: a library module's functions, under its names.
        const m = st.moduleSpecifier === undefined ? undefined : cx.symbolAt(st.moduleSpecifier);
        if (m === undefined || cx.isLibrary(m)) ix.libraryModuleReexported(m);
      } else if (ts.isNamedExports(clause)) {
        for (const spec of clause.elements) {
          if (spec.isTypeOnly) continue;
          const s = cx.symbolAt(spec.propertyName ?? spec.name);
          const name = spec.name.text;
          if (s === undefined) ix.storeUnknown(name);
          else ix.storeSymbol(name, s);
        }
      }
    }
  }
}

function bindings(name: ts.BindingName, f: (id: ts.Identifier) => void): void {
  if (ts.isIdentifier(name)) {
    f(name);
    return;
  }
  for (const el of name.elements) if (ts.isBindingElement(el) && el.name !== undefined) bindings(el.name, f);
}
