/* `present`: a value, or Node's error where it is missing. */
import type { IrExpr } from "../expr.js";
import type { IrType, SrcLoc } from "../types.js";

/** What using a missing value does (SEMANTICS.md S119). */
export type Missing =
  /** TypeError: Cannot read properties of undefined (reading '<read>'). */
  | { read: string }
  /** TypeError with this message. */
  | { text: string }
  /** The program ends by name (S122): Node's answer has no place here. */
  | { stop: string };

/** `value`, tested once for its slot's undefined (null in a reference
 * kind); a missing one does what `why` says. Placed by the lowering where
 * only the source gives the text or the place, elsewhere by
 * backend/shared/missing/add-presence.ts. `early`: in a
 * program without the shared checks (S175) it only raises an error that a
 * `catch` of the function takes, else hands the missing value on: to a test
 * after the other operands (backend/shared/missing/late-stops.ts), or to an
 * operation that may never touch it. */
export type IrExprPresent = { kind: "present"; value: IrExpr; why: Missing; early?: true; type: IrType; loc: SrcLoc };

/** V8's messages for a key or an element a weak collection can't hold. */
export const WEAK_MAP_KEY_MSG = "Invalid value used as weak map key";
export const WEAK_SET_MSG = "Invalid value used in weak set";

/** The stop of a bigint operator where Node answers a number, which no bigint slot holds. */
export const NUMBER_STOP =
  "a bigint operator over a value holding undefined (Node answers a number, which this bigint-typed result cannot hold — SEMANTICS.md S119)";
