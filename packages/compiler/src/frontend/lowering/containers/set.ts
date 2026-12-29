/* Set methods: forEach, and the set-combining methods (union and friends). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { noteDropped } from "../thenables/dropped-arguments.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrSetIntrinsicMethod,
  IrStmt,
  IrType,
  SrcLoc,
  VOID,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { SET_COMBINE_METHODS, SET_METHODS } from "../surfaces/methods.js";
import { undefFnArgGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { present, presentRecv } from "../exprs/present.js";
import { probeLower } from "../exprs/probes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { refuseVariadicCallback } from "./hof.js";
import { receiverResult } from "./map.js";

/** Ambient Set method calls — Map's lowering with the value slot gone.
   * `add`/`has`/`delete`/`clear` lower to setIntrinsic; `forEach` desugars
   * like Map's over the shared iteration primitives. Null when this isn't
   * an ambient Set method call. */
  export function lowerSetMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    if (!SET_METHODS.has(name) && !SET_COMBINE_METHODS.has(name)) return null;
    let receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    // The identity-Set idiom (JS): the CHECKER type is an unmappable
    // Set<union-of-signatures>, but the VALUE lowered as a real Set of
    // identity tokens (the new-Set probe) — the lowered receiver's type
    // is the honest dispatch key.
    if (receiverIr === null && isJsSourceFile(access.getSourceFile())) {
      const probed = probeLower(L, access.expression);
      if (probed?.type.kind === "set") receiverIr = probed.type;
    }
    if (receiverIr?.kind !== "set") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    // The lib's `add` returns the Set (chaining typechecks); the lowered
    // add is a void statement — fence chained receivers like Map's set.
    if (receiver.type.kind !== "set") {
      L.noLowering(
        "chained Set method calls",
        access.expression,
        "the lowered add() produces no value — call each add(v) as its own statement",
      );
    }
    // The Set in hand decides the slot, as for a Map (map.ts, GH #735).
    const setT = receiver.type;
    if (name === "forEach" && call.arguments.length !== 1) {
      L.noLowering(
        `.forEach with ${call.arguments.length} arguments`,
        call,
        "the thisArg parameter has no lowering — use an arrow function",
      );
    }
    if (SET_COMBINE_METHODS.has(name)) {
      return lowerSetCombineCall(L, call, name, presentRecv(access, receiver), setT);
    }
    if (name === "add") {
      const v = L.lowerExprExpecting(call.arguments[0]!, setT.elem);
      return receiverResult(L, call, access, receiver, loc, (r) => ({ kind: "setIntrinsic", method: "add", receiver: r, args: [v], type: VOID, loc }));
    }
    if (name === "has" || name === "delete") {
      const v = L.lowerExprExpecting(call.arguments[0]!, setT.elem);
      return { kind: "setIntrinsic", method: name, receiver, args: [v], type: BOOL, loc };
    }
    if (name === "clear") {
      return { kind: "setIntrinsic", method: "clear", receiver, args: [], type: VOID, loc };
    }
    // forEach
    return L.lowerSetForEachCall(call, presentRecv(access, receiver), setT);
  }

/** `s.forEach(fn)` — Map's desugar shape over the set primitives. JS
   * passes (value, value, set): the second parameter IS the element again,
   * so both one- and two-parameter callbacks receive elem-typed arguments
   * (iterKey read once, passed twice). Same live-iteration bracketing. */
  export function lowerSetForEachCall(L: Lowerer, call: ts.CallExpression,
    receiver: IrExpr,
    setT: IrType & { kind: "set" },): IrExpr {
    const loc = locOf(call);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const fnArg = L.lowerExpr(argNode);
    refuseVariadicCallback(L, argNode, fnArg, "Set.prototype.forEach");
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      !fnArg.type.params.every((p) => typeEquals(p, setT.elem))
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    const arity = fnArg.type.params.length;
    const fnRet = fnArg.type.ret;
    const key = `${typeKey(setT.elem)}:${arity}:${typeKey(fnRet)}`;
    let helper = L.setHofHelpers.get(key);
    if (!helper) {
      helper = `%set.forEach.${L.setHofHelpers.size}`;
      L.setHofHelpers.set(key, helper);
      L.liftedFns.push(L.buildSetForEachFn(helper, setT, arity, fnRet, loc));
    }
    return { kind: "call", callee: helper, args: [receiver, undefFnArgGuard(L, fnArg, loc)], type: VOID, loc }; // GH #104: IsCallable
  }

/** The loop body of the Set.forEach desugar — buildMapForEachFn with
   * iterKey as the (single) element read:
   *
   *   s.iterEnter();
   *   try {
   *     for (i = 0; i < s.iterCount; i++) {
   *       if (s.iterLive(i)) { v = s.iterKey(i); f(v, v); }
   *     }
   *   } finally { s.iterExit(); }
   */
  export function buildSetForEachFn(L: Lowerer, name: string,
    setT: IrType & { kind: "set" },
    arity: number,
    fnRet: IrType,
    loc: SrcLoc,): IrFunction {
    const elem = setT.elem;
    const fnT = funcOf(Array.from({ length: arity }, () => elem), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const iter = (
      method: "iterCount" | "iterLive" | "iterKey" | "iterEnter" | "iterExit",
      args: IrExpr[],
      type: IrType,
    ): IrExpr => ({
      kind: "setIntrinsic",
      method,
      receiver: ref("m.0", setT),
      args,
      type,
      loc,
    });
    const locals: IrLocal[] = [
      { id: "m.0", name: "m", type: setT, mutable: true },
      { id: "f.0", name: "f", type: fnT, mutable: true },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ];
    const visitBody: IrStmt[] = [];
    const callArgs: IrExpr[] = [];
    if (arity >= 1) {
      locals.push({ id: "v.0", name: "v", type: elem, mutable: false });
      visitBody.push({
        kind: "varDecl",
        localId: "v.0",
        init: iter("iterKey", [ref("i.0", F64)], elem),
        loc,
      });
      for (let i = 0; i < arity; i++) callArgs.push(ref("v.0", elem));
    }
    visitBody.push({
      kind: "exprStmt",
      expr: noteDropped({ kind: "callValue", callee: ref("f.0", fnT), args: callArgs, type: fnRet, loc }, iter("iterKey", [ref("i.0", F64)], elem)),
      loc,
    });
    const loop: IrStmt = {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: {
        kind: "bin",
        op: "<",
        left: ref("i.0", F64),
        right: iter("iterCount", [], F64),
        type: BOOL,
        loc,
      },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
        loc,
      },
      body: [
        {
          kind: "if",
          cond: iter("iterLive", [ref("i.0", F64)], BOOL),
          then: visitBody,
          else_: null,
          loc,
        },
      ],
      loc,
    };
    const body: IrStmt[] = [
      { kind: "exprStmt", expr: iter("iterEnter", [], VOID), loc },
      {
        kind: "tryCatch",
        tryBody: [loop],
        catchBody: null,
        catchLocalId: null,
        finallyBody: [{ kind: "exprStmt", expr: iter("iterExit", [], VOID), loc }],
        loc,
      },
    ];
    return {
      name,
      params: [
        { localId: "m.0", name: "m", type: setT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: VOID,
      locals,
      body,
      loc,
    };
  }

/** The ES2025 Set composition methods (union/intersection/difference/
   * symmetricDifference/isSubsetOf/isSupersetOf/isDisjointFrom): one
   * set-like argument, desugared to an interned two-set helper loop. Only
   * a REAL Set argument of the receiver's element type lowers — the
   * desugar substitutes the builtin has/size for the spec's observable
   * calls, which is exact for Sets and wrong for anything else (a Map or
   * a custom { has, size, keys } object fences). */
  export function lowerSetCombineCall(L: Lowerer, call: ts.CallExpression,
    name: string,
    receiver: IrExpr,
    setT: IrType & { kind: "set" },): IrExpr {
    const loc = locOf(call);
    const argNode = call.arguments[0];
    if (call.arguments.length !== 1 || argNode === undefined || ts.isSpreadElement(argNode)) {
      L.noLowering(
        `Set.prototype.${name} with ${call.arguments.length} arguments`,
        call,
        "exactly one Set argument is the supported form",
      );
    }
    const other = L.lowerExpr(argNode);
    if (other.type.kind !== "set") {
      L.noLowering(
        `Set.prototype.${name} over a set-like argument of type '${L.checker.typeToString(L.typeOf(argNode))}'`,
        argNode,
        "only a real Set lowers (the argument's has/size must be the builtins) — build one first: new Set(...)",
      );
    }
    if (!typeEquals(other.type.elem, setT.elem)) {
      L.noLowering(
        `Set.prototype.${name} across element types`,
        call,
        "both sides must share ONE element type — annotate the sets to a common Set<T>",
      );
    }
    const predicate = name === "isSubsetOf" || name === "isSupersetOf" || name === "isDisjointFrom";
    const resultT: IrType = predicate ? BOOL : setT;
    const key = `${name}:${typeKey(setT.elem)}`;
    let helper = L.setHofHelpers.get(key);
    if (!helper) {
      helper = `%set.${name}.${L.setHofHelpers.size}`;
      L.setHofHelpers.set(key, helper);
      L.liftedFns.push(buildSetCombineFn(helper, name, setT, loc));
    }
    // GH #1199 (SEMANTICS.md S119): V8's check of the argument.
    // An empty receiver answers these without a look at the argument.
    const untouched = name === "isSubsetOf" || name === "isDisjointFrom" || name === "difference";
    const arg = present(other, { text: `Set.prototype.${name} argument must be an object` }, untouched);
    return { kind: "call", callee: helper, args: [receiver, arg], type: resultT, loc };
  }

/** The two-set helper bodies. No user code runs mid-walk (has/add are
   * the builtins), so the loops skip the live-iteration enter/exit
   * bracketing — nothing can compact the entries underneath them. The
   * spec's iteration orders are kept where observable: union appends the
   * receiver's elements then the argument's; intersection walks the
   * SMALLER side (the result's insertion order follows the walked side,
   * per spec's size branch); difference/symmetricDifference walk
   * receiver-then-argument. The predicates return at the first
   * counterexample.
   *
   *   union(a, b):               r = new Set; for v of a: r.add(v); for v of b: r.add(v); return r
   *   intersection(a, b):        r = new Set; walk the smaller side, keep what the other has
   *   difference(a, b):          r = new Set; for v of a: if (!b.has(v)) r.add(v)
   *   symmetricDifference(a, b): a's not-in-b, then b's not-in-a
   *   isSubsetOf(a, b):          for v of a: if (!b.has(v)) return false; return true
   *   isSupersetOf(a, b):        for v of b: if (!a.has(v)) return false; return true
   *   isDisjointFrom(a, b):      for v of a: if (b.has(v)) return false; return true
   */
  function buildSetCombineFn(name: string, method: string,
    setT: IrType & { kind: "set" },
    loc: SrcLoc,): IrFunction {
    const elem = setT.elem;
    const predicate = method === "isSubsetOf" || method === "isSupersetOf" || method === "isDisjointFrom";
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const boolLit = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
    const setOp = (recv: string, m: IrSetIntrinsicMethod, args: IrExpr[], type: IrType): IrExpr =>
      // (the call tested both sets)
      ({ kind: "setIntrinsic", method: m, receiver: { kind: "varRef", localId: recv, known: true, type: setT, loc }, args, type, loc });
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: setT, mutable: true },
      { id: "b.0", name: "b", type: setT, mutable: true },
    ];
    let nextLocal = 0;
    /* for (i = 0; i < src.iterCount; i++) if (src.iterLive(i)) { v = src.iterKey(i); <visit(v)> } */
    const loopOver = (src: string, visit: (v: IrExpr) => IrStmt[]): IrStmt => {
      const iId = `i.${nextLocal}`;
      const vId = `v.${nextLocal}`;
      nextLocal += 1;
      locals.push({ id: iId, name: "i", type: F64, mutable: true });
      locals.push({ id: vId, name: "v", type: elem, mutable: false });
      const v = ref(vId, elem);
      return {
        kind: "for",
        init: { kind: "varDecl", localId: iId, init: num(0), loc },
        cond: { kind: "bin", op: "<", left: ref(iId, F64), right: setOp(src, "iterCount", [], F64), type: BOOL, loc },
        update: {
          kind: "assign",
          localId: iId,
          value: { kind: "bin", op: "+", left: ref(iId, F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [
          {
            kind: "if",
            cond: setOp(src, "iterLive", [ref(iId, F64)], BOOL),
            then: [
              { kind: "varDecl", localId: vId, init: setOp(src, "iterKey", [ref(iId, F64)], elem), loc },
              ...visit(v),
            ],
            else_: null,
            loc,
          },
        ],
        loc,
      };
    };
    const has = (src: string, v: IrExpr): IrExpr => setOp(src, "has", [v], BOOL);
    const not = (e: IrExpr): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
    const addTo = (v: IrExpr): IrStmt =>
      ({ kind: "exprStmt", expr: { kind: "setIntrinsic", method: "add", receiver: ref("r.0", setT), args: [v], type: VOID, loc }, loc });
    const addIf = (cond: IrExpr, v: IrExpr): IrStmt[] => [{ kind: "if", cond, then: [addTo(v)], else_: null, loc }];
    const returnIf = (cond: IrExpr, value: boolean): IrStmt[] =>
      [{ kind: "if", cond, then: [{ kind: "return", value: boolLit(value), loc }], else_: null, loc }];
    const body: IrStmt[] = [];
    if (!predicate) {
      locals.push({ id: "r.0", name: "r", type: setT, mutable: false });
      body.push({ kind: "varDecl", localId: "r.0", init: { kind: "setNew", type: setT, loc }, loc });
    }
    switch (method) {
      case "union":
        body.push(loopOver("a.0", (v) => [addTo(v)]));
        body.push(loopOver("b.0", (v) => [addTo(v)]));
        break;
      case "intersection":
        body.push({
          kind: "if",
          cond: { kind: "bin", op: "<=", left: setOp("a.0", "size", [], F64), right: setOp("b.0", "size", [], F64), type: BOOL, loc },
          then: [loopOver("a.0", (v) => addIf(has("b.0", v), v))],
          else_: [loopOver("b.0", (v) => addIf(has("a.0", v), v))],
          loc,
        });
        break;
      case "difference":
        body.push(loopOver("a.0", (v) => addIf(not(has("b.0", v)), v)));
        break;
      case "symmetricDifference":
        body.push(loopOver("a.0", (v) => addIf(not(has("b.0", v)), v)));
        body.push(loopOver("b.0", (v) => addIf(not(has("a.0", v)), v)));
        break;
      case "isSubsetOf":
        body.push(loopOver("a.0", (v) => returnIf(not(has("b.0", v)), false)));
        break;
      case "isSupersetOf":
        body.push(loopOver("b.0", (v) => returnIf(not(has("a.0", v)), false)));
        break;
      case "isDisjointFrom":
        body.push(loopOver("a.0", (v) => returnIf(has("b.0", v), false)));
        break;
      default:
        throw new Error(`lowerer bug: unknown set combine method ${method}`);
    }
    body.push({ kind: "return", value: predicate ? boolLit(true) : ref("r.0", setT), loc });
    return {
      name,
      params: [
        { localId: "a.0", name: "a", type: setT },
        { localId: "b.0", name: "b", type: setT },
      ],
      returnType: predicate ? BOOL : setT,
      locals,
      body,
      loc,
    };
  }
