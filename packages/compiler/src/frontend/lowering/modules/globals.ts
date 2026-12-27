/* collectGlobals: registering each file's module-scope bindings as module globals.
 * The dispatcher walks the top-level statements and keeps each arm's guard in
 * order; the collectors live in siblings: globals-exports.ts (`export default`,
 * CommonJS exports), globals-import-alias.ts (`import x = N.y` snapshots),
 * globals-storageless.ts (declarations with no storage) and globals-bindings.ts
 * (the per-name dynamic and typed globals). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, isRequireStatement } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { stdlibGlobalAliasDecl } from "../surfaces/provenance.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import { collectExpandoMembers } from "../lower-expando.js";
import { stopIfRefused } from "../own-module-types.js";
import { noteFinalRefusal } from "../final-refusal.js";
import { deferJsCollectionDiags, collectNestedVarGlobals } from "./var-globals.js";
import { collectDefaultExportGlobal, collectCjsExportGlobals } from "./globals-exports.js";
import { collectImportAliasGlobal } from "./globals-import-alias.js";
import { collectStoragelessDecl } from "./globals-storageless.js";
import { collectJsDynBindingGlobal, collectTypedBindingGlobal } from "./globals-bindings.js";

export function collectGlobals(L: Lowerer, sf: ts.SourceFile, topStmts: ts.Statement[]): void {
    // Segment-tagged so mangled names can't collide across files (user
    // identifiers cannot contain '.'): entry globals "e.<name>", others
    // "m<i>.<name>".
    const rawTag = L.fileTag.get(sf) ?? "";
    const tag = rawTag === "" ? "e." : rawTag.replace(/^%/, "");
    // Expando function members (`foo.bar = 12` anywhere in the file)
    // register their module globals first — reads inside function bodies
    // collected earlier in this pass must resolve them (lower-expando.ts).
    collectExpandoMembers(L, sf);
    for (const stmt of topStmts) {
      // `export default <expr>` (globals-exports.ts collectDefaultExportGlobal).
      if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
        collectDefaultExportGlobal(L, sf, stmt, tag);
        continue;
      }
      // CommonJS export statements in JS files (globals-exports.ts
      // collectCjsExportGlobals); other statements fall through.
      if (isJsSourceFile(sf)) {
        if (collectCjsExportGlobals(L, sf, stmt, tag)) continue;
      }
      // `import x = N.y` over a mutable binding: snapshot storage
      // (globals-import-alias.ts collectImportAliasGlobal).
      if (ts.isImportEqualsDeclaration(stmt)) {
        collectImportAliasGlobal(L, sf, stmt, tag);
        continue;
      }
      // `var` at module scope hoists across the WHOLE module body, blocks
      // included: `if (c) { var y = 1; }` at top level is a module-scoped
      // binding other functions in the file read. Non-top-level var
      // statements get their globals from the nested walk (top-level
      // statements continue into the main registration below, which also
      // owns the special forms — requires, aliases, promisify).
      if (!ts.isVariableStatement(stmt)) {
        collectNestedVarGlobals(L, sf, stmt, tag);
        continue;
      }
      // CommonJS require declarations are alias plumbing (preflight owns
      // the module edges; resolveValueSymbol routes reads through to the
      // exporter's declarations): no storage, and the statement lowers to
      // nothing. One registration DOES happen here: `const process =
      // require('node:process')` aliases the global process
      // (stdlibGlobalAliasDecl's require form) so reads through the
      // binding lower via the process surface.
      if (isRequireStatement(stmt)) {
        if (
          ts.isVariableStatement(stmt) &&
          (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0
        ) {
          for (const decl of stmt.declarationList.declarations) {
            stdlibGlobalAliasDecl(L, decl.name, decl.initializer);
          }
        }
        continue;
      }
      // `declare const __VERSION__: string` — AMBIENT: no storage exists
      // (a bundler define in the real pipeline; nothing defines it here,
      // exactly like running the source under Node). Reads lower to
      // Node's ReferenceError at the access (exprs/expr-ident.ts), and the
      // statement itself lowers to nothing.
      if (ts.getCombinedModifierFlags(stmt.declarationList.declarations[0]!) & ts.ModifierFlags.Ambient) continue;
      const list = stmt.declarationList;
      if ((list.flags & ts.NodeFlags.Using) !== 0) continue; // fenced at the statement lowering
      const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
      // `var` registers a mutable module global exactly like `let` — the
      // hoisting difference (binding exists from module entry, undefined
      // until assigned) lives in lowerFileInit's entry inits.
      const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
      // Namespace members carry their namespace path in the storage id
      // (`%g.e.A%B.x`), so `namespace A { export const x }` and a
      // top-level `const x` never collide; non-exported members add the
      // declaring block's position (block-local bindings).
      const nsPrefix = nsPathPrefix(stmt, list.declarations[0]);
      for (const decl of list.declarations) {
        // Declarations that register no global storage (trap, nullish, dead,
        // generic/rest/implicit function bindings, mixins, promisify, alias
        // plumbing): globals-storageless.ts collectStoragelessDecl.
        if (collectStoragelessDecl(L, sf, decl, isConst)) continue;
        // Destructuring declarations register EVERY bound identifier (the
        // desugar in the init function assigns the pre-registered globals,
        // exactly like plain declarations).
        for (const nameNode of boundIdentifiersOf(decl.name)) {
          const diagsBefore = L.diags.length;
          try {
            // JS file-scope checked-dynamic / handle bindings, and unmapped JS
            // bindings (globals-bindings.ts collectJsDynBindingGlobal).
            if (collectJsDynBindingGlobal(L, sf, decl, nameNode, tag, nsPrefix, isLet)) continue;
            // Everything else: typed storage (collectTypedBindingGlobal).
            collectTypedBindingGlobal(L, sf, decl, nameNode, tag, nsPrefix, isLet);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            // diagnostic already recorded; lowering the statement poisons
            // too — and in a JS file BOTH defer to the statement's
            // runtime fence (deferJsCollectionDiags).
            deferJsCollectionDiags(L, sf, diagsBefore);
            stopIfRefused(L, decl, diagsBefore);
            noteFinalRefusal(L, decl, diagsBefore);
          }
        }
      }
    }
  }
