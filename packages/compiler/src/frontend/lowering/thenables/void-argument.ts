/* A `() => void` call's value as an optional argument of a library method
 * (SEMANTICS.md S083): what the function returned, converted as the method
 * converts it, and the method's default where it returned undefined. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, type IrExpr, type IrType, STRING } from "../../../ir/nodes.js";
import { ensureString } from "../exprs/to-string.js";
import type * as ts from "../../ts7/adapter.js";
import { defineHelper } from "./helper-fn.js";
import { readVoid } from "./void-narrow.js";

const NOT_CONVERTED = "a '() => void' function's result as a library method's argument, where the function returned an object, is not supported yet [SC1090 at a read of the result]";

/** The voidResult `e`, lowered from `node`, as an argument of type `to`, or
 * `absent` (a literal) where it is undefined. An object stops the program by
 * name: its own `valueOf` would run here, before the arguments after it. */
export function voidArgument(L: Lowerer, e: IrExpr, node: ts.Node, to: IrType, absent: IrExpr): IrExpr {
  if (to.kind !== "f64" && to.kind !== "string") throw new Error(`void-argument: an argument of type '${to.kind}'`);
  const { loc } = e;
  const text = to.kind === "string";
  const callee = defineHelper(L, `void.argument:${to.kind}`, loc, { params: [DYN, to], ret: to }, (_, value, dflt) => [
    { kind: "if", cond: { kind: "dynTest", test: "undefined", value: value!, type: BOOL, loc }, then: [{ kind: "return", value: dflt!, loc }], else_: null, loc },
    ...(["string", "number", "boolean", "null"] as const).map((test) => ({
      kind: "if" as const,
      cond: { kind: "dynTest" as const, test, value: value!, type: BOOL, loc },
      then: [{
        kind: "return" as const,
        value: text ? ensureString(L, value!, node) : { kind: "libCall" as const, fn: "dyn.toNumber" as const, args: [value!], type: F64, loc },
        loc,
      }],
      else_: null,
      loc,
    })),
    { kind: "runtimeFence", code: "SC1090", message: NOT_CONVERTED, loc },
    { kind: "return", value: text ? { kind: "strLit", value: "", type: STRING, loc } : { kind: "numLit", value: 0, type: F64, loc }, loc },
  ]);
  return { kind: "call", callee, args: [readVoid(L, e), absent], type: to, loc };
}
