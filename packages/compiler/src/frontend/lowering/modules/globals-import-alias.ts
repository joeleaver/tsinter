/* collectGlobals' snapshot storage for `import x = N.y` over a mutable binding
 * (modules/globals.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrGlobal } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import { isUnitOnlyTsType, unitOnlyUnion } from "../../types/type-queries.js";
import { deferJsCollectionDiags } from "./var-globals.js";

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
export function collectImportAliasGlobal(
  L: Lowerer,
  sf: ts.SourceFile,
  stmt: ts.ImportEqualsDeclaration,
  tag: string,
): void {
  if (ts.isExternalModuleReference(stmt.moduleReference) || stmt.isTypeOnly) return;
  const aliasSym = L.checker.getSymbolAtLocation(stmt.name);
  if (!aliasSym || !(aliasSym.flags & ts.SymbolFlags.Alias) || L.globalsBySymbol.has(aliasSym)) return;
  const target = L.checker.getAliasedSymbol(aliasSym);
  const vd = L.checker.valueDeclarationOf(target);
  const mutableVar =
    vd !== undefined &&
    ts.isVariableDeclaration(vd) &&
    !vd.getSourceFile().isDeclarationFile &&
    (ts.getCombinedNodeFlags(vd) & ts.NodeFlags.Const) === 0;
  if (!mutableVar) return;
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
}
