/* Exits other than a fresh one: a copy consumed on the spot, a value that
 * is necessarily a view of the slot's type (unwrapped, no copy), the
 * judged exit's checked-dynamic copy, and the SC1090 refusal texts. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, typeKey, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { UNSUPPORTED } from "../../../diagnostics/registry/unsupported.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { unwrapTs, partsShared, isStdCall } from "./freshness.js";
import { fmtS } from "./shared.js";

/** Is `node` an island value whose typed copy is consumed on the spot by
 * a builtin that keeps only its ELEMENTS — the seed of `new Set(x)` /
 * `new Map(x)`, the source of `Array.from(x)` — with elements that are
 * not themselves typed composites? Nothing can then hold or see the copy. */
export function exitIsConsumedCopy(L: Lowerer, node: ts.Expression, t: IrType): boolean {
  if (partsShared(L, t)) return false;
  let n: ts.Node = node;
  while (n.parent && (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent))) n = n.parent;
  const p = n.parent;
  if (!p) return false;
  // `for (const x of <copy>)`: the loop reads the elements once.
  if (ts.isForOfStatement(p) && p.expression === n) return true;
  if (ts.isNewExpression(p) && p.arguments?.[0] === n &&
      (L.isStdlibGlobal(p.expression, "Set") || L.isStdlibGlobal(p.expression, "Map"))) {
    return true;
  }
  return ts.isCallExpression(p) && p.arguments[0] === n && isStdCall(L, p, "Array", "from");
}

/** Is the island value `node` evaluates to necessarily a VIEW of a static
 * value of exactly type `t` — so the exit UNWRAPS it (jsUnview, no copy)?
 * Two forms the compiler can see: a `const` binding (typed `any`)
 * initialized from a non-literal expression of static type `t` (`const
 * d: any = point; d as P`), and a member of one of the program's own
 * compiled modules whose declaration has type `t` (a dynamic import's
 * namespace member). The unwrap still checks at run time and throws the
 * named TypeError should a view of another type ever arrive. */
export function exitIsOwnView(L: Lowerer, node: ts.Expression, t: IrType): boolean {
  if (t.kind !== "array" && t.kind !== "record") return false;
  const n = unwrapTs(node);
  const want = typeKey(t);
  const sameStatic = (e: ts.Node): boolean => {
    const it = L.mapTypeOf(L.typeOf(e));
    return it !== null && it !== undefined && (it.kind === "array" || it.kind === "record") && typeKey(it) === want;
  };
  if (ts.isIdentifier(n)) {
    const sym = L.checker.getSymbolAtLocation(n);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer) return false;
    const list = decl.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) return false;
    const init = unwrapTs(decl.initializer);
    if (ts.isArrayLiteralExpression(init) || ts.isObjectLiteralExpression(init)) return false;
    return sameStatic(init);
  }
  if (ts.isPropertyAccessExpression(n)) {
    const sym = L.checker.getSymbolAtLocation(n.name);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (!decl || decl.getSourceFile().isDeclarationFile || !ts.isVariableDeclaration(decl)) return false;
    if (!ts.isSourceFile(decl.parent.parent.parent)) return false;
    return sameStatic(decl.name) && sameStatic(n);
  }
  return false;
}

/** A judged exit (S115 (d)'s WasmGC amendment, Joe's checkpoint ruling 1):
 * a non-fresh dynamic value entering a typed local, parameter or return
 * is copied — the checked-dynamic copy (`dynCheck` over the same `$dyn`
 * value; jsval and dyn share one wasm representation) — and S125 (c)'s
 * observation checker (width-copies.ts) refuses the copies a program could
 * tell from the shared value. */
export function judgedExit(value: IrExpr, t: IrType, loc: SrcLoc): IrExpr {
  return { kind: "dynCheck", value: { kind: "dynFromJsval", value, type: DYN, loc: value.loc }, type: t, loc };
}

/** The jsUnview `what` of an exit into a typed `t` slot. */
export const unviewWhat = (L: Lowerer, t: IrType): string =>
  `a '${fmtS(L, t)}' slot (it takes only a value shared from a typed '${fmtS(L, t)}')`;

/** Is `node` (lifted into an `any` slot) a template literal's strings
 * array — frozen in JS, so its view must refuse every write? */
export function isTemplateStrings(L: Lowerer, node: ts.Node): boolean {
  if (!ts.isExpression(node)) return false;
  return L.typeOf(node).getSymbol()?.name === "TemplateStringsArray";
}

/** A unit-H refusal: SC1090 carrying the full sentence (the generic
 * "is not supported yet" tail would garble it). */
export function s115Diag(loc: SrcLoc, message: string): ScrDiagnostic {
  return { code: "SC1090", message, loc, milestone: UNSUPPORTED["SC1090"]!.milestone };
}

export const exitRefusal = (L: Lowerer, t: IrType, what = "an 'any'"): string =>
  `${what} value flowing into a typed '${fmtS(L, t)}' slot: typed storage cannot hold an island value, so this would be a COPY, ` +
  `and the compiler cannot see that nothing else holds the value (SEMANTICS.md S115) — keep the slot 'any'/'any[]' so both sides share one value, ` +
  `or copy explicitly where the copy is meant: [...x] or { ...x } (JSON.parse(JSON.stringify(x)) for nested data)`;
