/* Listener arguments at registration/removal sites: how a listener is
 * dyn-flavored (dynListenerFlavor), the checked-dynamic registration
 * through an interned helper (lowerDynListenerCall), and the static
 * listener argument checked against the event's tuple
 * (lowerListenerArg). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType } from "../binding-types.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  canBoxFuncIntoDyn,
  canConvertToDyn,
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  isUnitType,
  STRING,
  SrcLoc,
  typeEquals,
  typeKey,
  VOID,
} from "../../../ir/nodes.js";
import { undefFnParamGuard } from "../exprs/undef-guards.js";
import { META_EVENTS, strLit, boolLit } from "./shared.js";

/** How a listener argument is dyn-flavored: "dyn" for a checked-dynamic
 * VALUE (a mustCall wrapper, a listener that rode an untyped binding),
 * "func" for a function whose parameters include dyn (the JS lane's
 * unannotated listeners — their checker type is any). Null for everything
 * else (the static path, with its own diagnostics). */
export function dynListenerFlavor(L: Lowerer, node: ts.Expression): "dyn" | "func" | null {
  let t: IrType | null;
  try {
    const ct = L.typeOf(node);
    // The JS declaration fallback is what the EXPRESSION lowering applies
    // to inference residue (an inline `(a) => {}` maps null as a checker
    // type but lowers as a dyn-parameter function) — classify by the same
    // rule, so the flavor always matches what lowerExpr will produce.
    t = L.mapTypeOf(ct) ?? dynFallbackType(L, node, ct);
  } catch {
    return null;
  }
  if (t?.kind === "dyn") return "dyn";
  if (t?.kind === "func") return t.params.some((p) => p.kind === "dyn" || (L.sharedDynamic && p.kind === "jsval")) ? "func" : null;
  // A statically-known NON-function listener (a literal number, a record,
  // null): route it through the dyn path too — the registration helper's
  // checkListener throws Node's exact ERR_INVALID_ARG_TYPE TypeError
  // (the TS lane never reaches this: tsc rejects the argument first).
  if (t && t.kind !== "jsval" && (isUnitType(t) || canConvertToDyn(t, (id) => L.shapes.get(id), (id) => L.unions.get(id)))) {
    return "dyn";
  }
  return null;
}

/** A dyn-flavored listener registration/removal (the JS lane's unannotated
 * listeners, and mustCall-style wrapped ones): the listener registers as a
 * checked-dynamic value through an interned helper —
 *
 *   %emitter.onDyn.<n>(recv, name, cb, once, prepend) {
 *     emitter.checkListener(cb);          // Node's ERR_INVALID_ARG_TYPE
 *     const a: (tuple) => void = cb;      // dynCheck: the boxing adapter
 *     return emitter.onDyn(recv, name, cb, a, once, prepend);
 *   }
 *
 * The dynCheck adapter boxes each emitted tuple argument to dyn and calls
 * the original through the checked-dynamic call machinery — JS-exact
 * arity (parameters past the tuple read undefined, extra arguments are
 * ignored). The runtime entry registers the ADAPTER for dispatch but
 * keeps the ORIGINAL (the dyn box's underlying closure) as the entry's
 * identity, so off/removeListener and listenerCount(name, fn) match it.
 * The helper shape exists because cb must evaluate ONCE and feed both
 * roles. Fenced honestly: tuple positions that cannot box to dyn (class
 * payloads — 'error' events), and the meta events (Node passes the
 * listener FUNCTION second, which has no dyn conversion — a dyn listener
 * reading it would see undefined). */
export function lowerDynListenerCall(
  L: Lowerer,
  member: string,
  name: string,
  tuple: IrType[],
  receiver: IrExpr,
  cbNode: ts.Expression,
  flavor: "dyn" | "func",
  registering: boolean,
  once: boolean,
  prepend: boolean,
  loc: SrcLoc,
  /** Stream 'data': the adapter registers through emitter.onDataDyn so
   * the backend emits the two-slot DATA thunk (box by runtime tag); the
   * tuple is [DYN] — the adapter passes the boxed chunk through. */
  streamData: boolean,
): IrExpr {
  if (META_EVENTS.has(name)) {
    L.noLowering(
      `'${member}' of '${name}' with a checked-dynamic listener`,
      cbNode,
      "Node passes the listener FUNCTION as the meta event's second argument, which has no dynamic conversion — annotate the listener's parameter as a string",
    );
  }
  const getRecord = (id: string) => L.shapes.get(id);
  const getUnion = (id: string) => L.unions.get(id);
  for (let i = 0; i < tuple.length; i++) {
    const p = tuple[i]!;
    if (p.kind !== "dyn" && !canConvertToDyn(p, getRecord, getUnion)) {
      L.noLowering(
        `'${member}' of '${name}' with a checked-dynamic listener`,
        cbNode,
        `the event's argument ${i} is '${L.fmt(p)}', which cannot box into a dynamic value — annotate the listener's parameters with the emitted types`,
      );
    }
  }
  let cbDyn: IrExpr;
  if (flavor === "dyn") {
    const v = L.lowerExpr(cbNode);
    if (v.type.kind === "dyn") {
      cbDyn = v;
    } else if (v.kind === "unitLit" || canConvertToDyn(v.type, getRecord, getUnion)) {
      // A non-dyn residue the classification saw as dynamic (a literal
      // null/undefined listener, a convertible scalar): box it — the
      // checkListener call answers with Node's exact TypeError.
      cbDyn = { kind: "dynFrom", value: v, type: DYN, loc };
    } else {
      L.noLowering(`'${member}' with a non-function listener`, cbNode);
    }
  } else {
    const cb = L.lowerExpr(cbNode);
    if (cb.type.kind !== "func" || !canBoxFuncIntoDyn(cb.type, getRecord, getUnion)) {
      L.noLowering(
        `'${member}' with a listener of this signature`,
        cbNode,
        "a checked-dynamic listener's own parameters and return must box across the dynamic boundary",
      );
    }
    cbDyn = { kind: "dynFrom", value: cb, type: DYN, loc };
  }
  const recvT = receiver.type;
  const adapterT: IrType = { kind: "func", params: tuple, ret: VOID };
  const onFn = streamData ? "emitter.onDataDyn" as const : "emitter.onDyn" as const;
  const key = registering
    ? `${onFn}:${typeKey(recvT)}:${typeKey(adapterT)}`
    : `emitter.offDyn:${typeKey(recvT)}`;
  const existing = L.arrHofHelpers.get(key);
  let helper = existing;
  if (!helper) {
    helper = `%emitter.${registering ? "onDyn" : "offDyn"}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const check: IrStmt = {
      kind: "exprStmt",
      expr: { kind: "libCall", fn: "emitter.checkListener", args: [ref("cb.0", DYN)], type: VOID, loc },
      loc,
    };
    const params = [
      { localId: "r.0", name: "r", type: recvT },
      { localId: "n.0", name: "n", type: STRING },
      { localId: "cb.0", name: "cb", type: DYN },
      ...(registering
        ? [
            { localId: "o.0", name: "o", type: BOOL },
            { localId: "p.0", name: "p", type: BOOL },
          ]
        : []),
    ];
    const locals = params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false }));
    let body: IrStmt[];
    if (registering) {
      locals.push({ id: "a.0", name: "a", type: adapterT, mutable: false });
      body = [
        check,
        { kind: "varDecl", localId: "a.0", init: { kind: "dynCheck", value: ref("cb.0", DYN), type: adapterT, loc }, loc },
        {
          kind: "return",
          value: {
            kind: "libCall",
            fn: onFn,
            args: [ref("r.0", recvT), ref("n.0", STRING), ref("cb.0", DYN), ref("a.0", adapterT), ref("o.0", BOOL), ref("p.0", BOOL)],
            type: recvT,
            loc,
          },
          loc,
        },
      ];
    } else {
      body = [
        check,
        {
          kind: "return",
          value: {
            kind: "libCall",
            fn: "emitter.offDyn",
            args: [ref("r.0", recvT), ref("n.0", STRING), ref("cb.0", DYN)],
            type: recvT,
            loc,
          },
          loc,
        },
      ];
    }
    L.liftedFns.push({ name: helper, params, returnType: recvT, locals, body, loc });
  }
  return {
    kind: "call",
    callee: helper,
    args: registering
      ? [receiver, strLit(name, loc), cbDyn, boolLit(once, loc), boolLit(prepend, loc)]
      : [receiver, strLit(name, loc), cbDyn],
    type: recvT,
    loc,
  };
}

/** A listener argument: lowered, checked void-returning, and its
 * parameters checked as a typeEquals PREFIX of the event tuple. */
export function lowerListenerArg(
  L: Lowerer,
  member: string,
  name: string,
  node: ts.Expression,
  tuple: IrType[],
): IrExpr {
  // Unannotated non-empty parameter lists have no static types (checker
  // `any`; dyn in JS sources) — say so before the blanket type fence speaks.
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.parameters.length > 0) {
    for (const p of node.parameters) {
      if (p.type === undefined && ts.isIdentifier(p.name)) {
        const mapped = (() => {
          try {
            return L.mapTypeOf(L.typeOf(p.name));
          } catch {
            return null;
          }
        })();
        if (mapped === null || mapped.kind === "dyn" || mapped.kind === "jsval") {
          L.noLowering(
            `'${member}' listeners with unannotated parameters`,
            p,
            "EventEmitter's declared listener type is (...args: any[]) — annotate each parameter with the emitted argument's type",
          );
        }
      }
    }
  }
  // GH #104 (SEMANTICS.md S119): a listener slot holding undefined is
  // Node's ERR_INVALID_ARG_TYPE for "listener".
  const cb = undefFnParamGuard(L, L.lowerExpr(node), "listener", locOf(node));
  if (cb.type.kind !== "func") {
    L.noLowering(`'${member}' with a non-function listener`, node);
  }
  const cbT = cb.type as IrType & { kind: "func" };
  // Node ignores listener return values, so value-returning listeners
  // (expression-body arrows, mustCall wrappers) register fine — the
  // emitted invoke adapter calls through the listener's true signature
  // and discards (releasing refcounted results). An async listener's
  // promise is abandoned unobserved (SEMANTICS.md).
  if (META_EVENTS.has(name) && cbT.params.length > 1) {
    L.noLowering(
      `'${name}' listeners taking the listener-function argument`,
      node,
      "meta-event listeners take at most the event name (the listener argument has no unified static type)",
    );
  }
  if (cbT.params.length > tuple.length) {
    L.noLowering(
      `a '${name}' listener declaring ${cbT.params.length} parameters where the event's tuple has ${tuple.length}`,
      node,
      "listeners may declare a prefix of the event's emitted arguments",
    );
  }
  for (let i = 0; i < cbT.params.length; i++) {
    if (!typeEquals(cbT.params[i]!, tuple[i]!)) {
      L.noLowering(
        `a '${name}' listener whose parameter ${i} is '${L.fmt(cbT.params[i]!)}' where the event's tuple has '${L.fmt(tuple[i]!)}'`,
        node,
        "every emit site and listener of one event name must agree on one argument tuple",
      );
    }
  }
  return cb;
}
