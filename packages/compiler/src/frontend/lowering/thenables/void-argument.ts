/* A `() => void` call's value as an optional argument of a library method
 * (SEMANTICS.md S083): what the function returned, converted as the method
 * converts it, and the method's default where it returned undefined. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, type IrExpr, type IrStmt, type IrType } from "../../../ir/nodes.js";
import { ensureString } from "../exprs/to-string.js";
import * as ts from "../../ts7/adapter.js";
import { defineHelper } from "./helper-fn.js";
import { readVoid } from "./void-narrow.js";

const NOT_CONVERTED = "a '() => void' function's result as a library method's argument, where the function returned an object and other arguments follow, is not supported yet [SC1090 at a read of the result]";

/** Whether nothing that runs code follows the argument `node` in its call. */
function nothingFollows(node: ts.Expression): boolean {
  const call = node.parent;
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) return false;
  const args = call.arguments ?? [];
  const at = args.findIndex((a) => a === node);
  return at >= 0 && args.slice(at + 1).every((a) => ts.isLiteralExpression(a));
}

/** The voidResult `e`, lowered from the argument `node`, as one of type `to`,
 * or `absent` (a literal) where it is undefined. An object that other
 * arguments follow stops the program by name: its own `valueOf` would run
 * here, before them. */
export function voidArgument(L: Lowerer, e: IrExpr, node: ts.Expression, to: IrType, absent: IrExpr): IrExpr {
  if (to.kind !== "f64" && to.kind !== "string") throw new Error(`void-argument: an argument of type '${to.kind}'`);
  const { loc } = e;
  const text = to.kind === "string";
  const converted = (value: IrExpr): IrStmt => ({
    kind: "return",
    value: text ? ensureString(L, value, node) : { kind: "libCall", fn: "dyn.toNumber", args: [value], type: F64, loc },
    loc,
  });
  const last = nothingFollows(node);
  const callee = defineHelper(L, `void.argument:${to.kind}:${last ? "last" : "followed"}`, loc, { params: [DYN, to], ret: to }, (_, value, dflt) => [
    { kind: "if", cond: { kind: "dynTest", test: "undefined", value: value!, type: BOOL, loc }, then: [{ kind: "return", value: dflt!, loc }], else_: null, loc },
    ...(last ? [] : (["string", "number", "boolean", "null"] as const).map((test): IrStmt => (
      { kind: "if", cond: { kind: "dynTest", test, value: value!, type: BOOL, loc }, then: [converted(value!)], else_: null, loc }))),
    ...(last ? [] : [{ kind: "runtimeFence", code: "SC1090", message: NOT_CONVERTED, loc } satisfies IrStmt]),
    converted(value!),
  ]);
  return { kind: "call", callee, args: [readVoid(L, e), absent], type: to, loc };
}
