/* `p.finally(cb)`.
 *
 * ECMA-262 runs `cb`, resolves a promise with what it gave, and passes the
 * original completion on through that promise's `then`, whose promise the
 * result adopts: the result settles two jobs after `cb` gave nothing to
 * wait for, or after what it gave settled and one job more. A rejection of
 * what it gave replaces the completion, a job later too; a throw out of `cb`
 * itself replaces it at once. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, CAUGHT, type IrExpr, type IrStmt, type SrcLoc, typeKey, VOID } from "../../../ir/nodes.js";
import { defineHelper, type HelperFn, type VarRef } from "./helper-fn.js";
import { asGiven, mayBeThenable } from "./given-value.js";
import { promiseOfGiven } from "./settle.js";

const hop = (loc: SrcLoc): IrExpr => ({ kind: "libCall", fn: "async.hop", args: [], type: VOID, loc });
/** One turn, as a statement. */
const turn = (loc: SrcLoc): IrStmt => run({ kind: "seqExpr", stmts: [], result: hop(loc), type: VOID, loc });
const run = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc: expr.loc });

/** `cb()`, and the wait for what it gave. */
function callAndWait(L: Lowerer, fn: HelperFn, cb: VarRef): IrStmt[] {
  const { loc } = fn;
  if (cb.type.kind !== "func") throw new Error("finally: a callback that is no function");
  const ret = cb.type.ret;
  const call: IrExpr = { kind: "callValue", callee: cb, args: [], complete: true, type: ret, loc };
  const returned = fn.local("returned", BOOL);
  returned.mutable = true;
  const e = fn.local("e", CAUGHT);
  const set = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const mark: IrStmt = { kind: "assign", localId: returned.id, value: set(true), loc };
  let wait: IrExpr;
  // (A class below `ret`'s that is met later may have a `then` too. That is no
  // question for classes/late-classes.ts: the result of the other branch is
  // marked `gives`, and settle-points.ts asks it once all bodies are lowered.)
  if (mayBeThenable(L, ret)) {
    const given = fn.local("given", ret);
    wait = {
      kind: "seqExpr",
      stmts: [{ kind: "varDecl", localId: given.id, init: call, loc }, mark],
      result: { kind: "awaitExpr", value: promiseOfGiven(L, asGiven(L, fn.ref(given))), type: VOID, loc },
      type: VOID,
      loc,
    };
  } else {
    wait = { kind: "seqExpr", stmts: [ret.kind === "void" ? run(call) : { kind: "exprStmt", expr: call, gives: true, loc }, mark], result: hop(loc), ...(ret.kind === "void" ? { awaitsGiven: true as const } : {}), type: VOID, loc };
  }
  return [
    { kind: "varDecl", localId: returned.id, init: set(false), loc },
    {
      kind: "tryCatch",
      tryBody: [run(wait)],
      catchBody: [{ kind: "if", cond: fn.ref(returned), then: [turn(loc)], else_: null, loc }, { kind: "rethrow", localId: e.id, loc }],
      catchLocalId: e.id,
      finallyBody: null,
      loc,
    },
    turn(loc),
  ];
}

/** `p.finally(cb)`, `cb` a function of no parameters. */
export function lowerPromiseFinally(L: Lowerer, p: IrExpr, cb: IrExpr, loc: SrcLoc): IrExpr {
  const promise = p.type;
  if (promise.kind !== "promise") throw new Error("finally on a non-promise");
  const { inner } = promise;
  const name = defineHelper(L, `promise.finally:${typeKey(inner)}:${typeKey(cb.type)}`, loc, { params: [promise, cb.type], ret: inner, async: true }, (fn, held, then) => {
    const e = fn.local("e", CAUGHT);
    const awaited: IrExpr = { kind: "awaitExpr", value: held!, type: inner, loc };
    const v = inner.kind === "void" ? null : fn.local("v", inner);
    return [
      {
        kind: "tryCatch",
        tryBody: [v === null ? run(awaited) : { kind: "varDecl", localId: v.id, init: awaited, loc }],
        catchBody: [...callAndWait(L, fn, then!), { kind: "rethrow", localId: e.id, loc }],
        catchLocalId: e.id,
        finallyBody: null,
        loc,
      },
      ...callAndWait(L, fn, then!),
      { kind: "return", value: v === null ? null : fn.ref(v), loc },
    ];
  });
  return { kind: "call", callee: name, args: [p, cb], type: promise, loc };
}
