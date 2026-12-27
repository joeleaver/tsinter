/* Calls through a constant that names a library static
 * (`const seal = Object.preventExtensions; seal(o)`, types/static-alias.ts).
 * The call is the static's own, with one difference: the constant may spell
 * its own type, and then the call's result has that type. */
import * as ts from "../../ts7/adapter.js";
import { typeEquals, type IrExpr } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { lowerObjectStaticMember } from "./object-static.js";

/** Whether nothing reads the call's result. */
function discarded(call: ts.CallExpression): boolean {
  let n: ts.Node = call;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  return ts.isExpressionStatement(n.parent);
}

/** The call when its callee names such a constant, undefined otherwise. */
export function lowerStaticAliasCall(L: Lowerer, call: ts.CallExpression): IrExpr | undefined {
  const alias = call.questionDotToken === undefined ? L.staticAliases.ofCallee(call.expression) : null;
  if (alias === null) return undefined;
  const name = `${alias.owner}.${alias.member}`;
  const value = alias.owner === "Object" ? lowerObjectStaticMember(L, call, alias.member) : null;
  if (value === null) {
    return L.unsupported("SC1090", call, `${name} called through '${call.expression.getText()}' with these arguments`);
  }
  const sig = L.checker.getResolvedSignature(call);
  const decl = sig === undefined ? undefined : L.checker.signatureDeclaration(sig);
  // The library's own signature: exactly the direct call.
  if (decl !== undefined && L.isStdlibFile(decl.getSourceFile())) return value;
  if (discarded(call)) return value;
  const declared = L.mapTypeOf(L.typeOf(call));
  if (declared !== null && typeEquals(declared, value.type)) return value;
  // A fresh literal argument was built as the slot the result flows into
  // (types/fresh-literal-slot.ts): the value is that slot's already.
  const context = L.checker.getContextualType(call);
  const slot = context === undefined ? null : L.mapTypeOf(context);
  if (slot !== null && typeEquals(slot, value.type)) return value;
  // A slot that holds the value itself: `unknown`, or a union with an arm of
  // its type. Any other declared type would need a copy, which is a second,
  // unfrozen object.
  const holds = declared !== null &&
    (declared.kind === "dyn" || declared.kind === "jsval" ||
      (declared.kind === "union" && (L.unions.get(declared.unionId)?.arms ?? []).some((a) => typeEquals(a, value.type))));
  if (!holds) {
    return L.unsupported("SC1090", call, `the value of ${name} called through '${call.expression.getText()}', whose declared result type is not the argument's`);
  }
  return L.coerceInto(call, value, declared);
}
