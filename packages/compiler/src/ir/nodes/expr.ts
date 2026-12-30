/* Expressions: the IrExpr union, its operator and narrowing-mark types,
 * and the reserved dynamic keys declared beside them (ERRV_PROBE,
 * ITER_PROBE, TO_STRING_SETTER, ERR_OWN_NAME, ERR_MSG_UNSURE). */
import type { IrExprLiteral } from "./expr/literal.js";
import type { IrExprOperator } from "./expr/operator.js";
import type { IrExprBuiltin } from "./expr/builtin.js";
import type { IrExprCall } from "./expr/call.js";
import type { IrExprClass } from "./expr/class.js";
import type { IrExprDyn } from "./expr/dyn.js";
import type { IrExprUnion } from "./expr/union.js";
import type { IrExprLibIsland } from "./expr/lib-island.js";
import type { IrExprPresent } from "./expr/present.js";

export { goesOn, NUMBER_STOP, WEAK_MAP_KEY_MSG, WEAK_SET_MSG, type Missing } from "./expr/present.js";

/** Numeric binary ops. The bitwise six (`&`/`|`/`^`/`<<`/`>>`/`>>>`) have
 * JS ToInt32/ToUint32 semantics — operands convert (NaN/±Infinity → 0,
 * truncate, wrap mod 2^32), the operation runs in 32-bit space (shift
 * counts mask to 5 bits), and the result returns to f64 (`>>>` as Uint32,
 * the rest as Int32) — backends emit the scr_bit_* runtime helpers. */
/** GH #191: the key whose `%errv.kind` answer (9) says the error is one
 * the mirror helpers cover — a lone surrogate first, which no listing
 * shows. */
export const ERRV_PROBE = "\uD800%errv";

/** GH #655: the key a class instance's dynamic view (or a user error's
 * mirror) answers with a cursor over a fresh iterator when its class has
 * `[Symbol.iterator]()`, and with undefined otherwise (frontend
 * class-view-iter.ts; dynb/iter-cursor.ts asks it). */
export const ITER_PROBE = "\uD800%iter";

/** The key a class instance's view has when its class gives `toString` a
 * setter only (frontend class-views.ts; dynb/v8-text.ts asks it). */
export const TO_STRING_SETTER = "\uD800%setToString";

/** The operations of that cursor, its first argument. */
export const ITER_CURSOR = { advance: 0, value: 1, close: 2, delegateReturn: 3, delegateThrow: 4, send: 5 } as const;

/** GH #191: the encoding entry marking where an error's `name` became own
 * through a write from outside its class (err-own.ts nameWritten); the
 * symbol-key prefix keeps it out of every walker but the listing's. */
export const ERR_OWN_NAME = "\uD800@@ownName";

/** S080 (GH #193): the encoding entry marking where an error's `message`
 * was written while its slot held "" — an absent message (the write makes
 * an own ENUMERABLE property in Node) or a present empty one (it stays
 * non-enumerable); the slot cannot tell them apart, so a listing stops by
 * name there (err-own.ts messageWriting). */
export const ERR_MSG_UNSURE = "\uD800@@ownMessage";

export type IrNumBinOp =
  | "+" | "-" | "*" | "/" | "%" | "**"
  | "&" | "|" | "^" | "<<" | ">>" | ">>>"
  | "<" | "<=" | ">" | ">=" | "===" | "!==";

export type IrStrCmpOp = "<" | "<=" | ">" | ">=";

/** Narrowing assert mode's mark on a narrowed read (`downcast`,
 * `unionNarrow`): what the narrowing analysis said of it — "fresh" (proven:
 * a wrong value stops with SC9003) or "stale" (stale or after a stale read:
 * SC9004, the stop it warned of). */
export type NarrowingAssertMark = "fresh" | "stale";

export type IrExpr =
  | IrExprLiteral
  | IrExprOperator
  | IrExprBuiltin
  | IrExprCall
  | IrExprClass
  | IrExprDyn
  | IrExprUnion
  | IrExprLibIsland
  | IrExprPresent;
