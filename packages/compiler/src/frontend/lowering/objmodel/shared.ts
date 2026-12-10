/* Units U3 + U4 (docs/design/dynamic-values.md §4.6 "U3 + U4 plan as
 * built"): the lowering side of the ES5 object model on dynamic values.
 * Every construct of objmodel/ lowers to an `om.*` libCall (backend/wasm/
 * objmodel.ts) when its decisive operand is a dynamic value on the WasmGC
 * lanes' one dynamic world; anything else returns null and keeps the
 * existing path. This module: the helpers its modules share (whether the
 * object model is on, whether an expression is a dynamic value, and the
 * jsval / libCall builders). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";

/** The object model serves the one-world WasmGC lowering (not the
 * embedded engine's --dynamic island, which has its own). */
export function omActive(L: Lowerer): boolean {
  return L.sharedDynamic && !L.engine;
}

export function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** Is the expression a dynamic value (its mapped type the one dynamic
 * world's)? */
export function isDynNode(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return true;
  // A binding that holds the dynamic value whatever its checker type (the
  // dynamic arm, U2a; a JavaScript module global the arm keeps dynamic —
  // zod's frozen `NEVER`): the object-model statics answer on the object.
  let id: ts.Expression = node;
  while (ts.isParenthesizedExpression(id)) id = id.expression;
  if (ts.isIdentifier(id)) {
    const sym = L.checker.getSymbolAtLocation(id);
    if (sym !== undefined) {
      const target = (sym.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(sym) : sym;
      if (L.dynArmSyms.has(sym) || L.dynArmSyms.has(target)) return true;
      const g = L.globalsBySymbol.get(target) ?? L.globalsBySymbol.get(sym);
      if (g !== undefined && (g.type.kind === "dyn" || g.type.kind === "jsval")) return true;
    }
  }
  let m;
  try {
    m = L.mapTypeOf(t);
  } catch {
    return false;
  }
  return m?.kind === "jsval" || m?.kind === "dyn";
}

export function js(L: Lowerer, node: ts.Expression): IrExpr {
  return L.lowerExprExpecting(node, JSVAL);
}

export function undefJs(loc: SrcLoc): IrExpr {
  return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
}

export function lib(fn: string, args: IrExpr[], loc: SrcLoc, type = JSVAL): IrExpr {
  return { kind: "libCall", fn, args, type, loc } as IrExpr;
}
