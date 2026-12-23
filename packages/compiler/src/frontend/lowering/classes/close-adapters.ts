/* A close (iterator-close.ts) of an iterator whose `return` is a function
 * value behind an adapter that cannot hand over the result.
 *
 * TypeScript lets a function whose result this compiler cannot convert flow
 * into a slot: `() => ({ value: 0, done: true })` into a
 * `() => IteratorResult<number>`, where `value` may be undefined. The
 * adapter runs it, then stops the program (lowererb/fn-adapters.ts). A close
 * wants no more than the call, so it says which function it closes with in a
 * module global, and the adapter of that function returns undefined, notes
 * that in `%iclose.unseen`, and notes the answer for a `yield*`
 * (delegate-close.ts) itself.
 *
 * The global holds the function, not a flag: a function without an adapter
 * leaves it set, and whatever that one calls must still stop. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, type IrExpr, type IrStmt, type IrType, type SrcLoc, typeKey } from "../../../ir/nodes.js";
import { ANSWER, delegateMayClose, moduleGlobal, noteAnswer, noteIs, setNote } from "../delegate-close.js";

type FuncT = IrType & { kind: "func" };

const UNSEEN = "%iclose.unseen";
const closingId = (L: Lowerer, t: FuncT): string => moduleGlobal(L, `%iclose.fn:${typeKey(t)}`, t).id;
const none = (t: FuncT, loc: SrcLoc): IrExpr => ({ kind: "slotUndef", type: t, loc }) as IrExpr;

/** Has an instance of some class a value under `return` that a close could
 * call? */
const closesByValue = (L: Lowerer): boolean =>
  [...L.classes.values()].some((c) => c.fields.has("return") || c.methods.has("get:return"));

/** `call`, which calls `v`, with what a close does with its answer. */
export function closingCall(L: Lowerer, v: IrExpr & { type: FuncT }, call: IrStmt[], answered: IrStmt[], loc: SrcLoc): IrStmt[] {
  const id = closingId(L, v.type);
  return [
    { kind: "assign", localId: id, value: v, loc },
    setNote(L, UNSEEN, 0, loc),
    ...call,
    { kind: "assign", localId: id, value: none(v.type, loc), loc },
    { kind: "if", cond: noteIs({ kind: "varRef", localId: moduleGlobal(L, UNSEEN, F64).id, type: F64, loc }, "===", 0, loc), then: answered, else_: null, loc },
  ];
}

/** The body of the adapter `factory` makes over `f`, whose `call` answers
 * what the slot type `toT` cannot hold: `stop` says so, except to a close. */
export function resultLost(L: Lowerer, factory: string, f: IrExpr, toT: FuncT, call: IrExpr, stop: IrStmt, loc: SrcLoc): { body: IrStmt[]; locals: { id: string; name: string; type: IrType; mutable: boolean }[] } {
  if (!closesByValue(L)) return { body: [{ kind: "exprStmt", expr: call, loc }, stop], locals: [] };
  const id = closingId(L, toT);
  const closing: IrExpr = { kind: "varRef", localId: id, type: toT, loc };
  const c: IrExpr = { kind: "varRef", localId: "c.0", type: BOOL, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: call.type, loc };
  // An adapter is `===` to the function it wraps: a new one over `f` has
  // the type to compare with.
  const same: IrExpr = { kind: "bin", op: "===", left: closing, right: { kind: "call", callee: factory, args: [f], type: toT, loc }, type: BOOL, loc };
  const set: IrExpr = { kind: "unary", op: "!", operand: { kind: "isUndef", operand: closing, type: BOOL, loc }, type: BOOL, loc };
  const seen = call.type.kind === "record" || call.type.kind === "object";
  return {
    body: [
      { kind: "varDecl", localId: "c.0", init: { kind: "logical", op: "&&", left: set, right: same, type: BOOL, loc }, loc },
      { kind: "if", cond: c, then: [{ kind: "assign", localId: id, value: none(toT, loc), loc }], else_: null, loc },
      { kind: "varDecl", localId: "r.0", init: call, loc },
      {
        kind: "if",
        cond: c,
        then: [
          ...(!delegateMayClose(L) ? [] : seen ? noteAnswer(L, "%iterclose", r, loc) : [setNote(L, "%iterclose", ANSWER.value, loc)]),
          setNote(L, UNSEEN, 1, loc),
          { kind: "return", value: { kind: "slotUndef", type: toT.ret, loc } as IrExpr, loc },
        ],
        else_: null,
        loc,
      },
      stop,
    ],
    locals: [{ id: "c.0", name: "closing", type: BOOL, mutable: false }, { id: "r.0", name: "r", type: call.type, mutable: false }],
  };
}
