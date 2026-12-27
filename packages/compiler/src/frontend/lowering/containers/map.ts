/* Map methods: set/add answering the receiver (GH #121), the iterator
 * drains, and forEach. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { noteDropped } from "../thenables/dropped-arguments.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrStmt,
  IrType,
  SrcLoc,
  VOID,
  arrayOf,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { MAP_METHODS } from "../surfaces/methods.js";
import { collectionRecv, memberRecvGuard, undefFnArgGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { knownDefined } from "../exprs/undef-values.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { refuseVariadicCallback } from "./hof.js";

/** GH #121: `Map.prototype.set` and `Set.prototype.add` answer their
 * receiver. The lowered intrinsic is a void statement, so where the call's
 * value is used (`m.set(k, v).size`, a chain, an initializer, an argument)
 * the receiver is evaluated once into a hidden local — before the
 * arguments, as in JS — and the call answers that local, which holds a
 * value once `build`'s operation has tested it. In statement position the
 * void intrinsic stands alone. */
export function receiverResult(L: Lowerer, call: ts.CallExpression, receiver: IrExpr, loc: SrcLoc,
  build: (recv: IrExpr) => IrExpr): IrExpr {
  if (!callValueUsed(call)) return build(receiver);
  const t = L.declareHiddenLocal("%recv", receiver.type);
  const read: IrExpr = { kind: "varRef", localId: t.id, type: receiver.type, loc };
  return knownDefined({
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: t.id, init: receiver, loc }, { kind: "exprStmt", expr: build(read), loc }],
    result: read,
    type: receiver.type,
    loc,
  });
}

/** False when a call's value is discarded: an expression statement, the
 * left operand of a comma, a `void` operand, a for-loop's init/update. */
export function callValueUsed(call: ts.CallExpression): boolean {
  let n: ts.Node = call;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return false;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.left === n) return false;
  if (ts.isForStatement(p) && (p.incrementor === n || p.initializer === n)) return false;
  return true;
}

/** Ambient Map method calls. `get`/`set`/`has`/`delete`/`clear` lower to
   * mapIntrinsic; `forEach` desugars to a direct call of a synthetic loop
   * function over the iteration primitives (lowerMapForEachCall). Null when
   * this isn't an ambient Map method call. tsc has already checked arity
   * and argument types against ambient/scriptc.d.ts. */
  export function lowerMapMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    if (!MAP_METHODS.has(name) && !MAP_ITER_METHODS.has(name)) return null;
    const declared = L.mapTypeOf(L.typeOf(access.expression));
    if (declared?.kind !== "map") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    // The lib's `set` returns the Map (chaining typechecks); the lowered
    // set is a void statement, so a chained receiver has no value — fence
    // it instead of emitting a void receiver.
    if (receiver.type.kind !== "map") {
      L.noLowering(
        "chained Map method calls",
        access.expression,
        "the lowered set() produces no value — call each set(k, v) as its own statement",
      );
    }
    // The Map in hand decides the slots, not the checker's spelling: in a
    // generic instance with T = unknown a parameter `m: Map<string, { a: T }>`
    // holds the caller's Map of records, where the body's own type for it
    // has dynamic values (GH #735).
    const mapT = receiver.type;
    // The lib declares a thisArg parameter on forEach; unlowered — fenced.
    if (name === "forEach" && call.arguments.length !== 1) {
      L.noLowering(
        `.forEach with ${call.arguments.length} arguments`,
        call,
        "the thisArg parameter has no lowering — use an arrow function",
      );
    }

    if (name === "get") {
      const k = L.lowerExprExpecting(call.arguments[0]!, mapT.key);
      // A dyn-valued map (values shared with dynamic code): the dyn value,
      // undefined on a miss — the checker's `V | undefined` crosses from it
      // where the use site names a type.
      if (mapT.value.kind === "dyn") {
        return { kind: "mapIntrinsic", method: "get", ...collectionRecv(L, access, receiver, [k]), args: [k], type: DYN, loc };
      }
      // The checker types the call `V | undefined`, which interns the
      // result union. `undefined` sorts LAST among all possible arm
      // typeKeys, so when V is itself a union its arms keep their tags in
      // the result union — the backend leans on that (docs/ir.md).
      const type = typeEquals(mapT, declared) ? L.irTypeOf(call) : L.withUndefinedArmOf(mapT.value) ?? mapT.value;
      if (type.kind !== "union") L.badType(call, L.typeOf(call));
      return { kind: "mapIntrinsic", method: "get", ...collectionRecv(L, access, receiver, [k]), args: [k], type, loc };
    }
    if (name === "set") {
      const k = L.lowerExprExpecting(call.arguments[0]!, mapT.key);
      const v = L.lowerExprExpecting(call.arguments[1]!, mapT.value);
      return receiverResult(L, call, receiver, loc, (r) => ({ kind: "mapIntrinsic", method: "set", ...collectionRecv(L, access, r, [k, v]), args: [k, v], type: VOID, loc }));
    }
    if (name === "has" || name === "delete") {
      const k = L.lowerExprExpecting(call.arguments[0]!, mapT.key);
      return { kind: "mapIntrinsic", method: name, ...collectionRecv(L, access, receiver, [k]), args: [k], type: BOOL, loc };
    }
    if (name === "clear") {
      return { kind: "mapIntrinsic", method: "clear", ...collectionRecv(L, access, receiver, []), args: [], type: VOID, loc };
    }
    if (MAP_ITER_METHODS.has(name)) {
      return lowerMapIterDrainCall(L, call, memberRecvGuard(L, access, receiver), mapT, name as "keys" | "values" | "entries");
    }
    // forEach
    return L.lowerMapForEachCall(call, memberRecvGuard(L, access, receiver), mapT);
  }

/** The iterator methods the lowering DOES cover — in exactly one context. */
const MAP_ITER_METHODS = new Set(["keys", "values", "entries"]);

/** `[...m.keys()]` / `[...m.values()]` / `[...m.entries()]` — the iterator
   * methods, lowered ONLY as the operand of a spread inside an array
   * literal, where JS drains the iterator on the spot. The call desugars to
   * a direct call of a synthetic drain function whose loop walks the same
   * iteration primitives as the forEach desugar and pushes each live entry
   * into a fresh array — key, value, or `[K, V]` tuple record per method.
   * No user code runs mid-drain (and nothing here mutates the map), so no
   * compaction can shift indices: the enter/exit bracket is unnecessary and
   * the snapshot IS what JS's immediate drain observes. Every other context
   * (storing the iterator, .next(), passing it along) would need a real
   * iterator value — fenced with the spread spelling as the hint. */
  function lowerMapIterDrainCall(L: Lowerer, call: ts.CallExpression,
    receiver: IrExpr,
    mapT: IrType & { kind: "map" },
    method: "keys" | "values" | "entries",): IrExpr {
    const loc = locOf(call);
    // Step 2B: the sole argument of `new Set(...)` and of a mapper-less
    // `Array.from(...)` drains on the spot too — no user code runs between
    // the call and the drain there either.
    let outer: ts.Node = call.parent;
    while (ts.isParenthesizedExpression(outer)) outer = outer.parent;
    const soleArg = (args: ts.NodeArray<ts.Expression> | undefined): boolean => {
      if (args?.length !== 1) return false;
      let a: ts.Expression = args[0]!;
      while (ts.isParenthesizedExpression(a)) a = a.expression;
      return a === call;
    };
    const immediateDrain =
      (ts.isNewExpression(outer) && ts.isIdentifier(outer.expression) && outer.expression.text === "Set" &&
        L.isStdlibSymbol(L.resolveValueSymbol(outer.expression) ?? undefined) && soleArg(outer.arguments)) ||
      (ts.isCallExpression(outer) && ts.isPropertyAccessExpression(outer.expression) &&
        outer.expression.name.text === "from" && L.isStdlibGlobal(outer.expression.expression, "Array") &&
        soleArg(outer.arguments));
    const inArraySpread =
      (ts.isSpreadElement(call.parent) && ts.isArrayLiteralExpression(call.parent.parent)) || immediateDrain;
    if (!inArraySpread) {
      L.noLowering(
        `.${method}() outside an immediate array spread`,
        call,
        `iterator objects have no lowering — drain it into an array where it is made: [...m.${method}()]`,
      );
    }
    // The pushed element type. For entries the checker's own element type —
    // the [K, V] tuple behind MapIterator<[K, V]> — carries the interned
    // tuple shape the surrounding literal will intern too.
    let elemT: IrType;
    let tupleT: (IrType & { kind: "record" }) | null = null;
    if (method === "keys") elemT = mapT.key;
    else if (method === "values") elemT = mapT.value;
    else {
      const iterT = L.typeOf(call);
      const targ = L.checker.getTypeArguments(iterT as ts.TypeReference)[0];
      const mapped = targ ? L.mapTypeOf(targ) : null;
      const shape = mapped?.kind === "record" ? L.shapes.get(mapped.shapeId) : null;
      if (
        mapped?.kind !== "record" || !shape?.tuple || shape.fields.length !== 2 ||
        !typeEquals(shape.fields.find((f) => f.name === "0")!.type, mapT.key) ||
        !typeEquals(shape.fields.find((f) => f.name === "1")!.type, mapT.value)
      ) {
        L.badType(call, L.typeOf(call)); // defensive: the lib declares [K, V]
      }
      tupleT = mapped as IrType & { kind: "record" }; // narrowed by the check above
      elemT = tupleT!;
    }
    const key = `${method}:${typeKey(mapT.key)}:${typeKey(mapT.value)}`;
    let helper = L.mapHofHelpers.get(key);
    if (!helper) {
      helper = `%map.${method}.${L.mapHofHelpers.size}`;
      L.mapHofHelpers.set(key, helper);
      L.liftedFns.push(buildMapIterDrainFn(helper, mapT, method, elemT, tupleT, loc));
    }
    return { kind: "call", callee: helper, args: [receiver], type: arrayOf(elemT), loc };
  }

/** The drain loop, from existing IR nodes:
   *
   *   out = [];
   *   for (i = 0; i < m.iterCount; i++) {
   *     if (m.iterLive(i)) out.push(<key | value | [key, value]>);
   *   }
   *   return out;
   */
  function buildMapIterDrainFn(name: string,
    mapT: IrType & { kind: "map" },
    method: "keys" | "values" | "entries",
    elemT: IrType,
    tupleT: (IrType & { kind: "record" }) | null,
    loc: SrcLoc,): IrFunction {
    const outT = arrayOf(elemT);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const iter = (
      m: "iterCount" | "iterLive" | "iterKey" | "iterValue",
      args: IrExpr[],
      type: IrType,
    ): IrExpr => ({ kind: "mapIntrinsic", method: m, receiver: ref("m.0", mapT), args, type, loc });
    const keyRead = iter("iterKey", [ref("i.0", F64)], mapT.key);
    const valRead = iter("iterValue", [ref("i.0", F64)], mapT.value);
    const pushed: IrExpr =
      method === "keys"
        ? keyRead
        : method === "values"
          ? valRead
          : {
              kind: "recordLit",
              fields: [
                { name: "0", value: keyRead },
                { name: "1", value: valRead },
              ],
              type: tupleT!,
              loc,
            };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: iter("iterCount", [], F64), type: BOOL, loc },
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
            then: [
              {
                kind: "exprStmt",
                expr: { kind: "arrIntrinsic", method: "push", receiver: ref("out.0", outT), args: [pushed], type: F64, loc },
                loc,
              },
            ],
            else_: null,
            loc,
          },
        ],
        loc,
      },
      { kind: "return", value: ref("out.0", outT), loc },
    ];
    return {
      name,
      params: [{ localId: "m.0", name: "m", type: mapT }],
      returnType: outT,
      locals: [
        { id: "m.0", name: "m", type: mapT, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body,
      loc,
    };
  }

/** `m.forEach(fn)` desugars to a direct call of a synthetic module
   * function — one per key/value type + callback arity, interned — whose
   * body is an index loop over the map's ITERATION PRIMITIVES: read
   * iterCount fresh every pass (entries appended by the callback are
   * visited), skip tombstones with iterLive (deleted entries are skipped),
   * and bracket the loop with iterEnter/iterExit inside try/finally so the
   * runtime never compacts indices out from under it — even when the
   * callback throws. That is JS's live-iteration contract, Node-verified
   * (SEMANTICS.md). The callback receives (value, key) like JS; declaring
   * fewer parameters — (value) or () — is ordinary TS and supported. */
  export function lowerMapForEachCall(L: Lowerer, call: ts.CallExpression,
    receiver: IrExpr,
    mapT: IrType & { kind: "map" },): IrExpr {
    const loc = locOf(call);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const fnArg = L.lowerExpr(argNode);
    refuseVariadicCallback(L, argNode, fnArg, "Map.prototype.forEach");
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      (fnArg.type.params.length >= 1 && !typeEquals(fnArg.type.params[0]!, mapT.value)) ||
      (fnArg.type.params.length === 2 && !typeEquals(fnArg.type.params[1]!, mapT.key))
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    // A void-returning contextual type accepts callbacks returning anything
    // (TS void-assignability), so the callback's ACTUAL return type rides
    // the helper signature — the desugared call discards the result like
    // JS's forEach does.
    const arity = fnArg.type.params.length;
    const fnRet = fnArg.type.ret;
    const key = `${typeKey(mapT.key)}:${typeKey(mapT.value)}:${arity}:${typeKey(fnRet)}`;
    let helper = L.mapHofHelpers.get(key);
    if (!helper) {
      helper = `%map.forEach.${L.mapHofHelpers.size}`;
      L.mapHofHelpers.set(key, helper);
      L.liftedFns.push(L.buildMapForEachFn(helper, mapT, arity, fnRet, loc));
    }
    // GH #104 (SEMANTICS.md S119): V8's IsCallable check.
    return { kind: "call", callee: helper, args: [receiver, undefFnArgGuard(L, fnArg, loc)], type: VOID, loc };
  }

/** The loop body of the Map.forEach desugar, from existing IR nodes:
   *
   *   m.iterEnter();
   *   try {
   *     for (i = 0; i < m.iterCount; i++) {
   *       if (m.iterLive(i)) { v = m.iterValue(i); k = m.iterKey(i); f(v, k); }
   *     }
   *   } finally { m.iterExit(); }
   *
   * The finally keeps the runtime's iteration depth exact when the callback
   * throws (unwinding runs the finally with the exception pending and
   * propagation resumes — the emitter's standard contract). */
  export function buildMapForEachFn(L: Lowerer, name: string,
    mapT: IrType & { kind: "map" },
    arity: number,
    fnRet: IrType,
    loc: SrcLoc,): IrFunction {
    const fnT = funcOf(
      arity === 0 ? [] : arity === 1 ? [mapT.value] : [mapT.value, mapT.key],
      fnRet,
    );
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const iter = (
      method: "iterCount" | "iterLive" | "iterKey" | "iterValue" | "iterEnter" | "iterExit",
      args: IrExpr[],
      type: IrType,
    ): IrExpr => ({
      kind: "mapIntrinsic",
      method,
      receiver: ref("m.0", mapT),
      args,
      type,
      loc,
    });
    const locals: IrLocal[] = [
      { id: "m.0", name: "m", type: mapT, mutable: true },
      { id: "f.0", name: "f", type: fnT, mutable: true },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ];
    const callArgs: IrExpr[] = [];
    const visitBody: IrStmt[] = [];
    if (arity >= 1) {
      locals.push({ id: "v.0", name: "v", type: mapT.value, mutable: false });
      visitBody.push({
        kind: "varDecl",
        localId: "v.0",
        init: iter("iterValue", [ref("i.0", F64)], mapT.value),
        loc,
      });
      callArgs.push(ref("v.0", mapT.value));
    }
    if (arity === 2) {
      locals.push({ id: "k.0", name: "k", type: mapT.key, mutable: false });
      visitBody.push({
        kind: "varDecl",
        localId: "k.0",
        init: iter("iterKey", [ref("i.0", F64)], mapT.key),
        loc,
      });
      callArgs.push(ref("k.0", mapT.key));
    }
    visitBody.push({
      kind: "exprStmt",
      expr: noteDropped({ kind: "callValue", callee: ref("f.0", fnT), args: callArgs, type: fnRet, loc }, iter("iterValue", [ref("i.0", F64)], mapT.value)),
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
        { localId: "m.0", name: "m", type: mapT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: VOID,
      locals,
      body,
      loc,
    };
  }
