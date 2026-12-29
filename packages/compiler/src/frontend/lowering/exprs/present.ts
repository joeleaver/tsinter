/* GH #1199 (SEMANTICS.md S119): the checks whose text or place only the
 * source tells. The others are put in by backend/shared/missing/add-presence.ts,
 * which also drops one of these around a value it can prove. */
import * as ts from "../../ts7/adapter.js";
import { NUMBER_STOP, type IrExpr, type Missing } from "../../../ir/nodes.js";
import { mayHoldSlotUndef } from "./undef-values.js";

/** Might the Map, Set, bigint or symbol `e` be missing? */
export function mayBeMissing(e: IrExpr): boolean {
  if (e.kind === "mapNew" || e.kind === "setNew" || (e.kind === "libCall" && e.fn.startsWith("big."))) return false;
  return mayHoldSlotUndef(e);
}

/** `e`, or what `why` says where it is missing. `early`: the operation may
 * never touch it (IrExprPresent). */
export function present(e: IrExpr, why: Missing, early = false): IrExpr {
  return mayBeMissing(e) ? { kind: "present", value: e, why, ...(early ? { early } : {}), type: e.type, loc: e.loc } : e;
}

/** The receiver of `access`, whose member the program reads; `?.` has
 * tested it already. */
export function presentRecv(access: ts.PropertyAccessExpression, receiver: IrExpr): IrExpr {
  return access.questionDotToken ? receiver : present(receiver, { read: access.name.text });
}

const ITERATING = "iterating a value holding undefined (Node throws a catchable TypeError: <the source> is not iterable — SEMANTICS.md S119 (a))";

/** A Map or Set being iterated: V8's `message`, or a named stop where V8's
 * spelling of the source is not rendered (null). */
export function presentIterable(e: IrExpr, message: string | null): IrExpr {
  return present(e, message === null ? { stop: ITERATING } : { text: message });
}

/** A bigint operand whose operator answers a number where it is missing. */
export const presentForNumber = (e: IrExpr): IrExpr => present(e, { stop: NUMBER_STOP });
