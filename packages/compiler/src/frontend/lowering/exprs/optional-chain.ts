/* Optional chains (`a?.b`, `a?.[k]`, `a?.()`). */
import * as ts from "../../ts7/adapter.js";
import { lowerReceiver } from "../isarray-narrowing.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrType, JSVAL, STRING, SrcLoc, UNDEFINED_T, VOID, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { calleeNameOf } from "../calls/call-printer.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { valueCallArgs } from "../calls/call-value.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { eachNode } from "../thenables/settle-points.js";

/** One optional-chain STEP: `a?.b`, `a?.m(...)`, `a?.[i]` (the token on
   * the member access) and `f?.()` (the token on the call). The receiver
   * lowers once; when it is a unit-armed union, the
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
   * (see chainTailDot). A receiver with several non-unit arms binds as
   * its whole union, the unit arms proved away by the guard.
   *
   * Lowering the tail inside the guard is also what keeps the chain's
   * undefined apart from a link's own: the body never sees the first, so a
   * null or undefined it meets is a value the program read, and reading a
   * member of it throws as in Node. No lowering may read a member of a
   * chain's finished value instead (chainPending). */
  /** The unhandled `?.`-carrying step in this node's receiver
   * spine, when the node is the TAIL of an optional chain whose token sits
   * deeper — `x?.trim().toLowerCase()` reads nothing past the guard when x
   * is nullish, so the whole tail must lower inside it. Walks
   * property/element accesses, call steps and `!` (which erases: `a?.b!.c`
   * is `a?.b.c`); parens end the chain (`(a?.b).c` throws on undefined);
   * the node's OWN token — and a call's immediate callee token — are the
   * plain entries' cases, not tails, and handled markers make the chain
   * lowering's re-dispatch walk past its own step. An optional call
   * (`f?.().v`) is such a step too: its guarded receiver is the callee. */
  export function chainTailDot(
    L: Lowerer,
    expr: ts.Expression,
  ): ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression | null {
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
        if (cur.questionDotToken && cur !== expr && !L.chainHandled.has(cur)) return cur;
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
   * machinery short-circuits whole: an unhandled deeper `?.` whose guarded
   * receiver has a static type. One that cannot be null or undefined folds
   * at the token's own entry, its slot's undefined (SEMANTICS.md S119)
   * aside. The tail over a dynamic receiver ('unknown', 'any') is
   * lowerDynChainTail's (dyn-chain.ts). */
  export function chainTailClaimed(L: Lowerer, expr: ts.Expression): boolean {
    const tail = chainTailDot(L, expr);
    if (!tail) return false;
    const recvT = L.mapTypeOf(L.typeOf(tail.expression));
    return recvT !== null && recvT !== undefined && recvT.kind !== "dyn" && recvT.kind !== "jsval" && recvT.kind !== "void";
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

/** Would `recv`, lowered as the receiver of a member read, be the finished
 * value of a chain (`a?.b`, whose `a` may be null or undefined)? Its
 * undefined could then be the chain's, which the read answers, or the
 * link's own, which throws, and nothing in the value tells them apart: the
 * read must be lowered as the chain's tail (lowerOptionalChain). A read of
 * a dynamic value whose tail lowerDynChainTail does not take answers
 * undefined for undefined instead. A chain being lowered marks its own
 * step handled; the receiver it binds needs no test of its own here: the
 * guard proved it non-nullish, whether it binds as its one non-unit arm,
 * as a whole union of several, or as a dynamic value. */
export function chainPending(L: Lowerer, recv: ts.Expression): boolean {
  let cur: ts.Expression = recv;
  for (;;) {
    // A chain's bound receiver (`g?.()` in `g?.()?.tag`) is a leaf: the
    // guard proved it non-nullish, even when it binds as a whole union.
    if (L.chainRecvByNode.has(cur)) return false;
    if (ts.isNonNullExpression(cur)) {
      cur = cur.expression;
    } else if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur) || ts.isCallExpression(cur)) {
      if (cur.questionDotToken) return !L.chainHandled.has(cur);
      cur = cur.expression;
    } else {
      return false;
    }
  }
}

/** True when a step of `expr`'s access spine (down to the guarded `dot`,
 * when given) is an optional call (`f?.()`, `a?.b?.()`). */
export function hasOptionalCall(expr: ts.Expression, dot?: ts.Node): boolean {
  for (let cur: ts.Expression = expr; ; ) {
    if (ts.isCallExpression(cur) && cur.questionDotToken) return true;
    if (cur === dot || !(ts.isCallExpression(cur) || ts.isNonNullExpression(cur) || ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur))) return false;
    cur = cur.expression;
  }
}

const SUSPENDS = new Set(["awaitExpr", "awaitUnionExpr", "yieldExpr"]);

function suspends(body: IrExpr): boolean {
  let found = false;
  eachNode(body, (n) => {
    found ||= SUSPENDS.has(n["kind"] as string);
  });
  return found;
}

/** A plain slot's value as the union of its type with undefined: the slot's
 * undefined (SEMANTICS.md S119) wraps as the undefined arm. */
function undefinedArmed(L: Lowerer, value: IrExpr): IrExpr {
  const unionId = L.unions.intern([value.type, UNDEFINED_T]);
  return { kind: "unionWrap", unionId, tag: L.armTag(unionId, value.type), value, type: { kind: "union", unionId }, loc: value.loc };
}

/** `f?.(args)` past its test: the call of the guarded callee, read as
 * `callee`, a function or a dynamic value. No member dispatch exists to
 * re-enter. */
function guardedCall(L: Lowerer, expr: ts.CallExpression, callee: IrExpr, loc: SrcLoc): IrExpr {
  if (callee.type.kind === "jsval") {
    const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
    return { kind: "jsOp", op: "callFn", spelling: calleeNameOf(L, expr.expression), args: [callee, ...args], type: JSVAL, loc };
  }
  if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
  const args = valueCallArgs(L, callee.type, expr.arguments, loc, expr);
  return { kind: "callValue", callee, args, type: callee.type.ret, loc };
}

/** The optional call `expr` as a step of the chain tail being lowered
 * around it (`f?.().v`): null when it is no such step. */
export function chainedCallStep(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | null {
  if (!expr.questionDotToken || !L.chainHandled.has(expr)) return null;
  const callee = L.chainRecvByNode.get(expr.expression);
  return callee?.kind === "chainRecv" && (callee.type.kind === "func" || callee.type.kind === "jsval") ? guardedCall(L, expr, callee, loc) : null;
}

export function lowerOptionalChain(L: Lowerer, expr: ts.CallExpression | ts.PropertyAccessExpression | ts.ElementAccessExpression,): IrExpr {
    const loc = locOf(expr);
    // The node CARRYING the ?. token and the receiver expression it guards.
    let dotNode: ts.Node;
    let recvNode: ts.Expression;
    // A call whose callee is a member step carrying its own token — `a?.m()`,
    // `a?.[k]()`, and `a?.m?.()` before its callee's guard — is that step's
    // chain: a nullish `a` skips the key, the call and its arguments, and
    // past the guard the call lowers as the plain method call over the
    // bound `a` (its `this`). `a?.m?.()` re-enters below as `f?.()` with
    // the callee's token handled.
    const callee = ts.isCallExpression(expr) ? expr.expression : undefined;
    if (
      callee !== undefined &&
      (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
      callee.questionDotToken &&
      !L.chainHandled.has(callee)
    ) {
      dotNode = callee; // a?.m() / a?.[k]() / a?.m?.()
      recvNode = callee.expression;
    } else if (ts.isCallExpression(expr) && expr.questionDotToken) {
      dotNode = expr; // f?.()
      recvNode = expr.expression;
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
        // No token at all (a dispatch bug).
        L.unsupported(
          "SC1090",
          expr,
          "multi-step optional chains (split them: const v = a?.b; then use v?.c)",
        );
      }
      dotNode = tail;
      recvNode = tail.expression;
    }
    let receiver = lowerReceiver(L, recvNode);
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
      // The METHOD-call step (`rawName?.match(re)`, `handlers?.[k](x)` on a
      // dyn value; `o?.m?.()` re-enters for its own token): a
      // nullish receiver short-circuits to the undefined dyn singleton
      // (dyn represents undefined directly); anything else runs the
      // VALIDATED dynamic dispatch — the same one the truthy-guarded
      // spelling (`v ? v.match(...) : null`) compiles to, Node-shaped
      // TypeError on a kind mismatch included. The dispatch's static
      // result converts back into the checked-dynamic tree (the chain's checker type is
      // the error-any world's `any`, so dyn IS its representation).
      if (
        ts.isCallExpression(expr) &&
        (ts.isPropertyAccessExpression(dotNode) || ts.isElementAccessExpression(dotNode)) &&
        dotNode === expr.expression
      ) {
        const m = ts.isPropertyAccessExpression(dotNode) ? `.${dotNode.name.text}` : `[${dotNode.argumentExpression.getText()}]`;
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
                `from '${m}(...)') has no dynamic representation`,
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
        // earlier like any optional chain; `a?.m?.()` binds `a` first, so
        // its member step arrives here handled). Computed members keep a
        // fence.
        if (ts.isPropertyAccessExpression(recvNode) || ts.isElementAccessExpression(recvNode)) {
          if (
            ts.isPropertyAccessExpression(recvNode) &&
            (!recvNode.questionDotToken || L.chainHandled.has(recvNode))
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
        return { kind: "optChain", id, receiver, body: guardedCall(L, expr, recvRef, loc), type: JSVAL, loc };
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
    let def = receiver.type.kind === "union" ? L.unions.get(receiver.type.unionId) : undefined;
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
      let armed: IrExpr | null = null;
      if (mayHoldSlotUndef(receiver) && !L.chainRecvByNode.has(recvNode)) {
        const t = L.declareHiddenLocal("%chain", receiver.type);
        const read: IrExpr = { kind: "varRef", localId: t.id, type: receiver.type, loc: receiver.loc };
        L.chainRecvByNode.set(recvNode, read);
        try {
          const body = L.lowerExpr(expr);
          // GH #902: a dynamic result of a skipped call is its own
          // undefined, and a void one is guarded below.
          // A body that suspends keeps its plain lowering: the backend
          // has no await or yield under a condition.
          const call = hasOptionalCall(expr, dotNode) && !suspends(body);
          const skipped: IrExpr | null =
            body.type.kind === "dyn" ? (call ? dynUndefinedExpr(loc) : null)
            : body.type.kind === "jsval" ? (call ? { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc } : null)
            : body.type.kind === "void" || isUnitType(body.type) ? null
            : { kind: "slotUndef", type: body.type, loc };
          if (skipped !== null) {
            return {
              kind: "seqExpr",
              stmts: [{ kind: "varDecl", localId: t.id, init: receiver, loc }],
              result: { kind: "ternary", cond: isUndefExpr(read, false, loc), then: skipped, else_: body, type: body.type, loc },
              type: body.type,
              loc,
            };
          }
          if (body.type.kind === "void" && receiver.type.kind !== "union" && call) armed = undefinedArmed(L, receiver);
        } finally {
          L.chainRecvByNode.delete(recvNode);
          L.chainHandled.delete(dotNode);
          if (!hadNarrow) L.chainNarrowedType.delete(recvNode);
        }
        if (armed === null) {
          L.chainHandled.add(dotNode);
          if (!hadNarrow) {
            L.chainNarrowedType.set(recvNode, L.checker.getNonNullableType(L.checker.getTypeAtLocation(recvNode)));
          }
        }
      }
      if (armed === null) {
        try {
          return L.lowerExpr(expr);
        } finally {
          L.chainHandled.delete(dotNode);
          if (!hadNarrow) L.chainNarrowedType.delete(recvNode);
        }
      }
      // The guarded path below, over the slot with its undefined as an arm.
      receiver = armed;
      def = L.unions.get((armed.type as IrType & { kind: "union" }).unionId)!;
    }
    const rest = def.arms.filter((a) => !isUnitType(a));
    if (rest.length === 0) {
      L.unsupported("SC1090", expr, `'?.' on '${L.fmt(receiver.type)}' (the receiver is always null or undefined)`);
    }
    // Several non-unit arms (`u?.v` on `A | B | undefined`): the guard binds
    // the whole union, as control-flow narrowing to a sub-union does (a
    // sub-union keeps its declaration's tags, exprs/narrowing.ts). The body
    // reads it as a union receiver; the unit arms it would throw on are the
    // ones the guard proved away.
    const narrowed = rest.length === 1 ? rest[0]! : receiver.type;
    const id = `chain.${L.chainCounter++}`;
    const recvRef: IrExpr = { kind: "chainRecv", id, type: narrowed, loc: locOf(recvNode) };

    // `f?.()`: the callee IS the guarded value.
    if (dotNode === expr && ts.isCallExpression(expr)) {
      return L.finishOptionalChain(expr, id, receiver, guardedCall(L, expr, recvRef, loc), loc);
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
    // A step under a `!` keeps its own type: its value may be undefined
    // (`q?.get(k)!.v`), and the `!` is what the next step types it by.
    const tailSteps: ts.Expression[] = [];
    if (dotNode !== expr && !(ts.isCallExpression(expr) && expr.expression === dotNode)) {
      for (let cur: ts.Expression = expr; cur !== dotNode; ) {
        const next: ts.Expression = ts.isCallExpression(cur)
          ? cur.expression
          : (cur as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression;
        if (next === dotNode) break;
        if (!ts.isNonNullExpression(next.parent) && !L.chainNarrowedType.has(next)) {
          L.chainNarrowedType.set(
            next,
            L.checker.getNonNullableType(L.checker.getTypeAtLocation(next)),
          );
          tailSteps.push(next);
        }
        cur = next;
      }
      if (!ts.isNonNullExpression(dotNode.parent) && !L.chainNarrowedType.has(dotNode)) {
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
