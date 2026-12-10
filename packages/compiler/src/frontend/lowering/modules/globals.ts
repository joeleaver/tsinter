/* collectGlobals: registering each file's module-scope bindings as module globals. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { cjsExportAssignmentOf, cjsExportDiscardReason, isJsSourceFile, isRequireStatement } from "../../program.js";
import { DYN, IrGlobal, JSVAL, canConvertToDyn, isUnitType } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { dynFallbackType, importCallHandleType, uncheckedOverloadHandleCall } from "../binding-types.js";
import { dynArmDecl, dynArmGlobalDecl } from "../dyn-arm.js";
import { registerSpecGlobal, specGlobalTarget } from "../dyn-arm-spec.js";
import { builtinMemberRequireDecl, builtinNamespaceDestructureModuleOf } from "../builtins/imports.js";
import { createRequireBindingDecl, createRequireNamespaceDecl } from "../builtins/create-require.js";
import { isPromisifyCall } from "../builtins/exec-file.js";
import {
  bindingContextualGenericFnNodeOf,
  bindingGenericFnAliasInfoOf,
  bindingGenericFnInfoOf,
  bindingGenericFnNodeOf,
  bindingRestFnInfoOf,
  bindingRestFnNodeOf,
} from "../calls/generic-fn-bindings.js";
import { deadUnmappableBinding, nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { implicitLocalFnInfoOf, implicitLocalFnNodeOf } from "../calls/implicit-instances.js";
import { isVarDeclared } from "../stmts/hoisting.js";
import { numericIteratorSourceOf, provenanceElidedConstDecl } from "../stmts/var-statement.js";
import { streamClassAliasDecl } from "../stream/module-calls.js";
import { bindingNeverWritten, stdlibGlobalAliasDecl } from "../surfaces/provenance.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import { trapDeclRootOf } from "../namespaces/ambient-reads.js";
import { collectExpandoMembers } from "../lower-expando.js";
import { isUnitOnlyTsType, unitOnlyUnion } from "../../types/type-queries.js";
import { decoratorNodesOf, guaranteedDecorationThrow } from "../classes/decorators.js";
import { genericIfaceBindingKeepsClass } from "../classes/generics.js";
import { erasedDefaultKind } from "../erased-default-export.js";
import { isMixinFnBinding, mixinResultBindingClassOf } from "../lower-mixins.js";
import { defaultExportSymbolOf } from "./file-init.js";
import {
  topLevelBindsName,
  cjsScalarLiteral,
  untypedContainerNew,
  jsDynHoldableInitializer,
  handleArrayPreservingCall,
  jsFrozenGlobal,
} from "./global-initializers.js";
import { deferJsCollectionDiags, noteVarGlobalEntryInit, collectNestedVarGlobals } from "./var-globals.js";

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
      // `export default <expr>`: the module's `default` binding is a const
      // module global (registered under the checker's default-export
      // symbol — the symbol a default IMPORT's alias chain terminates at,
      // so importers share the storage). The init body assigns it at the
      // statement's position (lowerDefaultExport) — which IS Node's
      // semantics for expression defaults: the binding snapshots the value
      // once, when the export statement evaluates.
      //
      // ENTITY-NAME defaults (`export default x`, `export default N.a`)
      // are different: the checker binds the default symbol as an ALIAS to
      // the target, and importers resolve straight through to the target's
      // own storage — pure plumbing, like `export { x as default }`. That
      // is honest exactly when the target cannot be reassigned (consts,
      // function/class declarations — reassignment of those is fenced
      // elsewhere): Node's default binding would NOT see a later write
      // (snapshot), the alias-resolved read would (live). MUTABLE targets
      // (`export default someLet` — the visitor-keys pattern
      // reassigns the let, then default-exports it) get SNAPSHOT storage
      // instead: Node's default binding captures the value once, when the
      // export statement runs, so the default registers its own const
      // global keyed by the DEFAULT alias symbol — the `import x = N.y`
      // snapshot precedent. Importer reads stop at it through
      // resolveValueSymbol's default-snapshot walk instead of chasing the
      // alias to the live let.
      if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
        const symbol = defaultExportSymbolOf(L, sf);
        if (!symbol) continue;
        if (symbol.flags & ts.SymbolFlags.Alias) {
          const target = L.checker.getAliasedSymbol(symbol);
          const vd = L.checker.valueDeclarationOf(target);
          const mutableVar =
            vd !== undefined &&
            ts.isVariableDeclaration(vd) &&
            !vd.getSourceFile().isDeclarationFile &&
            (ts.getCombinedNodeFlags(vd) & ts.NodeFlags.Const) === 0;
          // A name type stripping leaves unbound reads the global object
          // at this statement (erased-default-export.ts): snapshot storage
          // of its own, dynamic for a type-only name.
          const erased = erasedDefaultKind(L, stmt, target);
          if (erased === "type") {
            const g: IrGlobal = { id: `%g.${tag}default`, name: "default", type: JSVAL, mutable: false };
            L.globalsBySymbol.set(symbol, g);
            L.globalsList.push(g);
            continue;
          }
          // Immutable targets: alias plumbing — importers resolve to the
          // target's storage (the alias-resolved read IS the snapshot when
          // nothing can reassign). Mutable and erased targets fall
          // through to the expression-default registration below.
          if (!mutableVar && erased === null) continue;
        }
        // A default whose expression is a decorated class expression with
        // a PROVABLY-THROWING decoration (the ambient-decorator shape):
        // evaluating the export statement throws before the binding could
        // snapshot anything, so no storage registers — the statement
        // lowering emits the throw itself (lowerDefaultExport), and no
        // importer's read can ever run (the module init unwound).
        {
          let inner: ts.Expression = stmt.expression;
          while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
          if (
            ts.isClassExpression(inner) && !isJsSourceFile(sf) &&
            inner.typeParameters === undefined &&
            (decoratorNodesOf(inner).length > 0 || inner.members.some((m) => decoratorNodesOf(m).length > 0)) &&
            guaranteedDecorationThrow(L, inner) !== null
          ) {
            continue;
          }
        }
        try {
          let tsType = L.typeOf(stmt.expression);
          // tsgo answers `any` at some export-assignment EXPRESSION
          // positions (a bare literal default) — the SYMBOL's type is the
          // declared truth and serves as the fallback.
          if (tsType.flags & ts.TypeFlags.Any) {
            const symType = L.checker.getTypeOfSymbol(symbol);
            if (!(symType.flags & ts.TypeFlags.Any)) tsType = symType;
          }
          let type = L.mapTypeOf(tsType) ?? dynFallbackType(L, stmt.expression, tsType) ?? L.badType(stmt.expression, tsType);
          // `export default undefined` — the unit-only union, like any
          // unit-only binding (`export default null` maps via mapType).
          if (type.kind === "void" && isUnitOnlyTsType(tsType)) {
            type = unitOnlyUnion(L.unions);
          }
          if (type.kind === "void") L.badType(stmt.expression, tsType);
          const g: IrGlobal = { id: `%g.${tag}default`, name: "default", type, mutable: false };
          L.globalsBySymbol.set(symbol, g);
          L.globalsList.push(g);
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
          // diagnostic already recorded; lowering the statement poisons too
        }
        continue;
      }
      // CommonJS EXPORT statements (JS files): `exports.f = <expr>` /
      // `module.exports.f = <expr>` register a module global keyed by the
      // export symbol (the symbol importer bindings alias to), assigned by
      // the statement's lowering at its source position — the `export
      // default` machinery's shape. `module.exports = { ... }` registers
      // one for each EXPRESSION-valued property; identifier/shorthand
      // properties are pure alias plumbing (resolveValueSymbol re-resolves
      // importers to the referenced declarations — no storage needed).
      if (isJsSourceFile(sf)) {
        // Statements Node would DISCARD (a replaced export object) never
        // register storage — importer reads must not bind to values Node's
        // importers never see. The statement lowering owns the diagnostic.
        const cjs = cjsExportDiscardReason(stmt) === null ? cjsExportAssignmentOf(stmt) : null;
        const registerExport = (nameNode: ts.Node, name: string, typeNode: ts.Node): void => {
          const diagsBefore = L.diags.length;
          try {
            // tsgo answers no symbol at the attachment site's NAME (no
            // expando synthesis); the module symbol's exports table still
            // names the member — the same identity use sites resolve.
            const symbol = L.checker.getSymbolAtLocation(nameNode) ?? L.cjsModuleExportSymbol(sf, name);
            if (!symbol || L.globalsBySymbol.has(symbol)) return;
            // JS exports whose strict type has no mapping take the
            // checked-dynamic fallback (implicit-any function exports —
            // common/tls's `exports.check = function (certs) {...}` —
            // keep func-ness with dyn pieces; everything else is dyn).
            const strict = L.checker.getTypeOfSymbol(symbol);
            const t = L.mapTypeOf(strict) ?? dynFallbackType(L, nameNode, strict);
            if (!t || t.kind === "void") L.badType(typeNode, strict);
            // `module.exports.Strings = Strings` naming a dyn-HOLDING
            // const (the JS file-scope object-literal identity story): the
            // export ALIASES the const's own dyn global — one storage, one
            // owner, identity by construction (a record-typed second slot
            // would either copy or mismatch the dyn value — that mismatch
            // was an ICE; a second same-named global double-released at
            // teardown). The statement's assign degenerates to a harmless
            // self-assign. Mutable (`let`) sources keep the registration
            // below: Node copies the VALUE at this statement, and separate
            // storage is exactly that copy.
            {
              let rhs: ts.Node = typeNode;
              while (ts.isParenthesizedExpression(rhs)) rhs = rhs.expression;
              if (ts.isIdentifier(rhs)) {
                const vSym = L.checker.getSymbolAtLocation(rhs);
                const vG = vSym && L.globalsBySymbol.get(vSym);
                if (vG?.type.kind === "dyn") {
                  if (!vG.mutable) {
                    L.globalsBySymbol.set(symbol, vG);
                    for (const d of L.checker.declarationsOf(symbol)) L.globalsByDeclNode.set(d, vG);
                    return;
                  }
                  // A mutable (`let`) dyn source: separate DYN storage IS
                  // Node's copy-of-the-reference at this statement (later
                  // reassignments of the let stay invisible through the
                  // export). The id must not collide with the let's own
                  // `%g.<tag><name>` global.
                  const g: IrGlobal = { id: `%g.${tag}%export.${name}`, name, type: DYN, mutable: false };
                  L.globalsBySymbol.set(symbol, g);
                  for (const d of L.checker.declarationsOf(symbol)) L.globalsByDeclNode.set(d, g);
                  L.globalsList.push(g);
                  return;
                }
              }
            }
            // The export's own storage must not take the id of a same-named
            // module-scope binding (`var count = 0; ... exports.count =
            // function () { return count; }` — two globals under one id was
            // an ICE, GH #107): a collision moves the export to its
            // `%export.` id, the mutable-source case's spelling.
            const id = topLevelBindsName(sf, name) ? `%g.${tag}%export.${name}` : `%g.${tag}${name}`;
            const g: IrGlobal = { id, name, type: t, mutable: false };
            L.globalsBySymbol.set(symbol, g);
            // Importer aliases resolve to a DISTINCT late-bound symbol with
            // the same declaration — key the node too (globalOf's fallback).
            for (const d of L.checker.declarationsOf(symbol)) L.globalsByDeclNode.set(d, g);
            L.globalsList.push(g);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            // diagnostic recorded; the statement lowering poisons too —
            // both defer to the statement's runtime fence in JS files.
            deferJsCollectionDiags(L, sf, diagsBefore);
          }
        };
        if (cjs?.kind === "member" && ts.isIdentifier(cjs.name)) {
          // `exports.C = C` naming a CLASS declaration: alias plumbing —
          // no storage (a class VALUE global would fence for
          // builtin-derived classes); importers re-resolve to the class
          // symbol (cjsMemberExportClassSymbol) and the class registry
          // applies unchanged.
          if (L.cjsMemberExportClassSymbol(cjs.expr) !== null) continue;
          registerExport(cjs.name, cjs.name.text, cjs.value);
          continue;
        }
        // `module.exports = <scalar literal>` — a single-value replacement
        // export with no declaration for requirer aliases to land on: the
        // checker's `export=` symbol declares AT this statement, so the
        // const export global registers keyed by the statement node
        // (globalOf's declaration-node fallback routes requirer reads
        // here). Identifier values register nothing — alias plumbing, like
        // identifier table entries; other value shapes fence in the
        // statement lowering.
        if (cjs?.kind === "table" && !cjs.obj) {
          let rhs = cjs.expr.right;
          while (ts.isParenthesizedExpression(rhs)) rhs = rhs.expression;
          // `module.exports = function (…) {…}` (ms's shape — the whole
          // export IS an anonymous function): a FUNC-typed const export
          // global keyed by the statement node, exactly the scalar
          // plumbing — requirer/default-import aliases resolve to the
          // checker's export= symbol, whose declaration IS this statement
          // (globalOf's node fallback), and calls ride the ordinary
          // func-value paths. The inference types the signature (JSDoc
          // included); unmappable pieces take the JS checked-dynamic
          // fallback like every JS binding.
          const fnValued = ts.isFunctionExpression(rhs) || ts.isArrowFunction(rhs);
          // `module.exports = createColors()` (picocolors' shape — the
          // export IS a computed value): the same const export global,
          // assigned at the statement; an unmappable value takes the JS
          // checked-dynamic fallback like every JS binding.
          // A module that ALSO adds members to it later (`module.exports.k
          // = v` after the replacement — picocolors' createColors expando):
          // each such member keeps its own export storage (assigned at its
          // statement, the member-export rule) and requirers' `m.k` reads
          // it (Lowerer.computedExportExpando). A later member that
          // OVERWRITES one of the value's own properties, or one not named
          // by a plain identifier, keeps the load-time fence: the value's
          // field would have to change.
          const computed =
            ts.isCallExpression(rhs) &&
            sf.statements.every((s) => {
              const other = cjsExportAssignmentOf(s);
              if (other?.kind !== "member" || s.pos < stmt.pos) return true;
              if (!ts.isIdentifier(other.name)) return false;
              const own = L.checker.getPropertiesOfType(L.typeOf(rhs)).map((p) => p.name);
              return !own.includes(other.name.text);
            });
          if (cjsScalarLiteral(rhs) || fnValued || computed) {
            const diagsBefore = L.diags.length;
            try {
              const strict = L.typeOf(rhs);
              const t = L.mapTypeOf(strict) ?? (fnValued || computed ? dynFallbackType(L, rhs, strict) : null);
              if (t && t.kind !== "void") {
                const g: IrGlobal = { id: `%g.${tag}exports`, name: "exports", type: t, mutable: false };
                L.globalsByDeclNode.set(cjs.expr, g);
                L.globalsList.push(g);
              }
            } catch (e) {
              if (!(e instanceof PoisonError)) throw e;
              deferJsCollectionDiags(L, sf, diagsBefore);
            }
          }
          continue;
        }
        if (cjs?.kind === "table" && cjs.obj) {
          for (const prop of cjs.obj.properties) {
            if (ts.isShorthandPropertyAssignment(prop)) continue; // alias plumbing
            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) continue;
            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
              registerExport(prop.name, prop.name.text, prop.initializer);
            }
            // other property forms fence in the statement lowering
          }
          continue;
        }
      }
      // `import x = N.y` where the target is a MUTABLE binding: Node's
      // transform emits `var x = N.y` — a SNAPSHOT taken when the alias
      // statement runs — so the alias gets its own const storage, keyed by
      // the alias's PRE-alias symbol (resolveValueSymbol stops at alias
      // symbols with registered storage instead of chasing them to the
      // live target). lowerImportEquals assigns it at the statement's
      // source position. Immutable targets stay pure plumbing (no storage;
      // the alias-resolved read IS the snapshot when nothing can
      // reassign), and the require/type-only forms are handled at the
      // statement lowering.
      if (ts.isImportEqualsDeclaration(stmt)) {
        if (ts.isExternalModuleReference(stmt.moduleReference) || stmt.isTypeOnly) continue;
        const aliasSym = L.checker.getSymbolAtLocation(stmt.name);
        if (!aliasSym || !(aliasSym.flags & ts.SymbolFlags.Alias) || L.globalsBySymbol.has(aliasSym)) continue;
        const target = L.checker.getAliasedSymbol(aliasSym);
        const vd = L.checker.valueDeclarationOf(target);
        const mutableVar =
          vd !== undefined &&
          ts.isVariableDeclaration(vd) &&
          !vd.getSourceFile().isDeclarationFile &&
          (ts.getCombinedNodeFlags(vd) & ts.NodeFlags.Const) === 0;
        if (!mutableVar) continue;
        const diagsBefore = L.diags.length;
        try {
          let type = L.irTypeOf(stmt.name);
          if (type.kind === "void" && isUnitOnlyTsType(L.typeOf(stmt.name))) {
            type = unitOnlyUnion(L.unions);
          }
          if (type.kind === "void") L.badType(stmt.name, L.typeOf(stmt.name));
          const g: IrGlobal = {
            id: `%g.${tag}${nsPathPrefix(stmt)}%alias.${stmt.name.text}%${stmt.getStart()}`,
            name: stmt.name.text,
            type,
            mutable: false,
          };
          L.globalsBySymbol.set(aliasSym, g);
          L.globalsList.push(g);
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
          deferJsCollectionDiags(L, sf, diagsBefore);
        }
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
      // Node's ReferenceError at the access (exprs/expr-inner.ts), and the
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
        // --provenance-sources: an elided pure-annotated dead const in a
        // fetched source module registers no global (the statement
        // lowering emits nothing by the same test — see
        // provenanceElidedConstDecl). Checked FIRST: the mixin/promisify
        // probes below would otherwise claim the call-initializer shape
        // and put its fences on the build.
        if (provenanceElidedConstDecl(L, decl)) continue;
        // A stored built-in numeric value iterator has no first-class
        // global representation. Its same-%init for-of uses are backed by
        // hidden source/cursor/done locals registered when the declaration
        // lowers; skip the unmappable iterator global here so collection
        // does not fence that statically closed protocol path.
        // Cross-function or exported uses still fence at reference sites.
        if (
          isConst &&
          ts.isIdentifier(decl.name) &&
          numericIteratorSourceOf(L, decl.initializer) !== null
        ) {
          continue;
        }
        // The trap/nullish/dead classification probes below resolve
        // symbols INSIDE the initializer, and resolution can fence (the
        // cross-block merged-namespace SC1090, resolveValueSymbol →
        // fenceCrossBlockNsRef): a fence mid-probe means the probe cannot
        // classify the declaration, not that collection dies — the
        // diagnostic is recorded, the binding falls through to ordinary
        // registration, and the statement lowering re-fences at its own
        // site (pushDiag dedupes), exactly the per-probe recovery the
        // alias/generic-fn registrations below already use.
        const classifyDiagsBefore = L.diags.length;
        const classified = (() => {
          try {
            // A TRAP declaration at file scope — the initializer's chain roots
            // at an ambient-undefined name (`declare const t: Type<string>;
            // export const out = t.pipe(...)`): Node throws the root's
            // ReferenceError evaluating the initializer, so no value ever
            // exists and no reference can ever run. No global registers; the
            // binding enters trapBindings (registered HERE, before any body
            // lowers, so hoisted-function references resolve the trap), and
            // the statement lowering emits the throw at its position.
            // Written bindings keep ordinary storage (trapDeclRootOf).
            if (trapDeclRootOf(L, decl) !== null) {
              for (const nameNode of boundIdentifiersOf(decl.name)) {
                const sym = L.checker.getSymbolAtLocation(nameNode);
                if (sym) L.trapBindings.add(sym);
              }
              return true;
            }
            // A NULLISH generic binding at file scope (`export const Mixin:
            // MixinHelperFunc = null as any`): no storage — reads know the
            // value (exprs/expr-inner.ts and calls/call-inner.ts claim them); the statement
            // lowering emits nothing by the same test.
            if (
              ts.isIdentifier(decl.name) &&
              nullishGenericBindingUnitOf(L, L.checker.getSymbolAtLocation(decl.name) ?? null) !== null
            ) {
              return true;
            }
            // A DEAD unmappable binding at file scope (`var xs2: typeof
            // Array;` — never read anywhere): no global, no statement, no
            // type fence for a value the program never consumes.
            if (
              ts.isIdentifier(decl.name) &&
              deadUnmappableBinding(L, L.checker.getSymbolAtLocation(decl.name) ?? null, decl)
            ) {
              return true;
            }
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            // A probe fenced mid-classification: JS files defer the
            // recorded diagnostics to runtime fences like every other
            // collection failure; TS keeps the eager report (the
            // statement lowering re-fences at its own site — pushDiag
            // dedupes).
            deferJsCollectionDiags(L, sf, classifyDiagsBefore);
          }
          return false;
        })();
        if (classified) continue;
        // `const f = <T>(x: T) => x` at file scope: a generic function
        // value binding — no global exists (the binding is never read;
        // calls and pinned references monomorphize against the
        // initializer like a generic function declaration, registered
        // HERE so hoisted function bodies and cross-module references
        // resolve it). Non-qualifying shapes (reassigned bindings) fence
        // by name; the statement lowering skips (or re-fences — pushDiag
        // dedupes) by the same test.
        {
          const gfnNode = bindingGenericFnNodeOf(decl) ?? bindingContextualGenericFnNodeOf(L, decl);
          if (gfnNode) {
            try {
              bindingGenericFnInfoOf(L, decl, gfnNode);
            } catch (e) {
              if (!(e instanceof PoisonError)) throw e;
            }
            continue;
          }
        }
        // `const one = (...scopes: string[]) => …` at file scope, only ever
        // called: lowered like a function declaration (bindingRestFnNodeOf).
        // No global exists; the statement lowering skips by the same test.
        {
          const restNode = bindingRestFnNodeOf(L, decl);
          if (restNode) {
            bindingRestFnInfoOf(L, decl, restNode);
            continue;
          }
        }
        // `const h = id` at file scope — an ALIAS of a generic function:
        // registers the target's info under the alias's symbol (no global
        // exists; the binding is never read). Aliases resolve in
        // declaration order, so a chain (`const h2 = h`) registers link by
        // link; an unresolved target falls through to the ordinary global
        // registration and its fences.
        {
          let aliased = false;
          try {
            aliased = bindingGenericFnAliasInfoOf(L, decl) !== null;
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            aliased = true; // fenced by name — no global either way
          }
          if (aliased) continue;
        }
        // `const f = (x) => ...` at file scope of an npm-static JS file
        // whose params are implicit-any: the implicit-monomorphization
        // twin of the generic binding above — no global exists; calls and
        // value references resolve through genericFnsBySymbol, and the
        // statement lowering skips by the same test.
        {
          const implicitNode = implicitLocalFnNodeOf(L, decl);
          if (implicitNode) {
            implicitLocalFnInfoOf(L, decl, implicitNode);
            continue;
          }
        }
        // `const M = (Base: Ctor) => class extends Base {…}` — a
        // NON-generic mixin function binding (generic ones took the
        // branch above): no global exists — calls instantiate the class
        // inside per site (lower-mixins.ts); the statement lowering skips
        // by the same test.
        if (isMixinFnBinding(L, decl)) continue;
        // `const Thing1 = Tagged(Derived)` — a mixin RESULT binding: the
        // binding provably holds that one call's class object forever
        // (const), so it registers like a class declaration
        // (classBySymbol) HERE — before any body lowers — and every
        // downstream path (new, statics, extends, instanceof, reads)
        // answers directly. No global exists; the statement lowering
        // skips by the same test. A poisoned instantiation reported its
        // own diagnostics — the binding registers nothing and use sites
        // fence per reference.
        if (ts.isIdentifier(decl.name) && decl.initializer !== undefined && isConst) {
          let init: ts.Expression = decl.initializer;
          while (ts.isParenthesizedExpression(init)) init = init.expression;
          if (ts.isCallExpression(init)) {
            const bindSym = L.checker.getSymbolAtLocation(decl.name);
            try {
              if (mixinResultBindingClassOf(L, bindSym)) continue;
            } catch (e) {
              if (!(e instanceof PoisonError)) throw e;
              continue;
            }
          }
        }
        // `const execFileAsync = promisify(execFile)` at file scope: no
        // global exists (the promisified function value never does) — the
        // symbol registers HERE, before any use site can lower, and the
        // statement lowering skips the declaration by the same check. A
        // bad promisify target reports here (recorded once; the statement
        // lowering poisons too, like every collectGlobals failure).
        if (ts.isIdentifier(decl.name) && decl.initializer && isPromisifyCall(L, decl.initializer)) {
          try {
            L.promisifiedExecFileDecl(decl.name, decl.initializer);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
          continue;
        }
        // `const inspect = require("util").inspect` at file scope: a
        // named import in const clothing (builtinImportOf resolves uses)
        // — no global storage; the statement lowering skips it by the
        // same test.
        if (builtinMemberRequireDecl(decl.name, decl.initializer)) continue;
        // `const require = createRequire(import.meta.url)` at file scope:
        // compile-time plumbing — no global storage; the statement
        // lowering skips it by the same test.
        if (isConst && createRequireBindingDecl(L, decl.name, decl.initializer)) continue;
        // `const fs = require("node:fs")` through that binding at file
        // scope — a namespace import in const clothing, same story.
        if (isConst && createRequireNamespaceDecl(L, decl.name, decl.initializer)) continue;
        // `const { createSign } = crypto` over a builtin NAMESPACE binding
        // at file scope: alias plumbing like the destructured-require form
        // — no storage (the statement lowering skips by the same test).
        if (builtinNamespaceDestructureModuleOf(L, decl) !== null) continue;
        // `const { NGHTTP2_CANCEL } = http2.constants` at file scope: a
        // destructure over the baked constants table — alias plumbing, no
        // global storage (the statement lowering skips it by the same
        // test).
        if (L.builtinConstantsDestructureDecl(decl.name, decl.initializer)) continue;
        // `const Writable = stream.Writable` at file scope: a stream
        // class through the namespace binding — alias plumbing, no
        // global storage (the statement lowering skips it by the same
        // test).
        if (isConst && streamClassAliasDecl(L, decl.name, decl.initializer)) continue;
        // `const process = globalThis.process` at file scope: a stdlib-
        // global snapshot — alias plumbing, no global storage (see
        // stdlibGlobalAliasDecl; the statement lowering skips it by the
        // same test).
        if ((isConst || bindingNeverWritten(L, decl.name)) && stdlibGlobalAliasDecl(L, decl.name, decl.initializer)) continue;
        // Destructuring declarations register EVERY bound identifier (the
        // desugar in the init function assigns the pre-registered globals,
        // exactly like plain declarations).
        for (const nameNode of boundIdentifiersOf(decl.name)) {
          const diagsBefore = L.diags.length;
          try {
            // A JS file-scope evolving ARRAY (`const mustCallChecks = [];`
            // — test/common's exit-accounting ledger): the strict type
            // (any[]) has no mapping, but the VALUE is the dyn array the
            // literal builds (lowerArrayLiteral's JS fallback) — register
            // a checked-dynamic global so separately-declared function
            // bodies (runCallChecks, _mustCallInner) reach the SAME
            // storage instead of fencing per reference. Identifier
            // declarations only: a destructured array literal binds its
            // pieces, not the array.
            if (
              isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
              ts.isIdentifier(decl.name) && nameNode === decl.name &&
              decl.initializer !== undefined && ts.isArrayLiteralExpression(decl.initializer)
            ) {
              const symbol = L.checker.getSymbolAtLocation(nameNode);
              if (symbol) {
                const g: IrGlobal = { id: `%g.${tag}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
                L.globalsBySymbol.set(symbol, g);
                L.globalsList.push(g);
              }
              continue;
            }
            // A JS file-scope OBJECT LITERAL (`const input = { foo: 'bar' }`
            // — the Node-suite trace-context idiom): JS object identity is
            // the literal's contract — the SAME object flows into untyped
            // callees, gets stamped by them, and is compared back against
            // the binding (assert.strictEqual(found, input)). A static
            // record global would re-box at every dyn crossing and lose
            // that identity, so the binding holds the dyn object itself.
            // Gated to literals that are PURE DATA WRITTEN INLINE — every
            // property a non-computed PropertyAssignment whose value is
            // dyn-representable (unmappable member types are the checked-dynamic tree
            // fallback's own case) — so shorthand aggregates (test/common's
            // export object: alias plumbing importers resolve THROUGH),
            // spreads, accessors, and literals holding unconvertible typed
            // values (a Map member) keep their static/alias stories.
            if (
              isJsSourceFile(sf) &&
              ts.isIdentifier(decl.name) && nameNode === decl.name &&
              decl.initializer !== undefined && ts.isObjectLiteralExpression(decl.initializer) &&
              decl.initializer.properties.every((p) => {
                if (!ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name)) return false;
                const mt = L.mapTypeOf(L.typeOf(p.initializer));
                return mt === null || mt.kind === "dyn" || L.jsUnmapped(L.typeOf(p.initializer)) ||
                  canConvertToDyn(mt, (id) => L.shapes.get(id), (id) => L.unions.get(id));
              })
            ) {
              const symbol = L.checker.getSymbolAtLocation(nameNode);
              if (symbol && !L.globalsBySymbol.has(symbol)) {
                const g: IrGlobal = { id: `%g.${tag}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
                L.globalsBySymbol.set(symbol, g);
                L.globalsList.push(g);
              }
              continue;
            }
            // A JS file-scope ANY-RESIDUE binding whose VALUE provably
            // lives in the checked-dynamic tree: no initializer (`let catchWarning;` —
            // test/common's warning ledger), a unit initializer (`let
            // localhostIPv4 = null;` — the lazy-cache idiom), or an
            // initializer whose own checker type is `any` (`const handler
            // = common.mustCall(cb)` — a dyn call result). Register a
            // checked-dynamic global (the evolving-array precedent above)
            // so separately-declared functions and getters reach the SAME
            // storage instead of fencing per reference. Typed-but-
            // unmappable initializers (`new Set(...)` — a real Set the
            // decl keeps as an %init local) stay OUT: forcing those into
            // the checked-dynamic tree would trade their working typed representation for
            // fences.
            if (
              isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
              ts.isIdentifier(decl.name) && nameNode === decl.name &&
              jsDynHoldableInitializer(L, decl.initializer) &&
              dynFallbackType(L, nameNode, L.typeOf(nameNode))?.kind === "dyn"
            ) {
              const symbol = L.checker.getSymbolAtLocation(nameNode);
              if (symbol && !L.globalsBySymbol.has(symbol)) {
                const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
                L.globalsBySymbol.set(symbol, g);
                L.globalsList.push(g);
                // Mutable dyn globals hold the dyn undefined from module
                // entry (the main path's rule below): a closure called
                // above the declaration reads undefined instead of
                // faulting on NULL.
                if (g.mutable) noteVarGlobalEntryInit(L, sf, g);
              }
              continue;
            }
            // A JS file-scope object literal carrying GET accessors whose
            // strict type has no mapping (the doc-printer root-indent
            // shape — a self-referential getter): the literal builds
            // ISLAND-NATIVE (the getter defines through the engine), so
            // the binding holds the HANDLE — a jsval global, so exports
            // and separately-declared functions reach the same engine
            // object.
            if (
              L.dynamic && isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode)) &&
              ts.isIdentifier(decl.name) && nameNode === decl.name &&
              decl.initializer !== undefined && ts.isObjectLiteralExpression(decl.initializer) &&
              decl.initializer.properties.some((p) => ts.isGetAccessorDeclaration(p))
            ) {
              const symbol = L.checker.getSymbolAtLocation(nameNode);
              if (symbol && !L.globalsBySymbol.has(symbol)) {
                const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: JSVAL, mutable: isLet };
                L.globalsBySymbol.set(symbol, g);
                L.globalsList.push(g);
              }
              continue;
            }
            // JS declarations whose STRICT type has no mapping register no
            // global at all: the declaration lowers as an %init-body LOCAL
            // whose type adopts the initializer's (lowerVarDecl's JS
            // rule — `new Set([...tokens])` becomes a real Set<string>),
            // and closures created in the init body capture it normally.
            // References from separately-declared functions cascade to
            // their own per-site runtime fences.
            // GH #183/#185: an untyped `new Map()` / `new WeakMap()` / `new
            // WeakSet()` is a dynamic container object: its binding is a
            // dynamic global, so every function reaches it.
            if (isJsSourceFile(sf) && ts.isIdentifier(decl.name) && nameNode === decl.name && untypedContainerNew(L, decl.initializer)) {
              const symbol = L.checker.getSymbolAtLocation(nameNode);
              if (symbol && !L.globalsBySymbol.has(symbol)) {
                const g: IrGlobal = { id: `%g.${tag}${nsPrefix}${nameNode.text}`, name: nameNode.text, type: DYN, mutable: isLet };
                L.globalsBySymbol.set(symbol, g);
                L.globalsList.push(g);
              }
              continue;
            }
            if (isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode))) continue;
            // `var p1 = import("./m")` at file scope: the global holds the
            // island promise/handle — the import expression's only
            // production — whatever the checker's namespace type mapped to
            // (lowerVarDecl's rule at module scope; the init body assigns
            // it).
            // Unit U2b (dyn-arm-spec.ts): a module-scope fresh cast takes two
            // arms — this global holds the dynamic value.
            const specT = ts.isIdentifier(decl.name) && nameNode === decl.name ? specGlobalTarget(L, decl) : null;
            // A site whose global keeps typed storage this pass (dyn-arm.ts
            // dynArmGlobalDecl) is no dynamic-arm binding: its reads keep
            // the declared type.
            if (L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name && specT === null &&
                dynArmDecl(L, decl) && !dynArmGlobalDecl(L, decl)) {
              const s = L.checker.getSymbolAtLocation(decl.name);
              if (s !== undefined) L.dynArmSyms.delete(s);
            }
            const handleT =
              L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name
                ? ((specT !== null ? JSVAL : dynArmGlobalDecl(L, decl) || jsFrozenGlobal(sf, decl) ? (isJsSourceFile(sf) ? DYN : JSVAL) : null) ??
                  importCallHandleType(decl.initializer) ??
                  // An unchecked-overload call result stores the handle,
                  // exactly the local rule (uncheckedOverloadHandleCall).
                  (uncheckedOverloadHandleCall(L, decl.initializer) ? JSVAL : null))
                : null;
            let type = handleT ?? L.irTypeOf(nameNode);
            // An evolving-`any` array's DERIVED file-scope binding under
            // --dynamic (`const kept = fns.filter(...)` where `fns`
            // registered as the island array at its `any[]` declaration —
            // SEMANTICS.md S014's unit-H amendment): the receiver-type-
            // preserving methods answer an engine array, while tsc's
            // evolving-array analysis spells the pushed element type here
            // — the value is the truth, so the global slot holds the
            // island array (lowerVarDecl's adoption, the file-scope face).
            // Annotated declarations keep the validated-boundary fence.
            if (
              L.dynamic && ts.isIdentifier(decl.name) && nameNode === decl.name &&
              decl.type === undefined && decl.initializer !== undefined &&
              type.kind === "array" &&
              handleArrayPreservingCall(L, decl.initializer)
            ) {
              type = JSVAL;
            }
            // `const r: Repo = new MemRepo()` over an all-generic-method
            // interface: the binding keeps the initializer's CLASS
            // representation (the record shape maps empty and the width
            // copy would drop the class the generic-method calls
            // monomorphize against) — see genericIfaceBindingKeepsClass.
            if (
              type.kind === "record" && ts.isIdentifier(decl.name) && nameNode === decl.name &&
              genericIfaceBindingKeepsClass(L, decl, type)
            ) {
              const initT = L.mapTypeOf(L.typeOf(decl.initializer!));
              if (initT?.kind === "object") type = initT;
            }
            // A file-scope PATTERN over an ISLAND-bound source (`export
            // let { toString } = 1;` — the engine reads the wrapper's
            // prototype member): the bound value follows the island
            // property-read rule, so the global slot must too — declared
            // primitives exit eagerly to their static type, everything
            // else stores the HANDLE (a func-typed slot could never take
            // the engine value the desugar assigns).
            if (L.dynamic && !ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
              const srcT = L.mapTypeOf(L.typeOf(decl.initializer));
              const island =
                srcT !== null &&
                (srcT.kind === "jsval" || srcT.kind === "f64" || srcT.kind === "bool" ||
                  srcT.kind === "string" || isUnitType(srcT));
              if (island && type.kind !== "f64" && type.kind !== "bool" && type.kind !== "string") {
                type = JSVAL;
              }
            }
            // File-scope unit-only bindings (`var x: undefined`, `const
            // y: void = undefined`) ride the unit-only union, exactly
            // like function-scope locals (lowerVarDecl's rule).
            if (type.kind === "void" && isUnitOnlyTsType(L.typeOf(nameNode))) {
              type = unitOnlyUnion(L.unions);
            }
            if (type.kind === "void") L.badType(nameNode, L.typeOf(nameNode));
            // A JS file-scope FUNCTION binding whose unannotated return
            // infers a record (`const wrapped = function () { return
            // expectedResult; }`): the closure VALUE lowers with a dyn
            // return (declaredReturnType's record twin — JS object
            // literals are dyn values, and a record return would copy
            // identity away), so the binding's slot must agree or an
            // adapter would re-copy at the assignment.
            if (
              isJsSourceFile(sf) &&
              type.kind === "func" &&
              type.ret.kind === "record" &&
              decl.initializer !== undefined &&
              (ts.isFunctionExpression(decl.initializer) || ts.isArrowFunction(decl.initializer)) &&
              decl.initializer.type === undefined &&
              type.params.every((pt) => pt.kind === "dyn")
            ) {
              type = { ...type, ret: DYN };
            }
            // A file-scope JS `let x = {}`: the same checked-dynamic rule
            // lowerVarDecl applies to locals — TS's empty-object-literal
            // type admits ANY later non-nullish assignment, so the static
            // empty struct cannot hold the binding's future.
            if (isLet && type.kind === "record" && isJsSourceFile(sf)) {
              const shape = L.shapes.get(type.shapeId);
              if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
            }
            const symbol = L.checker.getSymbolAtLocation(nameNode);
            // Merged `var` redeclarations (`var y = 1; ...; var y = 2;` —
            // one symbol) register exactly one global; later declarations
            // are plain assignments.
            if (!symbol || L.globalsBySymbol.has(symbol)) continue;
            const g: IrGlobal = {
              id: `%g.${tag}${nsPrefix}${nameNode.text}`,
              name: nameNode.text,
              type,
              mutable: isLet,
            };
            L.globalsBySymbol.set(symbol, g);
            L.globalsList.push(g);
            if (specT !== null && g.type.kind === "jsval") registerSpecGlobal(L, decl, g, specT);
            // Mutable checked-dynamic LET globals ride the same entry
            // init, so the slot is never NULL. A closure that can run
            // above the declaration statement does not observe it: its
            // access is guarded by the module-TDZ analysis
            // (module-tdz.ts) and throws Node's ReferenceError there.
            if (isVarDeclared(decl) || (g.type.kind === "dyn" && g.mutable)) {
              noteVarGlobalEntryInit(L, sf, g);
            }
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            // diagnostic already recorded; lowering the statement poisons
            // too — and in a JS file BOTH defer to the statement's
            // runtime fence (deferJsCollectionDiags).
            deferJsCollectionDiags(L, sf, diagsBefore);
          }
        }
      }
    }
  }
