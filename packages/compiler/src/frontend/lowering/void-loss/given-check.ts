/* The run-time half of rule G4 (SEMANTICS.md S172): a function without
 * parameters, called where JavaScript passes it an argument, may be the
 * `resolve` of a `Promise<void>` that came out of an array, a Map, a field
 * or anything else sources.ts does not follow. Only the run knows, and asks
 * the function itself (IR `voidResolve`): a `resolve` ends the program by
 * name, any other function is called as before. */
import { type IrExpr, type IrFunction, type IrLocal, type IrModule, type IrType, typeKey } from "../../../ir/nodes.js";

type CallValue = IrExpr & { kind: "callValue" };

const LOST = "the 'resolve' of a promise of nothing was called with an argument, which tsinter would lose [SC1090]";

/** Puts the check around the function of each of `calls`, calls in `mod`. */
export function checkResolves(mod: IrModule, calls: readonly CallValue[]): void {
  const checks = new Map<string, string>();
  for (const call of calls) {
    const { callee } = call;
    const key = typeKey(callee.type);
    let name = checks.get(key);
    if (name === undefined) {
      name = `%void.given.${checks.size}`;
      checks.set(key, name);
      mod.functions.push(checkOf(name, callee.type, callee.loc));
    }
    call.callee = { kind: "call", callee: name, args: [callee], type: callee.type, loc: callee.loc };
  }
}

/** `(f) => f`, which ends the program when `f` is a `resolve`. */
function checkOf(name: string, type: IrType, loc: IrFunction["loc"]): IrFunction {
  const local: IrLocal = { id: "f.0", name: "f", type, mutable: false };
  const f: IrExpr = { kind: "varRef", localId: local.id, type, loc };
  return {
    name,
    params: [{ localId: local.id, name: local.name, type }],
    returnType: type,
    locals: [local],
    body: [
      { kind: "if", cond: { kind: "voidResolve", op: "is", fn: f, type: { kind: "bool" }, loc }, then: [{ kind: "runtimeFence", code: "SC1090", message: LOST, loc }], else_: null, loc },
      { kind: "return", value: f, loc },
    ],
    loc,
    synthesized: true,
  };
}
