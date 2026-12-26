/* A function of the program with a parameter, in the place of a
 * `(v: void) => T` the program writes. The compiled type has no parameter, so
 * the adapter passes undefined for it, which loses what a caller behind
 * another type gives. Every such adapter names what it adapts
 * (IrFunction.adapterOf), and here learns to ask its caller (SEMANTICS.md
 * S172; the adapter of a dynamic function is the backend's, and asks there). */
import { funcOf, type IrModule, typeKey, VOID } from "../../../ir/nodes.js";

export function voidTakersAsk(mod: IrModule): void {
  for (const fn of mod.functions) {
    const type = funcOf([], fn.returnType);
    const adapted = fn.captures?.find((c) => c.localId === fn.adapterOf)?.type;
    if (fn.params.length > 0 || adapted?.kind !== "func" || (adapted.params.length === 0 && adapted.rest !== true) || mod.voidTakers?.has(typeKey(type)) !== true) continue;
    fn.body = [{ kind: "exprStmt", expr: { kind: "voidResolve", op: "vouched", fn: { kind: "selfRef", type, loc: fn.loc }, type: VOID, loc: fn.loc }, loc: fn.loc }, ...fn.body];
  }
}
