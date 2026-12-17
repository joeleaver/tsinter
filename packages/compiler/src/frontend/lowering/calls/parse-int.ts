/* The global `parseInt(string, radix)` (ECMA-262 19.2.5), static: the
 * runtime's num.parseInt over the argument's text and the radix as a
 * number (it applies ToInt32 and the radix rules itself).
 *
 * An argument the checker types `any`, or as something other than a string
 * (the first) or a number (the radix: a JavaScript source's
 * `parseInt(s, { valueOf() {…} })`), converts the way the global does
 * (GH #623, and GH #187 for a program that can hold a BigInt): the string
 * by ToString (ToPrimitive with hint string: an object's own toString
 * before its valueOf; a symbol is V8's "Cannot convert a Symbol value to a
 * string" TypeError), the radix by ToNumber (hint number: valueOf first; a
 * symbol or BigInt radix is V8's TypeError). Both arguments are evaluated
 * first, in order, and then converted, string before radix, as the spec's
 * steps 1 and 3 run them. Any other argument keeps its static type: the
 * string through `undefinedAsText` (GH #104, SEMANTICS.md S119), the radix
 * expecting a number; an omitted radix is the spec's undefined, 0. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { F64, JSVAL, STRING, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { evaluateArgsFirst } from "../exprs/operands.js";
import { dynToNumber } from "../dyn-to-number.js";

/** The types whose conversion the global has to run, unless the argument
 * already has the wanted one. */
const CONVERTS =
  ts.TypeFlags.Any | ts.TypeFlags.Object | ts.TypeFlags.Null | ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike;

/** One argument: a value of the wanted primitive, or a dynamic value still
 * to be converted. */
function lowerArg(L: Lowerer, node: ts.Expression, want: IrType, has: ts.TypeFlags): IrExpr {
  const t = L.typeOf(node);
  if ((t.flags & ts.TypeFlags.Any) !== 0) return L.lowerExpr(node);
  const converts = (t.isUnionType() ? t.getTypes() : [t]).some((m) => (m.flags & CONVERTS & ~has) !== 0);
  return L.lowerExprExpecting(node, converts ? JSVAL : want);
}

/** A dynamic (dyn or jsval) lowered value? */
function isDynamic(e: IrExpr): boolean {
  return e.type.kind === "dyn" || e.type.kind === "jsval";
}

/** `parseInt(s)` / `parseInt(s, radix)` with one or two non-spread
 * arguments (the caller checked the count). */
export function lowerParseIntCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const strNode = expr.arguments[0]!;
  const radixNode = expr.arguments[1];
  const str0 = lowerArg(L, strNode, STRING, ts.TypeFlags.StringLike);
  const radix0: IrExpr = radixNode === undefined
    ? { kind: "numLit", value: 0, type: F64, loc }
    : lowerArg(L, radixNode, F64, ts.TypeFlags.NumberLike);
  // A dynamic value converts after every argument is evaluated: hold the
  // string while the radix expression runs.
  const bound = isDynamic(str0) || isDynamic(radix0)
    ? evaluateArgsFirst(L, [str0, radix0], loc)
    : { stmts: [], values: [str0, radix0] };
  const [str, radix] = bound.values as [IrExpr, IrExpr];
  const text = isDynamic(str) ? L.ensureString(str, strNode) : undefinedAsText(str, loc);
  const num = isDynamic(radix) ? dynToNumber(L, radix, radixNode!, loc) : radix;
  const call: IrExpr = { kind: "libCall", fn: "num.parseInt", args: [text, num], type: F64, loc };
  return bound.stmts.length === 0 ? call : { kind: "seqExpr", stmts: bound.stmts, result: call, type: F64, loc } as IrExpr;
}
