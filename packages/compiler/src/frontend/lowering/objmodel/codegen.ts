/* SEMANTICS.md S132: the `Function` constructor and `eval` throw Node's
 * --disallow-code-generation-from-strings EvalError. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, type IrExpr, type IrStmt } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { omActive, strip, js, lib } from "./shared.js";

/* ── SEMANTICS.md S132 ─────────────────────────────────────────────── */

function isFunctionCtorType(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  const sym = t.getSymbol();
  return sym !== undefined && sym.name === "FunctionConstructor" && L.isStdlibSymbol(sym);
}

/** The `Function` constructor as a value, a `Function(...)` / `new
 * Function(...)` through any alias, and `eval(...)`: each throws Node's
 * --disallow-code-generation-from-strings EvalError (the Function forms
 * after converting their arguments to strings). Null for anything else. */
export function lowerCodegenSite(L: Lowerer, expr: ts.Expression): IrExpr | null {
  if (!omActive(L)) return null;
  const loc = locOf(expr);
  if ((ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) && !expr.questionDotToken) {
    // `Function.<member>`: none is modeled (the value is S132's thrower,
    // whose `length`, `name`, `prototype`, `call`, `apply`, `bind` would
    // not be Node's), so each refuses by name
    const recv = strip(expr.expression);
    if (ts.isIdentifier(recv) && recv.text === "Function" && L.isStdlibGlobal(recv, "Function")) {
      const m = ts.isPropertyAccessExpression(expr) ? expr.name.text : expr.argumentExpression.getText();
      L.unsupported("SC1090", expr, `'Function.${m}' (a member of the Function constructor, SEMANTICS.md S132)`);
    }
    return null;
  }
  if (ts.isIdentifier(expr) && expr.text === "Function" && L.isStdlibGlobal(expr, "Function")) {
    return lib("om.codegenFn", [], loc);
  }
  if ((ts.isNewExpression(expr) || ts.isCallExpression(expr)) && !ts.isPropertyAccessExpression(expr.expression)) {
    const callee = expr.expression;
    const args = expr.arguments ?? [];
    if (args.some((a) => ts.isSpreadElement(a))) return null;
    // `eval(x)`, and the indirect `(0, eval)(x)` (its left operand runs)
    let ev: ts.Expression = strip(callee);
    const pre: ts.Expression[] = [];
    if (ts.isBinaryExpression(ev) && ev.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      pre.push(ev.left);
      ev = strip(ev.right);
    }
    if (ts.isCallExpression(expr) && ts.isIdentifier(ev) && ev.text === "eval" && L.isStdlibGlobal(ev, "eval")) {
      const stmts: IrStmt[] = [...pre, ...args].map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
      const thrower: IrExpr = { kind: "jsOp", op: "construct", args: [lib("om.codegenFn", [], loc)], type: JSVAL, loc };
      return stmts.length === 0 ? thrower : { kind: "seqExpr", stmts, result: thrower, type: JSVAL, loc };
    }
    if (isFunctionCtorType(L, callee)) {
      const fn = ts.isIdentifier(callee) && L.isStdlibGlobal(callee, "Function") ? lib("om.codegenFn", [], loc) : js(L, callee);
      return { kind: "jsOp", op: "construct", args: [fn, ...args.map((a) => js(L, a))], type: JSVAL, loc };
    }
  }
  return null;
}
