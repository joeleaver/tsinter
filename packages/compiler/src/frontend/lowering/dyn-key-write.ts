/* A keyed write `d[k] = v` whose receiver LOWERS to a checked-dynamic
 * value: dyn.keySet. Later writes win in insertion order, number keys
 * canonicalize through the JS-exact formatter (ToPropertyKey's string
 * side), index keys on dyn arrays set or extend elements, and non-object
 * receivers throw Node's TypeErrors at run time.
 *
 * Two receivers reach it (exprs/element-write.ts lowerElementWrite): one the
 * checker types `any` (a JS dictionary, the Object.create(null) memo-table
 * idiom), and one the checker types as an array whose value is the
 * dynamic value itself in this pass, as a read off a JavaScript literal
 * that holds a dynamic-arm value is (S125's result arm: the literal keeps
 * the JS lane's checked-dynamic storage, U1b). The write goes to the
 * object Node writes either way; a static arraySet over a dynamic value
 * has no meaning. */
import * as ts from "../ts7/adapter.js";
import { DYN, STRING, VOID, type IrExpr, type IrStmt } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import type { Lowerer } from "./lowerer.js";
import { recordKeyLiteralText } from "./exprs/keyed-reads.js";
import type { ElementWriteSite } from "./exprs/element-write.js";
import { asPropertyKey } from "./exprs/to-string.js";

/** `expr` (`target[key] = value`) written through `obj`, the lowered
 * checked-dynamic receiver. */
export function dynKeyWrite(L: Lowerer, obj: IrExpr, target: ts.ElementAccessExpression, expr: ElementWriteSite): IrStmt {
  const loc = locOf(expr.at);
  const litKey = recordKeyLiteralText(target.argumentExpression);
  let key: IrExpr =
    litKey !== null
      ? { kind: "strLit", value: litKey, type: STRING, loc: locOf(target.argumentExpression) }
      : L.lowerExpr(target.argumentExpression);
  if (key.type.kind === "f64") key = L.ensureString(key, target.argumentExpression);
  if (key.type.kind === "bool" || key.type.kind === "dyn") {
    key = asPropertyKey({ kind: "toString", operand: key, type: STRING, loc: locOf(target.argumentExpression) }, "dynamic");
  }
  if (key.type.kind !== "string") {
    L.unsupported("SC1090", target.argumentExpression, "indexing checked-dynamic values with non-string or non-number keys");
  }
  const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
  if (value.type.kind !== "dyn") {
    L.unsupported(
      "SC1101",
      expr.right,
      `storing '${L.fmt(value.type)}' values in a checked-dynamic object (the value cannot convert into the checked-dynamic tree)`,
    );
  }
  return { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, key, value], type: VOID, loc }, loc };
}
