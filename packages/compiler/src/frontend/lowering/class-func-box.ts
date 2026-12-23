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
import { onGenericTwinValue } from "./calls/generic-twins.js";
import { recordFieldArm } from "./island-views/field-arm.js";
import { BOOL, JSVAL, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";

/** Does `t` mention a class instance anywhere a function signature
 * crossing into dynamic code would need it converted? */
function mentionsClass(L: Lowerer, t: IrType): boolean {
  if (viewableClass(L, t) !== null || userErrorClass(L, t)) return true;
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => viewableClass(L, a) !== null);
  return false;
}

/** Is a function of type `ft` one the host box cannot carry as it is
 * (functions over instances, and functions whose own function-typed
 * parameters, a `write` callback handed back in, have no direct marshal)? */
export function takesClassBox(L: Lowerer, ft: IrType & { kind: "func" }): boolean {
  return ft.rest !== true && (ft.params.some((p) => mentionsClass(L, p) || p.kind === "func") || mentionsClass(L, ft.ret));
}

/** The body of an adapter taking dynamic arguments (`a.0`, `a.1`, ...) for a
 * function of type `ft`: each argument checked into its parameter's type,
 * `call` made with them, its result lifted. Null when a parameter has no
 * conversion. */
export function adapterBody(L: Lowerer, ft: IrType & { kind: "func" }, call: (args: IrExpr[]) => IrExpr, loc: SrcLoc): IrStmt[] | null {
  const args: IrExpr[] = [];
  for (const [i, p] of ft.params.entries()) {
    const a = exitArg(L, { kind: "varRef", localId: `a.${i}`, type: JSVAL, loc }, p);
    if (a === null) return null;
    args.push(a);
  }
  const result = call(args);
  return ft.ret.kind === "void"
    ? [{ kind: "exprStmt", expr: result, loc }, { kind: "return", value: undef(loc), loc }]
    : [{ kind: "return", value: liftOut(L, result, loc), loc }];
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
  // Everything else keeps its ordinary box.
  if (!force && !takesClassBox(L, ft)) return null;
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
    const params = ft.params.map((_, i) => ({ localId: `a.${i}`, name: `a${i}`, type: JSVAL as IrType }));
    // the box is transparent: the function runs with the box call's own
    // receiver (a dynamic method call binds it), not the plain-call bracket
    const body = adapterBody(L, ft, (args) => ({ kind: "callValue", callee: f(), args, type: ft.ret, keepThis: true, loc }), loc);
    if (body === null) {
      L.jsinHelpers.delete(key);
      return null;
    }
    const cap = { localId: "f.0", name: "f", type: ft as IrType };
    const capLocal = { id: "f.0", name: "f", type: ft as IrType, mutable: false as const, boxed: true as const };
    const innerT: IrType = { kind: "func", params: params.map(() => JSVAL), ret: JSVAL };
    // The value a box over the held function is; `same` where it has that
    // function's identity.
    const boxed = (inner: string, same: boolean): IrStmt => {
      L.liftedFns.push({
        name: inner,
        params,
        returnType: JSVAL,
        captures: [cap],
        ...(same ? { adapterOf: "f.0" } : {}),
        locals: [capLocal, ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true }))],
        body,
        loc,
      });
      return { kind: "return", value: { kind: "jsMarshal", value: { kind: "closure", fnName: inner, captures: ["f.0"], type: innerT, loc }, type: JSVAL, loc }, loc };
    };
    const helperBody: IrStmt[] = [];
    const own = boxed(`${name}.fn`, false);
    // GH #870: a generic function held by an `any` slot and a typed one is
    // one function, so a box over it has its identity (SEMANTICS.md S165).
    // Which function a box holds is known only as it is made, so it asks.
    // Every other function's box is its own (GH #14, GH #224): two
    // closures of one function without captures share the closure value,
    // and only their boxes tell them apart.
    let twin: IrStmt | null = null;
    onGenericTwinValue(L, (value) => {
      twin ??= boxed(`${name}.same`, true);
      helperBody.unshift({ kind: "if", cond: { kind: "bin", op: "===", left: f(), right: value, type: BOOL, loc }, then: [twin], else_: null, loc });
    });
    helperBody.push(own);
    L.liftedFns.push({ name, params: [cap], returnType: JSVAL, locals: [capLocal], body: helperBody, loc });
  }
  return { kind: "call", callee: name, args: [e], type: JSVAL, loc };
}
