/* The named members of array-extending interfaces on the one-world lanes:
 * the read, write and Object.assign hooks (table.ts has the IR).
 *
 *   - `c.first` where `c`'s type declares `first` as an extra: the
 *     table's [[Get]] converted to the declared type.
 *   - `c.first = v` (statement position, `=`): [[Set]] with Node's
 *     TypeErrors in strict code.
 *   - `Object.assign(t, { k: v, … })` where `t` lowers to an array or a
 *     tuple and the source is an object literal of plain data members:
 *     the values in source order, then a [[Set]] per key (always
 *     throwing, as Object.assign does); the result is `t` itself. Every
 *     other Object.assign form keeps its refusal. */
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { DYN, JSVAL, STRING, typeKey } from "../../../ir/nodes.js";
import { present, presentObject, presentRecv } from "../exprs/present.js";
import { checkedDynKeyGet } from "../exprs/keyed-reads.js";
import { asDynOperand } from "../exprs/unary.js";
import type { Lowerer } from "../lowerer.js";
import { isStrictCodeAt } from "../calls/fn-decls.js";
import { PROTO_NAMES, arrayIfaceOf, type ArrayIface } from "../../types/array-iface.js";
import { at, bindLocal, coreValue, extraGet, extraSet } from "./table.js";

/** Node's text names the symbol, which only the running program knows. */
const SYMBOL_READ = "a symbol-keyed member of an array holding undefined (Node throws a catchable TypeError — SEMANTICS.md S119 (a))";

/** The array-extending interface `t` is, or null (a refusal included:
 * mapType has already refused those types). */
export function arrayIfaceOfType(L: Lowerer, t: ts.Type): ArrayIface | null {
  const a = arrayIfaceOf(t, { checker: L.checker, isStdlibFile: L.isStdlibFile });
  return a === undefined || "refuse" in a ? null : a;
}

/** `recv.name` when `name` is a named member of `recv`'s array-extending
 * interface type. */
function extraOf(L: Lowerer, recv: ts.Expression, name: string): ArrayIface | null {
  if (!L.sharedDynamic) return null;
  const a = arrayIfaceOfType(L, L.typeOf(recv));
  return a !== null && a.extras.has(name) ? a : null;
}

/** The read hook (property access, before the intrinsic members). */
export function lowerArrayExtrasRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (extraOf(L, expr.expression, expr.name.text) === null) return null;
  const loc = at(expr);
  if (expr.questionDotToken !== undefined) {
    L.unsupported("SC1090", expr, `an optional-chain read of the named member '${expr.name.text}' of an array-extending interface`);
  }
  const recv = presentRecv(L, expr, L.lowerExpr(expr.expression));
  if (!coreValue(L, recv)) return null;
  const [decl, v] = bindLocal(L, recv, "%xr");
  const read = extraGet(L, v(), expr.name.text, L.irTypeOf(expr), loc);
  return { kind: "seqExpr", stmts: [decl], result: read, type: read.type, loc };
}

/** The extra of `recv`'s array-extending interface type that the symbol
 * key `key` names (a member declared `readonly [HELD]: number` read as
 * `recv[HELD]`), matched by the key's checker symbol; else null. */
function symbolExtraOf(L: Lowerer, recv: ts.Expression, key: ts.Expression): ts.Symbol | null {
  if (!L.sharedDynamic || L.engine) return null;
  const a = arrayIfaceOfType(L, L.typeOf(recv));
  const keySym = a === null || !ts.isIdentifier(key) ? undefined : L.resolveValueSymbol(key);
  if (a === null || keySym === undefined) return null;
  for (const p of a.extras.values()) {
    for (const d of L.checker.declarationsOf(p)) {
      const n = (d as { name?: ts.Node }).name;
      if (n === undefined || !ts.isComputedPropertyName(n) || !ts.isIdentifier(n.expression)) continue;
      if (L.resolveValueSymbol(n.expression) === keySym) return p;
    }
  }
  return null;
}

/** The symbol-keyed read hook (element access with a symbol key): the
 * table's [[Get]] under the symbol's reserved key, converted to the
 * member's declared type (S159), as `lowerArrayExtrasRead` reads a named
 * member. Null when the key names no declared extra. */
export function lowerArrayExtrasSymbolRead(L: Lowerer, expr: ts.ElementAccessExpression): IrExpr | null {
  if (symbolExtraOf(L, expr.expression, expr.argumentExpression) === null) return null;
  const loc = at(expr);
  if (expr.questionDotToken !== undefined) {
    L.unsupported("SC1090", expr, "an optional-chain read of a symbol-keyed named member of an array-extending interface");
  }
  const recv = L.lowerExpr(expr.expression);
  const key = L.lowerExpr(expr.argumentExpression);
  if (key.type.kind !== "symbol") {
    L.unsupported("SC1090", expr.argumentExpression, `a symbol-keyed named member read with a key that lowers to '${L.fmt(key.type)}'`);
  }
  // A receiver that lowered dynamic (a parameter typed `unknown`, narrowed
  // by a type guard) is the array's view, whose keyed read consults the
  // table (dynb/view-extras.ts): the dynamic object's symbol-keyed read.
  if (recv.type.kind === "dyn" || recv.type.kind === "jsval") {
    const symKey: IrExpr = { kind: "libCall", fn: "sym.keyStr", args: [key], type: STRING, loc } as IrExpr;
    return checkedDynKeyGet(L, { kind: "dynKeyGet", key: symKey, value: asDynOperand(recv), type: DYN, loc });
  }
  if (!coreValue(L, recv)) {
    L.unsupported("SC1090", expr.expression, `a symbol-keyed named member read off a value that lowers to '${L.fmt(recv.type)}', not its array or tuple core`);
  }
  const [declR, v] = bindLocal(L, recv, "%xr");
  const [declK, k] = bindLocal(L, key, "%xk");
  const read = extraGet(L, v(), k(), L.irTypeOf(expr), loc);
  const there: IrStmt = { kind: "exprStmt", expr: present(L, v(), { stop: SYMBOL_READ }), loc };
  return { kind: "seqExpr", stmts: [declR, declK, there], result: read, type: read.type, loc };
}

/** The write hook: `recv.name = value` as a statement. */
export function lowerArrayExtrasWrite(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
  let left: ts.Expression = expr.left;
  while (ts.isParenthesizedExpression(left)) left = left.expression;
  if (!ts.isPropertyAccessExpression(left) || extraOf(L, left.expression, left.name.text) === null) return null;
  const name = left.name.text;
  if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    L.unsupported("SC1090", expr, `a compound assignment to the named member '${name}' of an array-extending interface (read it, then assign with '=')`);
  }
  const loc = at(expr);
  const recv = L.lowerExpr(left.expression);
  if (!coreValue(L, recv)) return null;
  const [declR, v] = bindLocal(L, recv, "%xr");
  const [declV, value] = bindLocal(L, L.jsvalIn(L.lowerExpr(expr.right), expr.right), "%xv");
  const there: IrStmt = { kind: "exprStmt", expr: present(L, v(), { text: `Cannot set properties of undefined (setting '${name}')` }), loc };
  return { kind: "block", body: [declR, declV, there, extraSet(L, v(), name, value(), isStrictCodeAt(expr), loc)], loc };
}

/** The data members of an object literal Object.assign copies, in source
 * order, or a reason it is out of tier. */
function literalMembers(src: ts.Expression): { key: string; value: ts.Expression; node: ts.Node }[] | string {
  while (ts.isParenthesizedExpression(src)) src = src.expression;
  if (!ts.isObjectLiteralExpression(src)) return "a source that is not an object literal";
  const out: { key: string; value: ts.Expression; node: ts.Node }[] = [];
  for (const p of src.properties) {
    let key: string;
    let value: ts.Expression;
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
      key = p.name.text;
      value = p.initializer;
    } else if (ts.isShorthandPropertyAssignment(p) && p.objectAssignmentInitializer === undefined) {
      const id = p.name as ts.Identifier;
      key = id.text;
      value = id;
    } else {
      return "a source member that is not a plain 'key: value' (spread, method, accessor or computed key)";
    }
    if (/^(0|[1-9][0-9]*)$/.test(key) || PROTO_NAMES.has(key)) return `the key '${key}' (an index or an Array.prototype/Object.prototype member)`;
    out.push({ key, value, node: p });
  }
  return out;
}

/** The Object.assign hook (object-static-assign.ts, before its own forms). */
export function lowerArrayExtrasAssign(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  if (!L.sharedDynamic || call.arguments.length !== 2 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const [targetNode, srcNode] = call.arguments as unknown as [ts.Expression, ts.Expression];
  const result = arrayIfaceOfType(L, L.typeOf(call));
  if (result === null) return null;
  const members = literalMembers(srcNode);
  if (typeof members === "string") {
    L.unsupported("SC1090", srcNode, `Object.assign onto an array or tuple with ${members}`);
  }
  const loc = at(call);
  const target = L.lowerExpr(targetNode);
  const resultT = L.irTypeOf(call);
  if (!coreValue(L, target) || typeKey(target.type) !== typeKey(resultT)) {
    L.unsupported("SC1090", call, `Object.assign onto a value whose representation is not its result's core ('${L.fmt(target.type)}' into '${L.fmt(resultT)}')`);
  }
  const [declT, t] = bindLocal(L, target, "%xa");
  const stmts: IrStmt[] = [declT];
  const values: (() => IrExpr)[] = [];
  for (const m of members) {
    const [d, v] = bindLocal(L, L.jsvalIn(L.lowerExpr(m.value), m.value), "%xv");
    stmts.push(d);
    values.push(v);
  }
  stmts.push({ kind: "exprStmt", expr: presentObject(L, t()), loc });
  members.forEach((m, i) => stmts.push(extraSet(L, t(), m.key, values[i]!(), true, loc)));
  return { kind: "seqExpr", stmts, result: t(), type: target.type, loc };
}

export { JSVAL };
