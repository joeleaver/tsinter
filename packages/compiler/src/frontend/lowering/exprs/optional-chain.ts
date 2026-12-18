/* Optional chains (`a?.b`, `a?.[k]`, `a?.()`). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, JSVAL, STRING, SrcLoc, UNDEFINED_T, VOID, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";

/** One optional-chain STEP: `a?.b`, `a?.m(...)`, `a?.[i]` (the token on
   * the member access) and `f?.()` (the token on the call). The receiver
   * lowers once; when it is a unit-armed union with ONE non-unit arm, the
   * member/call lowers exactly as its non-optional spelling would — the
   * receiver node reads back as the chain's bound narrowed value
   * (chainRecv) and types as its non-nullish type — and the whole thing
   * becomes an optChain node: tag test, undefined on the unit path (JS:
   * null receivers still yield undefined), the body lazily otherwise,
   * argument side effects included. A receiver the checker types
   * never-nullish makes `?.` behave exactly like `.` — the guard folds
   * away and the plain lowering is the value (trust-the-checker, like
   * ??'s fold). Multi-step TAILS (`a?.b.c`, `x?.trim().toLowerCase()`)
   * short-circuit whole: the guarded member step is the chain's dot and
   * every later step lowers inside the guard, checker-narrowed non-nullish
   * (see chainTailDot); sub-union receivers are fenced with rewrite
   * hints. */
  /** The unhandled `?.`-carrying MEMBER step in this node's receiver
   * spine, when the node is the TAIL of an optional chain whose token sits
   * deeper — `x?.trim().toLowerCase()` reads nothing past the guard when x
   * is nullish, so the whole tail must lower inside it. Walks
   * property/element accesses, call steps and `!` (which erases: `a?.b!.c`
   * is `a?.b.c`); parens end the chain (`(a?.b).c` throws on undefined);
   * the node's OWN token — and a call's immediate callee token — are the
   * plain entries' cases, not tails, and handled markers make the chain
   * lowering's re-dispatch walk past its own step. `f?.()` steps stay out
   * (a call carrying the token has no member step to re-enter — the
   * split-it fence keeps them). */
  export function chainTailDot(
    L: Lowerer,
    expr: ts.Expression,
  ): ts.PropertyAccessExpression | ts.ElementAccessExpression | null {
    let cur: ts.Expression = expr;
    for (;;) {
      // An active chain's bound receiver read is a LEAF — its own token
      // was consumed by the chain that bound it.
      if (L.chainRecvByNode.has(cur)) return null;
      if (ts.isNonNullExpression(cur)) {
        cur = cur.expression;
        continue;
      }
      if (ts.isCallExpression(cur)) {
        // `f?.()` steps route through their own entry (or are being
        // handled); a deeper token under one is that chain's business.
        if (cur.questionDotToken) return null;
        cur = cur.expression;
        continue;
      }
      if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
        if (cur.questionDotToken) {
          // The node's own token and a call's immediate callee token are
          // the plain entries' cases; a handled one is mid-re-dispatch
          // (its receiver read, further down, ends the walk). The walk
          // NEVER continues past an unhandled deeper token: that guard is
          // where this tail's chain enters — anything below it belongs to
          // the receiver's own (nested) chain.
          if (cur === expr || L.chainHandled.has(cur)) {
            cur = cur.expression;
            continue;
          }
          if (ts.isCallExpression(expr) && expr.expression === cur) return null;
          return cur;
        }
        cur = cur.expression;
        continue;
      }
      return null;
    }
  }

  /** True when `expr` is the tail of an optional chain the STATIC chain
   * machinery should short-circuit whole: an unhandled deeper `?.` whose
   * guarded receiver lowers as a union, or as a plain value that can hold
   * its slot's undefined. Dyn ('unknown') and
   * island ('any') receivers answer their tails through their own
   * undefined-propagating reads and stay out; every other receiver folds at
   * the token's own entry. */
  export function chainTailClaimed(L: Lowerer, expr: ts.Expression): boolean {
    const tail = chainTailDot(L, expr);
    if (!tail) return false;
    const recvT = L.mapTypeOf(L.typeOf(tail.expression));
    // Unit U (SEMANTICS.md S119): a plain-typed receiver can hold its
    // slot's undefined, and the whole tail short-circuits with it.
    if (recvT !== null && recvT !== undefined &&
        (recvT.kind === "string" || recvT.kind === "array" || recvT.kind === "record" || recvT.kind === "object" || recvT.kind === "f64" || recvT.kind === "bool")) return true;
    // So can a union's, with or without a null or undefined arm.
    return recvT?.kind === "union";
  }

  /** True when an EARLIER step of this access chain carries `?.` — JS
   * short-circuits the whole tail (`a?.b.c` reads nothing when a is
   * nullish), so a dyn tail read must answer undefined instead of
   * throwing. Walks the receiver spine only; the argument of the access
   * itself is not part of the guard. */
  export function chainGuardedByQuestionDot(expr: ts.Expression): boolean {
    let cur: ts.Expression = expr;
    for (;;) {
      // `!` erases; parens end a chain (`(a?.b).c` throws on undefined)
      if (ts.isNonNullExpression(cur)) {
        cur = cur.expression;
        continue;
      }
      if (
        ts.isPropertyAccessExpression(cur) ||
        ts.isElementAccessExpression(cur) ||
        ts.isCallExpression(cur)
      ) {
        if (cur.questionDotToken) return true;
        cur = cur.expression;
        continue;
      }
      return false;
    }
  }

/** Is `expr` a step inside the guarded part of a chain being lowered: is the
 * nearest `?.` below it one lowerOptionalChain is re-dispatching? Its test
 * has passed there, so a nullish value is the step's own, not the chain's:
 * `a?.b!.c` throws when `a.b` is undefined, though not when `a` is. */
export function insideHandledChain(L: Lowerer, expr: ts.Expression): boolean {
  let cur: ts.Expression = expr;
  for (;;) {
    if (ts.isNonNullExpression(cur)) {
      cur = cur.expression;
    } else if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur) || ts.isCallExpression(cur)) {
      if (cur.questionDotToken) return L.chainHandled.has(cur);
      cur = cur.expression;
    } else {
      return false;
    }
  }
}

export function lowerOptionalChain(L: Lowerer, expr: ts.CallExpression | ts.PropertyAccessExpression | ts.ElementAccessExpression,): IrExpr {
    const loc = locOf(expr);
    // The node CARRYING the ?. token and the receiver expression it guards.
    let dotNode: ts.Node;
    let recvNode: ts.Expression;
    if (ts.isCallExpression(expr) && expr.questionDotToken) {
      dotNode = expr; // f?.()
      recvNode = expr.expression;
    } else if (
      ts.isCallExpression(expr) &&
      ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.questionDotToken
    ) {
      dotNode = expr.expression; // a?.m()
      recvNode = expr.expression.expression;
    } else if (
      (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) &&
      expr.questionDotToken
    ) {
      dotNode = expr; // a?.b / a?.[i]
      recvNode = expr.expression;
    } else {
      // TAIL entry: the token sits deeper in the receiver spine and JS
      // short-circuits the WHOLE tail with it (`x?.trim().toLowerCase()`
      // reads nothing when x is nullish). The guarded member step becomes
      // the chain's dot; every step above it lowers inside the guard, its
      // checker type narrowed non-nullish below (the tag test proved it).
      const tail = chainTailDot(L, expr);
      if (!tail) {
        // A `f?.()` step under a member tail, or no token at all (a
        // dispatch bug): short-circuiting those is not modeled.
        L.unsupported(
          "SC1090",
          expr,
          "multi-step optional chains (split them: const v = a?.b; then use v?.c)",
        );
      }
      dotNode = tail;
      recvNode = tail.expression;
    }
    const receiver = L.lowerExpr(recvNode);
    if (receiver.type.kind === "dyn") {
      // `pkg?.name` / `pkg?.scripts?.[k]` on a JSON.parse result: dyn
      // represents undefined directly, so the chain step IS the keyed
      // read with the optional (unit-answers-undefined) policy — no
      // optChain wrapper needed; nested steps compose the same way.
      if (dotNode === expr && ts.isPropertyAccessExpression(expr)) {
        const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
        return L.maybeNarrow({ kind: "dynKeyGet", key, optional: true, value: receiver, type: DYN, loc }, expr);
      }
      if (dotNode === expr && ts.isElementAccessExpression(expr)) {
        const key = L.lowerExpr(expr.argumentExpression);
        if (key.type.kind === "string") {
          return L.maybeNarrow({ kind: "dynKeyGet", key, optional: true, value: receiver, type: DYN, loc }, expr);
        }
        // NUMBER-typed indices (`entries?.[0]`): the property key is
        // ToString(i), exactly JS — the canonical number text answers
        // array indices in the dyn helper, anything else (fractions,
        // negatives, NaN) reads as an absent key.
        if (key.type.kind === "f64") {
          const skey: IrExpr = { kind: "toString", operand: key, type: STRING, loc: key.loc };
          return L.maybeNarrow({ kind: "dynKeyGet", key: skey, optional: true, value: receiver, type: DYN, loc }, expr);
        }
        // a symbol key (`o?.[sym]`): the symbol's reserved string key
        if (key.type.kind === "symbol" && L.sharedDynamic && !L.engine) {
          const skey: IrExpr = { kind: "libCall", fn: "sym.keyStr", args: [key], type: STRING, loc: key.loc } as IrExpr;
          return L.maybeNarrow({ kind: "dynKeyGet", key: skey, optional: true, value: receiver, type: DYN, loc }, expr);
        }
      }
      // The METHOD-call step (`rawName?.match(re)` on a dyn value): a
      // nullish receiver short-circuits to the undefined dyn singleton
      // (dyn represents undefined directly); anything else runs the
      // VALIDATED dynamic dispatch — the same one the truthy-guarded
      // spelling (`v ? v.match(...) : null`) compiles to, Node-shaped
      // TypeError on a kind mismatch included. The dispatch's static
      // result converts back into the checked-dynamic tree (the chain's checker type is
      // the error-any world's `any`, so dyn IS its representation).
      if (
        ts.isCallExpression(expr) &&
        ts.isPropertyAccessExpression(dotNode) &&
        dotNode === expr.expression
      ) {
        const m = dotNode.name.text;
        const id = `chain.${L.chainCounter++}`;
        const recvRef: IrExpr = { kind: "chainRecv", id, type: DYN, loc: locOf(recvNode) };
        L.chainRecvByNode.set(recvNode, recvRef);
        L.chainHandled.add(dotNode);
        let body: IrExpr;
        try {
          body = L.lowerExpr(expr);
        } finally {
          L.chainRecvByNode.delete(recvNode);
          L.chainHandled.delete(dotNode);
        }
        if (body.type.kind !== "dyn") {
          if (body.type.kind !== "void" && !L.dynConvertible(body.type)) {
            L.unsupported(
              "SC1100",
              expr,
              `optional METHOD calls on 'unknown' values where the result ('${L.fmt(body.type)}' ` +
                `from '.${m}(...)') has no dynamic representation`,
            );
          }
          if (body.type.kind === "void") {
            return { kind: "optChain", id, receiver, body, type: VOID, loc };
          }
          // Through the one conversion into a dyn slot (coerceToExpected),
          // not a bare dynFrom: in matchRows mode a match result enters
          // as its view, carrying index/input/groups (GH #656,
          // regex/match-crossing.ts), where the copy would drop them.
          body = L.coerceToExpected(body, DYN);
        }
        return { kind: "optChain", id, receiver, body, type: DYN, loc };
      }
      L.unsupported("SC1100", expr, "optional chaining on 'unknown' values");
    }
    // An 'any' (island-handle) receiver: the nullish test asks the ENGINE
    // value at runtime — null/undefined short-circuit to the engine's
    // undefined (JS: null receivers yield undefined too), anything else
    // proceeds as the plain island operation with the receiver evaluated
    // once (argument side effects stay lazy, like every optChain). The
    // result is an island value again ('any' in, 'any' out).
    if (receiver.type.kind === "jsval") {
      const id = `chain.${L.chainCounter++}`;
      const recvRef: IrExpr = { kind: "chainRecv", id, type: JSVAL, loc: locOf(recvNode) };
      if (dotNode === expr && ts.isCallExpression(expr)) {
        // `a.b?.(...)` — a MEMBER callee: JS calls it with `this` bound to
        // `a` and short-circuits a nullish member — exactly the engine's
        // own `o.name?.()` (optCallMethod: the RECEIVER is `a`, evaluated
        // once through the chain; a nullish `a` itself short-circuits
        // earlier like any optional chain). Computed members keep a fence.
        if (ts.isPropertyAccessExpression(recvNode) || ts.isElementAccessExpression(recvNode)) {
          if (
            ts.isPropertyAccessExpression(recvNode) &&
            !recvNode.questionDotToken
          ) {
            const obj = L.lowerExpr(recvNode.expression);
            if (obj.type.kind !== "jsval") L.badType(recvNode.expression, L.typeOf(recvNode.expression));
            const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
            return { kind: "jsOp", op: "optCallMethod", name: recvNode.name.text, args: [obj, ...args], type: JSVAL, loc };
          }
          L.unsupported(
            "SC1090",
            expr,
            "optional calls of computed 'any' member values (a[k]?.() — bind the member to a const first)",
          );
        }
        const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const body: IrExpr = { kind: "jsOp", op: "callFn", args: [recvRef, ...args], type: JSVAL, loc };
        return { kind: "optChain", id, receiver, body, type: JSVAL, loc };
      }
      // Member forms (`x?.y`, `x?.y(...)`, `x?.[i]`): re-dispatch the plain
      // island lowering with the receiver node bound to the chain.
      L.chainRecvByNode.set(recvNode, recvRef);
      L.chainHandled.add(dotNode);
      let body: IrExpr;
      try {
        body = L.lowerExpr(expr);
      } finally {
        L.chainRecvByNode.delete(recvNode);
        L.chainHandled.delete(dotNode);
      }
      // One-world lanes: a dynamic-typed receiver's method call lowers
      // through the checked-dynamic dispatch (calls/dyn-receiver.ts) — its $dyn
      // result is the island value.
      if (L.sharedDynamic && body.type.kind !== "jsval") body = L.jsvalIn(body, expr);
      if (body.type.kind !== "jsval") L.badType(expr, L.typeOf(expr));
      return { kind: "optChain", id, receiver, body, type: JSVAL, loc };
    }
    const def = receiver.type.kind === "union" ? L.unions.get(receiver.type.unionId) : undefined;
    if (!def || !def.arms.some(isUnitType)) {
      // Never nullish: `?.` IS `.` — re-dispatch the plain lowering. The
      // receiver subtree above is discarded (lowering is pure IR
      // construction); the fresh dispatch lowers it again in place. The
      // checker may still SPELL the receiver nullable while the lowering
      // answers the plain value (`process.getuid?.()` is the POSIX
      // number), so narrow the node too — downstream receiver-typed
      // dispatch must agree with the lowered value, not the spelling.
      L.chainHandled.add(dotNode);
      const hadNarrow = L.chainNarrowedType.has(recvNode);
      if (!hadNarrow) {
        L.chainNarrowedType.set(
          recvNode,
          L.checker.getNonNullableType(L.checker.getTypeAtLocation(recvNode)),
        );
      }
      // Unit U (SEMANTICS.md S119): a plain-typed receiver can still hold
      // undefined on the WasmGC lanes (`xs[i]?.name`) — the chain then
      // short-circuits to the result slot's own undefined. The receiver
      // evaluates once, into a hidden local the member lowering reads.
      if (mayHoldSlotUndef(receiver) && !L.chainRecvByNode.has(recvNode)) {
        const t = L.declareHiddenLocal("%chain", receiver.type);
        const read: IrExpr = { kind: "varRef", localId: t.id, type: receiver.type, loc: receiver.loc };
        L.chainRecvByNode.set(recvNode, read);
        try {
          const body = L.lowerExpr(expr);
          if (body.type.kind !== "void" && body.type.kind !== "dyn" && body.type.kind !== "jsval" && !isUnitType(body.type)) {
            return {
              kind: "seqExpr",
              stmts: [{ kind: "varDecl", localId: t.id, init: receiver, loc }],
              result: { kind: "ternary", cond: isUndefExpr(read, false, loc), then: { kind: "slotUndef", type: body.type, loc }, else_: body, type: body.type, loc },
              type: body.type,
              loc,
            };
          }
        } finally {
          L.chainRecvByNode.delete(recvNode);
          L.chainHandled.delete(dotNode);
          if (!hadNarrow) L.chainNarrowedType.delete(recvNode);
        }
        L.chainHandled.add(dotNode);
        if (!hadNarrow) {
          L.chainNarrowedType.set(recvNode, L.checker.getNonNullableType(L.checker.getTypeAtLocation(recvNode)));
        }
      }
      try {
        return L.lowerExpr(expr);
      } finally {
        L.chainHandled.delete(dotNode);
        if (!hadNarrow) L.chainNarrowedType.delete(recvNode);
      }
    }
    const rest = def.arms.filter((a) => !isUnitType(a));
    if (rest.length !== 1) {
      L.unsupported(
        "SC1090",
        expr,
        `'?.' on '${L.fmt(receiver.type)}' (the guarded receiver is a sub-union; check a discriminant field first)`,
      );
    }
    const narrowed = rest[0]!;
    const id = `chain.${L.chainCounter++}`;
    const recvRef: IrExpr = { kind: "chainRecv", id, type: narrowed, loc: locOf(recvNode) };

    // `f?.()`: the callee IS the guarded value — build the indirect call
    // directly (no member dispatch exists to re-enter).
    if (dotNode === expr && ts.isCallExpression(expr)) {
      if (narrowed.kind !== "func") L.badType(recvNode, L.typeOf(recvNode));
      const params = narrowed.params;
      const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
      const body: IrExpr = { kind: "callValue", callee: recvRef, args, type: narrowed.ret, loc };
      return L.finishOptionalChain(expr, id, receiver, body, loc);
    }

    // Member forms: re-dispatch the normal lowering with the receiver node
    // bound to the chain (reads as chainRecv, types as non-nullish).
    const narrowedTs = L.checker.getNonNullableType(L.checker.getTypeAtLocation(recvNode));
    L.chainRecvByNode.set(recvNode, recvRef);
    L.chainNarrowedType.set(recvNode, narrowedTs);
    L.chainHandled.add(dotNode);
    // A TAIL entry's intermediate steps (`x?.trim()` inside
    // `x?.trim().toLowerCase()`) checker-type with the chain's `|
    // undefined` even though inside the guard they are proven non-nullish
    // — narrow each so the downstream method/member dispatch rides the
    // real receiver kind. Only nodes this chain registers are cleaned up.
    const tailSteps: ts.Expression[] = [];
    if (dotNode !== expr && !(ts.isCallExpression(expr) && expr.expression === dotNode)) {
      for (let cur: ts.Expression = expr; cur !== dotNode; ) {
        const next: ts.Expression = ts.isCallExpression(cur)
          ? cur.expression
          : (cur as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression;
        if (next === dotNode) break;
        if (!L.chainNarrowedType.has(next)) {
          L.chainNarrowedType.set(
            next,
            L.checker.getNonNullableType(L.checker.getTypeAtLocation(next)),
          );
          tailSteps.push(next);
        }
        cur = next;
      }
      if (!L.chainNarrowedType.has(dotNode)) {
        L.chainNarrowedType.set(
          dotNode,
          L.checker.getNonNullableType(L.checker.getTypeAtLocation(dotNode)),
        );
        tailSteps.push(dotNode as ts.Expression);
      }
    }
    let body: IrExpr;
    try {
      body = L.lowerExpr(expr);
    } finally {
      L.chainRecvByNode.delete(recvNode);
      L.chainNarrowedType.delete(recvNode);
      L.chainHandled.delete(dotNode);
      for (const n of tailSteps) L.chainNarrowedType.delete(n);
    }
    return L.finishOptionalChain(expr, id, receiver, body, loc);
  }

/** The optChain node around a lowered chain body: void bodies keep the
   * statement form (`cb?.();` — the checker's `void | undefined` result IS
   * void here); value bodies wrap into the checker's undefined-armed
   * result union. */
  export function finishOptionalChain(L: Lowerer, expr: ts.Expression,
    id: string,
    receiver: IrExpr,
    body: IrExpr,
    loc: SrcLoc,): IrExpr {
    if (body.type.kind === "void") {
      return { kind: "optChain", id, receiver, body, type: VOID, loc };
    }
    // A dyn body (`pricing?.[key]` — an unknown-valued index-signature
    // read) stays dyn: `unknown | undefined` IS unknown, and dyn represents
    // undefined directly (the unit path yields the undefined dyn value).
    if (body.type.kind === "dyn") {
      return { kind: "optChain", id, receiver, body, type: DYN, loc };
    }
    const type = L.irTypeOf(expr);
    if (type.kind !== "union" || L.armTag(type.unionId, UNDEFINED_T) < 0) {
      L.unsupported(
        "SC1090",
        expr,
        `'?.' where the result '${L.fmt(type)}' has no undefined arm (narrow the receiver with 'if (x !== undefined)' instead)`,
      );
    }
    const wrapped = L.coerceToExpected(body, type);
    if (!typeEquals(wrapped.type, type)) L.badType(expr, L.typeOf(expr));
    return { kind: "optChain", id, receiver, body: wrapped, type, loc };
  }
