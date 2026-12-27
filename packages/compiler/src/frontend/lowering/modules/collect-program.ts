/* The program-collection pass: signatures, class shapes (bases before
 * subclasses) and file-scope globals, over the whole program. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { constantsRegistered } from "../own-module-types.js";
import type { FileParts } from "./files.js";

/** Every program class declaration in module order, except that a class
   * whose `extends` names another program class declared LATER (an import
   * cycle evaluates the subclass's module first) moves after its base —
   * a shape collects against its base's. Outside cycles bases already come
   * first (a base's module evaluates before its importers), so the order
   * is unchanged there. */
  function baseFirstClassOrder(L: Lowerer, parts: FileParts[]): ts.ClassDeclaration[] {
    const all = parts.flatMap((fp) => fp.classDecls);
    const known = new Set(all);
    const state = new Map<ts.ClassDeclaration, "visiting" | "done">();
    const out: ts.ClassDeclaration[] = [];
    const visit = (decl: ts.ClassDeclaration): void => {
      if (state.has(decl)) return;
      state.set(decl, "visiting");
      for (const h of decl.heritageClauses ?? []) {
        if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
        for (const t of h.types) {
          const e = t.expression;
          if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) continue;
          let sym = L.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(e) ? e.name : e);
          if (sym !== undefined && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
          for (const d of sym !== undefined ? L.checker.declarationsOf(sym) : []) {
            if (ts.isClassDeclaration(d) && known.has(d)) visit(d);
          }
        }
      }
      state.set(decl, "done");
      out.push(decl);
    };
    for (const decl of all) visit(decl);
    return out;
  }

/** Collect pass over the WHOLE program: signatures, class shapes, and
   * file-scope globals visible everywhere → hoisting, mutual recursion, and
   * cross-module references fall out for free. Runs in both passes —
   * signatures are cheap and calls resolve against them; only BODY lowering
   * is reachability-gated. */
  export function collectProgram(L: Lowerer, parts: FileParts[]): void {
    L.collecting = true;
    try {
      for (const decl of baseFirstClassOrder(L, parts)) L.collectClassShape(decl);
      for (const fp of parts) for (const decl of fp.fnDecls) L.collectSignature(decl);
    } finally {
      L.collecting = false;
    }
    // Globals are top-level (always reachable), so their collection reports
    // eagerly — including deferred-class flushes their types trigger. The
    // coverage remainder still needs the registrations but the emit pass
    // already reported the diagnostics; discard the duplicates.
    if (L.remainder) {
      L.diagSink = [];
      try {
        for (const fp of parts) L.collectGlobals(fp.sf, fp.topStmts);
        L.collectNpmImports(parts);
        L.collectJsonImports(parts);
      } finally {
        L.diagSink = null;
      }
    } else {
      for (const fp of parts) L.collectGlobals(fp.sf, fp.topStmts);
      L.collectNpmImports(parts);
      L.collectJsonImports(parts);
    }
    constantsRegistered(L);
  }
