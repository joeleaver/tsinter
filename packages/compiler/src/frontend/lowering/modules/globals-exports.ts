/* collectGlobals' export registrations: the `export default` binding and the
 * CommonJS export statements of JS files (modules/globals.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { cjsExportAssignmentOf, cjsExportDiscardReason, isJsSourceFile } from "../../program.js";
import { DYN, IrGlobal, JSVAL } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { dynFallbackType } from "../binding-types.js";
import { isUnitOnlyTsType, unitOnlyUnion } from "../../types/type-queries.js";
import { decoratorNodesOf, guaranteedDecorationThrow } from "../classes/decorators.js";
import { erasedDefaultKind } from "../erased-default-export.js";
import { defaultExportSymbolOf } from "./file-init.js";
import { topLevelBindsName, cjsScalarLiteral } from "./global-initializers.js";
import { deferJsCollectionDiags } from "./var-globals.js";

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
export function collectDefaultExportGlobal(
  L: Lowerer,
  sf: ts.SourceFile,
  stmt: ts.ExportAssignment,
  tag: string,
): void {
  const symbol = defaultExportSymbolOf(L, sf);
  if (!symbol) return;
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
      return;
    }
    // Immutable targets: alias plumbing — importers resolve to the
    // target's storage (the alias-resolved read IS the snapshot when
    // nothing can reassign). Mutable and erased targets fall
    // through to the expression-default registration below.
    if (!mutableVar && erased === null) return;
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
      return;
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
}

// CommonJS EXPORT statements (JS files): `exports.f = <expr>` /
// `module.exports.f = <expr>` register a module global keyed by the
// export symbol (the symbol importer bindings alias to), assigned by
// the statement's lowering at its source position — the `export
// default` machinery's shape. `module.exports = { ... }` registers
// one for each EXPRESSION-valued property; identifier/shorthand
// properties are pure alias plumbing (resolveValueSymbol re-resolves
// importers to the referenced declarations — no storage needed).
// True when the statement was a CommonJS export form (the caller moves on to the
// next statement); false lets the later arms see it.
export function collectCjsExportGlobals(
  L: Lowerer,
  sf: ts.SourceFile,
  stmt: ts.Statement,
  tag: string,
): boolean {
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
    if (L.cjsMemberExportClassSymbol(cjs.expr) !== null) return true;
    registerExport(cjs.name, cjs.name.text, cjs.value);
    return true;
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
    return true;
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
    return true;
  }
  return false;
}
