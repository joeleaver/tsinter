/* The class-aware function box: a typed function crossing into a dynamic
 * slot whose signature the host box cannot carry as it is — class
 * instances in its parameters or result, function-typed parameters, or
 * (forced) any signature with no other dynamic form — becomes an adapter
 * that takes dynamic arguments and answers its result lifted. Split from
 * class-views.ts, whose views it serves. */
import type { Lowerer } from "./lowerer.js";
import { exitArg, liftOut } from "./class-view-calls.js";
import { undef, userErrorClass, viewableClass } from "./class-views.js";
import { isTypedComposite } from "./island-views/shared.js";
import { recordFieldArm } from "./island-views/field-arm.js";
import { JSVAL, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";

/** Does `t` mention a class instance anywhere a function signature
 * crossing into dynamic code would need it converted? */
function mentionsClass(L: Lowerer, t: IrType): boolean {
  if (viewableClass(L, t) !== null || userErrorClass(L, t)) return true;
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => viewableClass(L, a) !== null);
  return false;
}

/** A typed function whose parameters or result carry class instances,
 * crossing into a dynamic slot (a callback handed to JS `Array.map` over
 * an `any[]`, a hook stored in a JS array): the function boxes as an
 * adapter taking dynamic arguments — each checked into the parameter's
 * type, an instance unwrapped from its view — and answering its result
 * lifted (an instance as its view). Null when the signature has no class
 * in it, or a part has no conversion. */
export function classFuncBox(L: Lowerer, e: IrExpr, loc: SrcLoc, force = false): IrExpr | null {
  const ft = e.type;
  if (ft.kind !== "func" || ft.rest === true) return null;
  // Functions over instances, and functions whose own function-typed
  // parameters (a `write` callback handed back in) have no direct
  // marshal: everything else keeps its ordinary box.
  if (!force && !ft.params.some((p) => mentionsClass(L, p) || p.kind === "func") && !mentionsClass(L, ft.ret)) return null;
  // A viewed record's function field whose typed-composite parameters
  // would take COPIES of the dynamic arguments (the box checks each one
  // into typed storage, a refused exit): the next arm round puts them on
  // the field arm (island-views/field-arm.ts), as the marshal path does
  // for a signature the host box can carry. A field whose signature names
  // its own record (`slice(): R | null`) comes here, not there.
  if (ft.params.some((p) => isTypedComposite(L, p))) recordFieldArm(L, e, ft);
  const key = `cfbox:${typeKey(ft)}`;
  let name = L.jsinHelpers.get(key);
  if (!name) {
    name = `%cfbox.${L.jsinHelpers.size}`;
    L.jsinHelpers.set(key, name);
    const f = (): IrExpr => ({ kind: "varRef", localId: "f.0", type: ft, loc });
    const cap = { localId: "f.0", name: "f", type: ft as IrType };
    const capLocal = { id: "f.0", name: "f", type: ft as IrType, mutable: false as const, boxed: true as const };
    const params = ft.params.map((_, i) => ({ localId: `a.${i}`, name: `a${i}`, type: JSVAL as IrType }));
    const body: IrStmt[] = [];
    const args: IrExpr[] = [];
    let ok = true;
    ft.params.forEach((p, i) => {
      const a = exitArg(L, { kind: "varRef", localId: `a.${i}`, type: JSVAL, loc }, p);
      if (a === null) ok = false;
      else args.push(a);
    });
    if (!ok) {
      L.jsinHelpers.delete(key);
      return null;
    }
    // the box is transparent: the function runs with the box call's own
    // receiver (a dynamic method call binds it), not the plain-call bracket
    const call: IrExpr = { kind: "callValue", callee: f(), args, type: ft.ret, keepThis: true, loc };
    if (ft.ret.kind === "void") body.push({ kind: "exprStmt", expr: call, loc }, { kind: "return", value: undef(loc), loc });
    else body.push({ kind: "return", value: liftOut(L, call, loc), loc });
    const inner = `${name}.fn`;
    L.liftedFns.push({
      name: inner,
      params,
      returnType: JSVAL,
      captures: [cap],
      locals: [capLocal, ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true }))],
      body,
      loc,
    });
    const innerT: IrType = { kind: "func", params: params.map(() => JSVAL), ret: JSVAL };
    L.liftedFns.push({
      name,
      params: [{ localId: "f.0", name: "f", type: ft }],
      returnType: JSVAL,
      locals: [capLocal],
      body: [{ kind: "return", value: { kind: "jsMarshal", value: { kind: "closure", fnName: inner, captures: ["f.0"], type: innerT, loc }, type: JSVAL, loc }, loc }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [e], type: JSVAL, loc };
}
