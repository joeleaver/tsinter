/* What a `yield*` over a class instance held in a dynamic value answers
 * when its generator is closed (GH #655).
 *
 * In Node a `.return()` on a generator suspended in a `yield*` calls the
 * delegate's return(), and what that answers decides: a finished result
 * ends the generator with the result's value in place of the caller's, any
 * other is yielded and the delegation goes on. An early way out of a loop
 * makes the same call and drops what the generator answers, so there only
 * the going on can matter, or a value that a `finally` that yields keeps
 * for a later `.next()`: both stop by name at that `.next()`. A `.return()`
 * the program wrote shows the value.
 *
 * Which of the two it is, and what the delegate answered, travel in module
 * globals, for the call passes through the generator's own unwinding and
 * the walk's cursor (class-view-iter.ts):
 *
 *   %genret     set as each `.return()` resumes: CLOSE for a loop's (or a
 *               walk's) close, WRITTEN for one of the program's, OWN_VALUE
 *               for one that passes a value;
 *   %iterclose  what an adapted iterator object's return() answered
 *               (lower-iterator-objects.ts), an ANSWER;
 *   %delegate   the cursor's ANSWER to a closing generator;
 *   %delegated  the value beside VALUE, in either;
 *   %target     where a closing generator that is itself a delegate says
 *               that its own delegate answered a value.
 *
 * Every resume sets %genret itself and nothing runs between that and the
 * `yield*` reading it, so no close has to restore it. %iterclose is 0 again
 * after each close: a cursor sees only its own iterator's note.
 *
 * A value a generator is closed to is dropped with its answer, so where one
 * generator delegates to another (`yield*` in a `yield*`) the outer would
 * see none. The cursor that closes the inner one hands it an empty list in
 * %target; the inner's own `yield*` takes the list first thing, and
 * marks it when its delegate answers a value. The list belongs to that one
 * close, so whatever else runs before the inner generator ends (closes in
 * its `finally` blocks, a throw) neither adds to it nor empties it.
 * A program without a `yield*` carries none of this. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, JSVAL, VOID, type IrExpr, type IrGlobal, type IrStmt, type IrType, type SrcLoc, isUnitType } from "../../ir/nodes.js";
import { dynUndefinedExpr } from "./binding-types.js";
import { dynamicWalkMayClose } from "./class-view-iter.js";
import { liftOut } from "./class-view-calls.js";
import { undefinedTest } from "./classes/iterator-close.js";
import { convertAnswer } from "./exprs/other-key-answer.js";
import { undefinedIn } from "./exprs/other-key.js";
import { asDynOperand } from "./exprs/unary.js";

/** How a `.return()` came about (%genret). */
export const RETURNS = { close: 0, written: 1, ownValue: 2 } as const;
/** What a return() answered: nothing noted (no return(), or one the note
 * does not cover), a finished result without a value, one with a value, or
 * a result that is not finished. */
export const ANSWER = { none: 0, plain: 1, value: 2, goesOn: 3 } as const;

const yieldsStar = new WeakMap<Lowerer, boolean>();

/** Can a `yield*` of the program delegate to an iterator that a close must
 * reach? */
export function delegateMayClose(L: Lowerer): boolean {
  if (!dynamicWalkMayClose(L)) return false;
  let seen = yieldsStar.get(L);
  if (seen === undefined) {
    seen = false;
    for (const sf of L.moduleOrder) {
      ts.walkPreorder(sf, (n) => {
        if (!seen && ts.isYieldExpression(n) && n.asteriskToken !== undefined) seen = true;
        return seen ? "skip" : undefined;
      });
      if (seen) break;
    }
    yieldsStar.set(L, seen);
  }
  return seen;
}

export function moduleGlobal(L: Lowerer, name: string, type: IrType): IrGlobal {
  const id = `%g.${name}`;
  let g = L.globalsList.find((x) => x.id === id);
  if (g === undefined) {
    g = { id, name, type, mutable: true };
    L.globalsList.push(g);
  }
  return g;
}

type Note = "%genret" | "%iterclose" | "%delegate" | "%iclose.unseen";
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const when = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });

export const setNote = (L: Lowerer, note: Note, value: number, loc: SrcLoc): IrStmt =>
  ({ kind: "assign", localId: moduleGlobal(L, note, F64).id, value: num(value, loc), loc });
export const readNote = (L: Lowerer, note: Note, loc: SrcLoc): IrExpr =>
  ({ kind: "varRef", localId: moduleGlobal(L, note, F64).id, type: F64, loc });
export const noteIs = (note: IrExpr, op: "===" | ">", value: number, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op, left: note, right: num(value, loc), type: BOOL, loc });

const target = (L: Lowerer): string => moduleGlobal(L, "%target", JSVAL).id;

/** Sets %target to the list `list`, or to undefined: no cursor asks. */
export const setTarget = (L: Lowerer, list: IrExpr | null, loc: SrcLoc): IrStmt =>
  ({ kind: "assign", localId: target(L), value: list ?? { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, loc });

/** The value beside a VALUE note: `v`, a dynamic value. */
export const setDelegated = (L: Lowerer, v: IrExpr, loc: SrcLoc): IrStmt =>
  ({ kind: "assign", localId: moduleGlobal(L, "%delegated", DYN).id, value: asDynOperand(v), loc });

/** A resume that closes a generator, its answer dropped. */
export function closingResume(L: Lowerer, resume: IrStmt, loc: SrcLoc): IrStmt[] {
  return delegateMayClose(L) ? [setNote(L, "%genret", RETURNS.close, loc), setTarget(L, null, loc), resume, setNote(L, "%iterclose", ANSWER.none, loc)] : [resume];
}

/* ── what an iterator object's return() answered ──────────────────────── */

/** Notes in `note` what `res`, the object a return() answered (a read that
 * may be repeated), says. */
export function noteAnswer(L: Lowerer, note: Note, res: IrExpr, loc: SrcLoc): IrStmt[] {
  if (res.type.kind !== "record") {
    const o = liftOut(L, res, loc);
    const get = (name: string): IrExpr => ({ kind: "jsOp", op: "getProp", name, args: [o], type: JSVAL, loc });
    return noteParts(L, note, get("done"), get("value"), loc);
  }
  const { shapeId } = res.type;
  const get = (name: string): IrExpr | null => {
    const f = L.shapes.get(shapeId)!.fields.find((x) => x.name === name);
    return f === undefined ? null : { kind: "recordGet", obj: res, shapeId, field: name, type: f.type, loc };
  };
  return noteParts(L, note, get("done"), get("value"), loc);
}

function noteParts(L: Lowerer, note: Note, done: IrExpr | null, value: IrExpr | null, loc: SrcLoc): IrStmt[] {
  const finished = done === null ? null : truthy(L, done, loc);
  if (finished === null) return [setNote(L, note, ANSWER.goesOn, loc)];
  const plain = [setNote(L, note, ANSWER.plain, loc)];
  if (value !== null && (value.type.kind === "dyn" || value.type.kind === "jsval")) {
    // (Read once: a getter may answer it.)
    const kept: IrExpr = { kind: "varRef", localId: moduleGlobal(L, "%delegated", DYN).id, type: DYN, loc };
    const ended: IrStmt[] = [setDelegated(L, value, loc), { kind: "if", cond: undefinedTest(kept, loc)!, then: plain, else_: [setNote(L, note, ANSWER.value, loc)], loc }];
    return [{ kind: "if", cond: finished, then: ended, else_: [setNote(L, note, ANSWER.goesOn, loc)], loc }];
  }
  const none = value === null ? null : undefinedTest(value, loc);
  // (A value with no place in the dynamic world is noted without it: the
  // stops for a written `.return()` need only know it is there.)
  const held = value === null ? null : convertAnswer(L, value, DYN, loc);
  const valued = [setDelegated(L, held ?? dynUndefinedExpr(loc), loc), setNote(L, note, ANSWER.value, loc)];
  const ended: IrStmt[] = value === null ? plain
    : none === null ? valued
    : [{ kind: "if", cond: none, then: plain, else_: valued, loc }];
  return [{ kind: "if", cond: finished, then: ended, else_: [setNote(L, note, ANSWER.goesOn, loc)], loc }];
}

/** ToBoolean of a `done` field, or null when its type is never true. */
function truthy(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr | null {
  const t = v.type;
  if (t.kind === "bool") return v;
  if (t.kind === "dyn" || t.kind === "jsval") return { kind: "dynTest", test: "truthy", value: asDynOperand(v), type: BOOL, loc };
  if (t.kind !== "union") return isUnitType(t) || t.kind === "void" ? null : { kind: "boolLit", value: true, type: BOOL, loc };
  const unionId = t.unionId;
  const arms = (L.unions.get(unionId)?.arms ?? []).flatMap((arm, tag): IrExpr[] => {
    const held = truthy(L, { kind: "unionNarrow", unionId, tag, value: v, type: arm, loc }, loc);
    const is: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: v, type: BOOL, loc };
    return held === null ? [] : [{ kind: "logical", op: "&&", left: is, right: held, type: BOOL, loc }];
  });
  return arms.length === 0 ? null : arms.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
}

/* ── the closing generator ────────────────────────────────────────────── */

/** Does the program pass this `.return()` a value that the delegate's
 * answer replaces? Asked in a generator with the return channel `retT`. */
export function returnsOwnValue(L: Lowerer, retT: IrType, loc: SrcLoc): IrExpr {
  const own: IrExpr = retT.kind === "dyn"
    ? noteIs(readNote(L, "%genret", loc), "===", RETURNS.ownValue, loc)
    : { kind: "boolLit", value: retT.kind !== "void" && retT.kind !== "undefinedT", type: BOOL, loc };
  return { kind: "dynFrom", value: own, type: DYN, loc };
}

/** The `finally` of a dynamic `yield*`: `close` asks the cursor to close,
 * then the generator does what the iterator answered (see the header). */
export function closeDelegate(L: Lowerer, expr: ts.YieldExpression, close: IrStmt, loc: SrcLoc): IrStmt[] {
  const gen = L.ctx.generator!;
  const answered = (n: number): IrExpr => noteIs(readNote(L, "%delegate", loc), "===", n, loc);
  const keeper = keeperOf(expr);
  const left = keeper === null ? undefined : keepers.get(keeper);
  // Only a close comes here with a delegate that goes on (a written
  // `.return()` stopped in the cursor), and it drops what is yielded.
  const resumed: IrStmt = {
    kind: "runtimeFence",
    code: "SC1071",
    message: "resuming a generator that a loop closed, whose 'yield*' iterator answered '.return()' with a result that is not done, is not supported yet",
    loc,
  };
  const yielded: IrStmt = {
    kind: "exprStmt",
    expr: { kind: "yieldExpr", value: undefinedIn(L, gen.yieldT, loc), type: gen.nextT.kind === "undefinedT" ? VOID : gen.nextT, loc },
    loc,
  };
  const asked = L.declareHiddenLocal("%target", JSVAL);
  const list: IrExpr = { kind: "varRef", localId: asked.id, type: JSVAL, loc };
  const mark: IrExpr = { kind: "jsMarshal", value: { kind: "boolLit", value: true, type: BOOL, loc }, type: JSVAL, loc };
  const told: IrStmt = when(
    { kind: "dynTest", test: "truthy", value: asDynOperand(list), type: BOOL, loc },
    [{ kind: "exprStmt", expr: { kind: "jsOp", op: "callMethod", name: "push", args: [list, mark], type: JSVAL, loc }, loc }],
    loc,
  );
  return [
    { kind: "varDecl", localId: asked.id, init: { kind: "varRef", localId: target(L), type: JSVAL, loc }, loc },
    setTarget(L, null, loc),
    setNote(L, "%delegate", ANSWER.none, loc),
    close,
    when(answered(ANSWER.value), [told], loc),
    when(answered(ANSWER.goesOn), [{ kind: "tryCatch", tryBody: [yielded], catchBody: null, catchLocalId: null, finallyBody: [resumed], loc }], loc),
    ...(left === undefined ? [] : [when(answered(ANSWER.value), [{ kind: "assign", localId: left, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc }], loc)]),
  ];
}

/** Per `try` that keepingDelegated lowers: its local that says a closed
 * delegate left the generator a value. */
const keepers = new WeakMap<ts.TryStatement, string>();

const inOwnBody = (root: ts.Node, is: (n: ts.Node) => boolean): boolean => {
  let found = false;
  ts.walkPreorder(root, (n) => {
    if (is(n)) found = true;
    return found || ts.isFunctionLike(n) ? "skip" : undefined;
  });
  return found;
};

/** The outermost `try` around `n` whose `finally` yields. With one, the
 * generator can outlive its close, and a later resume shows the value it
 * is ending with. */
function keeperOf(n: ts.Node): ts.TryStatement | null {
  let keeper: ts.TryStatement | null = null;
  for (let at = n; at.parent !== undefined && !ts.isFunctionLike(at); at = at.parent) {
    const p = at.parent;
    if (ts.isTryStatement(p) && p.finallyBlock !== undefined && at !== p.finallyBlock && inOwnBody(p.finallyBlock, ts.isYieldExpression)) keeper = p;
  }
  return keeper;
}

/** A `try` whose `finally` yields around a dynamic `yield*`: resumed to the
 * end of that `finally` after a loop closed the generator, it would answer
 * with the delegate's value, and stops there by name. */
export function keepingDelegated(L: Lowerer, stmt: ts.TryStatement, lower: () => IrStmt & { kind: "tryCatch" }): IrStmt {
  const delegates = (n: ts.Node | undefined): boolean =>
    n !== undefined && inOwnBody(n, (x) => ts.isYieldExpression(x) && x.asteriskToken !== undefined);
  if (!L.ctx.generator || !(delegates(stmt.tryBlock) || delegates(stmt.catchClause)) || !delegateMayClose(L) || keeperOf(stmt.tryBlock) !== stmt) return lower();
  const left = L.declareHiddenLocal("%delegateleft", BOOL);
  left.mutable = true;
  keepers.set(stmt, left.id);
  const made = lower();
  const { loc } = made;
  const stop: IrStmt = {
    kind: "runtimeFence",
    code: "SC1071",
    message: "resuming a generator that a loop closed, to the value its 'yield*' iterator answered '.return()' with, is not supported yet",
    loc,
  };
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: left.id, init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      { ...made, finallyBody: [...made.finallyBody!, when({ kind: "varRef", localId: left.id, type: BOOL, loc }, [stop], loc)] },
    ],
    loc,
  };
}
