/* Dyn method receivers: a validated string receiver, and filter and flatMap
 * on a dyn array. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, IrExpr, IrStmt, IrType, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { dynFilterHelper, dynFlatMapHelper, dynRecvThrows } from "../lower-dyn-walks.js";
import { hofCallbackArg } from "./hof.js";

/* ── dyn METHOD receivers ──────────────────────────────────────────────────
 * Method calls on `unknown`/JSON.parse-derived receivers (`pkg.name
 * .replace(...)`, `ws.packages.filter(...)`): validate the receiver's dyn
 * kind, extract, then ride the STATIC method machinery — the dyn boundary's
 * trust-but-VERIFY stance extended to receivers. A receiver of the wrong
 * kind throws the catchable Node-shaped TypeError V8 would ("x.replace is
 * not a function"; nullish receivers throw the property-READ message,
 * "Cannot read properties of undefined (reading 'replace')"). */

/** The interned `%dyn.recvstr` helper: validate a dyn receiver as a STRING
 * and extract it (+1), or throw the Node-shaped TypeError. One helper for
 * the whole module — the method name and access text ride as arguments. */
  function dynRecvStringHelper(L: Lowerer, loc: SrcLoc): string {
    const key = "dynrecv:string";
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = "%dyn.recvstr";
    L.arrHofHelpers.set(key, name);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const d = ref("d.0", DYN);
    const body: IrStmt[] = [
      {
        kind: "if",
        cond: { kind: "dynTest", test: "string", value: d, type: BOOL, loc },
        then: [{ kind: "return", value: { kind: "dynCheck", value: d, type: STRING, loc }, loc }],
        else_: null,
        loc,
      },
      ...dynRecvThrows(d, ref("m.0", STRING), ref("full.0", STRING), loc),
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "d.0", name: "d", type: DYN },
        { localId: "m.0", name: "m", type: STRING },
        { localId: "full.0", name: "full", type: STRING },
      ],
      returnType: STRING,
      locals: [
        { id: "d.0", name: "d", type: DYN, mutable: false },
        { id: "m.0", name: "m", type: STRING, mutable: false },
        { id: "full.0", name: "full", type: STRING, mutable: false },
      ],
      body,
      loc,
    });
    return name;
  }

/** The validated-STRING extraction of a dyn method receiver — the receiver
 * expression the string/regex method lowerings consume. */
  export function dynStringReceiver(L: Lowerer, recv: IrExpr, access: ts.PropertyAccessExpression): IrExpr {
    const loc = locOf(access);
    const helper = dynRecvStringHelper(L, loc);
    return {
      kind: "call",
      callee: helper,
      args: [
        recv,
        { kind: "strLit", value: access.name.text, type: STRING, loc },
        { kind: "strLit", value: access.getText(), type: STRING, loc },
      ],
      type: STRING,
      loc,
    };
  }

/** `d.filter(pred)` on a dyn receiver: the receiver must BE a dyn array
 * (else the Node-shaped TypeError above); the predicate runs per element
 * over the dyn value, and each SURVIVOR is validated-extracted into the
 * result's element type T — the type the checker already committed the
 * call to (the contextual `RouteMapping[]`/`string[]` slot). Extraction is
 * the checked-cast machinery: a survivor that doesn't fit T throws the
 * catchable TypeError instead of misreading (a LYING predicate is the only
 * way there). The result is a fresh STATIC array of extracted copies —
 * the dyn boundary's marshal-copy stance (SEMANTICS.md). Null when the
 * call shape isn't claimable (the method-call fence stays). */
  export function lowerDynArrayFilterCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    recv: IrExpr,): IrExpr | null {
    if (call.arguments.length !== 1) return null;
    const argNode = call.arguments[0]!;
    const loc = locOf(call);
    // The result element type, from what the call flows INTO: the
    // contextual array (or the single array arm of a contextual union —
    // the `string[] | null` return slot), falling back to a type-guard
    // predicate's target (`(r: unknown) => r is T`). Both are tsc's own
    // verdicts on the element; the runtime check makes them honest.
    let elemT: IrType | null = null;
    const ctx = L.checker.getContextualType(call);
    const ctxIr = ctx ? L.mapTypeOf(ctx) : null;
    if (ctxIr?.kind === "array") elemT = ctxIr.elem;
    if (!elemT && ctxIr?.kind === "union") {
      const def = L.unions.get(ctxIr.unionId);
      const arrayArms = def ? def.arms.filter((a) => a.kind === "array") : [];
      if (arrayArms.length === 1 && arrayArms[0]!.kind === "array") elemT = arrayArms[0]!.elem;
    }
    if (!elemT) {
      const sigs = L.checker.getCallSignatures(L.typeOf(argNode));
      const pred = sigs.length === 1 ? L.checker.getTypePredicateOfSignature(sigs[0]!) : undefined;
      if (pred?.type) elemT = L.mapTypeOf(pred.type);
    }
    if (!elemT || !L.checkable(elemT)) {
      // No JSON-representable destination (`const failed = checks.filter(
      // fn)` in untyped JS — test/common's runCallChecks): the result
      // STAYS in the checked-dynamic tree — the runtime prototype dispatch (scr_dyn_invoke)
      // runs the real filter over the dyn array and the survivors keep
      // their dyn selves, no extraction needed. The typed-destination path
      // above stays preferred: it hands back a real T[].
      return null;
    }
    const { fnArg, arity } = hofCallbackArg(L, argNode, [DYN], DYN);
    if (fnArg.type.ret.kind !== "bool") L.badType(argNode, L.typeOf(argNode));
    const helper = dynFilterHelper(L, elemT, arity, loc);
    return {
      kind: "call",
      callee: helper,
      args: [
        recv,
        fnArg,
        { kind: "strLit", value: access.name.text, type: STRING, loc },
        { kind: "strLit", value: access.getText(), type: STRING, loc },
      ],
      type: arrayOf(elemT),
      loc,
    };
  }

/** `.flatMap(f)` on a dyn ('unknown'/`any[]`-narrowed) receiver where the
   * callback returns a STATIC array (`parsed.flatMap((v) => typeof v ===
   * "string" ? parseTldList(v) : [])` — the tlds-file shape): the checked-dynamic tree
   * array walks element-by-element, the callback sees each element as the
   * dyn value `unknown` code sees, and its typed results concatenate —
   * depth-1 flatten by construction, no validation needed on the results
   * (they are already typed; only the RECEIVER is dynamic). Non-array
   * receivers throw the Node-shaped TypeError. Callbacks returning
   * NON-array values (JS would keep them as single elements) or dynamic
   * results keep the fence — nothing drives them yet. */
  export function lowerDynArrayFlatMapCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    recv: IrExpr,): IrExpr | null {
    if (call.arguments.length !== 1) return null;
    const argNode = call.arguments[0]!;
    const loc = locOf(call);
    // A callback whose result type is `any[]` (paperclip's
    // `([, value]) => (Array.isArray(value) ? value : [value])`: an array
    // of whatever the dynamic element held) has no static return type: it
    // returns the dynamic value, and the dynamic flatMap below decides per
    // element whether it spreads, as Node does.
    if (L.sharedDynamic && !L.engine && (ts.isArrowFunction(argNode) || ts.isFunctionExpression(argNode)) && !L.lambdaRetOverrides.has(argNode)) {
      const sig = L.checker.getCallSignatures(L.checker.getTypeAtLocation(argNode))[0];
      const retT = sig !== undefined ? L.checker.getReturnTypeOfSignature(sig) : undefined;
      const anyEl = retT !== undefined && L.checker.isArrayType(retT) &&
        (L.checker.getTypeArguments(retT as ts.TypeReference)[0]!.flags & ts.TypeFlags.Any) !== 0;
      if (anyEl && L.mapTypeOf(retT!) === null) L.lambdaRetOverrides.set(argNode, DYN);
    }
    const { fnArg, arity } = hofCallbackArg(L, argNode, [DYN], DYN);
    const ret = fnArg.type.ret;
    if (ret.kind !== "array") {
      // A DYNAMIC-returning callback (`plugins.flatMap((plugin) =>
      // plugin.languages ?? [])` — the getSupportInfo shape, where the
      // callback's members ride the checked-dynamic tree): the call dispatches on the
      // RECEIVER's runtime kind (dynInvoke) with the callback boxed —
      // a wrapped ISLAND receiver runs the ENGINE's own JS-exact
      // Array.prototype.flatMap (the routed-ops lane), a native dyn
      // array runs the runtime's flatMap, and non-arrays throw Node's
      // TypeError. The result stays dyn, checked per use.
      if (ret.kind === "dyn" || ret.kind === "jsval") {
        const boxed: IrExpr = { kind: "dynFrom", value: fnArg, type: DYN, loc };
        return {
          kind: "dynInvoke",
          recv,
          method: "flatMap",
          calleeName: access.getText(),
          args: [boxed],
          type: DYN,
          loc,
        };
      }
      L.unsupported(
        "SC1090",
        call,
        `'.flatMap' on 'unknown' receivers whose callback returns '${L.fmt(ret)}' ` +
          `(only callbacks returning a typed ARRAY compile — the results concatenate ` +
          `without validation; return one-element/empty arrays instead of bare values)`,
      );
    }
    const helper = dynFlatMapHelper(L, ret.elem, arity, loc);
    return {
      kind: "call",
      callee: helper,
      args: [
        recv,
        fnArg,
        { kind: "strLit", value: access.name.text, type: STRING, loc },
        { kind: "strLit", value: access.getText(), type: STRING, loc },
      ],
      type: arrayOf(ret.elem),
      loc,
    };
  }
