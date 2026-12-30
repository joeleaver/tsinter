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
  | { stop: string }
  /** This literal takes its place, giving Node's answer for a pattern of undefined. */
  | { regex: string; flags: string };

/** `value`, tested once for its slot's undefined (null in a reference
 * kind); for a missing one, what `why` says. Placed by the lowering where
 * only the source gives the text or the place, elsewhere by
 * backend/shared/missing/add-presence.ts. A program
 * without the shared checks (IrModule.uncheckedMissing) has none. */
export type IrExprPresent = { kind: "present"; value: IrExpr; why: Missing; type: IrType; loc: SrcLoc };

/** V8's messages for a key or an element a weak collection can't hold. */
export const WEAK_MAP_KEY_MSG = "Invalid value used as weak map key";
export const WEAK_SET_MSG = "Invalid value used in weak set";

/** The stop of a bigint operator where Node answers a number, which no bigint slot holds. */
export const NUMBER_STOP =
  "a bigint operator over a value holding undefined (Node answers a number, which this bigint-typed result cannot hold — SEMANTICS.md S119)";
