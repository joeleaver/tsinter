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
  /** The TypeError (ERR_INVALID_ARG_TYPE) Node's own check of an argument
   * throws: once every argument has run. */
  | { arg: string }
  /** V8's TypeError for an argument, as late. */
  | { after: string }
  /** This literal takes its place, giving Node's answer for a pattern of undefined. */
  | { regex: string; flags: string }
  /** This string does. */
  | { str: string }
  /** A typed array of so many zeros does. */
  | { zeros: number }
  /** An empty array, ArrayBuffer or URLSearchParams does. */
  | { empty: true }
  /** The missing base of a URL (`url.href` of one, as the base of `url.newBase`
   * and its like): the operation without a base takes its place, put in by
   * add-presence.ts. */
  | { noBase: true };

/** Does the program go on with something in the missing value's place? */
export const goesOn = (why: Missing): why is Extract<Missing, { regex: string } | { str: string } | { zeros: number } | { empty: true } | { noBase: true }> =>
  "regex" in why || "str" in why || "zeros" in why || "empty" in why || "noBase" in why;

/** `value`, tested once for its slot's undefined (null in a reference
 * kind); for a missing one, what `why` says. Placed by the lowering where
 * only the source gives the text or the place, elsewhere by
 * backend/shared/missing/add-presence.ts. A program
 * without the shared checks (IrModule.uncheckedMissing) has none. */
export type IrExprPresent = {
  kind: "present";
  value: IrExpr;
  why: Missing;
  /** Only the test counts, the value is not used: ahead of a tuple's length,
   * which is a number ("length"); or of the bigint or the text made from that
   * number, which is no read of the tuple either ("test"; S125 (J)). */
  only?: "length" | "test";
  type: IrType;
  loc: SrcLoc;
};

/** V8's messages for a key or an element a weak collection can't hold. */
export const WEAK_MAP_KEY_MSG = "Invalid value used as weak map key";
export const WEAK_SET_MSG = "Invalid value used in weak set";

/** V8's message for a missing value being iterated, where it does not name the source. */
export const NOT_ITERABLE_MSG = "undefined is not iterable (cannot read property Symbol(Symbol.iterator))";

/** V8's message for `x instanceof C` with C missing. */
export const INSTANCEOF_MSG = "Right-hand side of 'instanceof' is not an object";

/** The stop of a bigint operator where Node answers a number, which no bigint slot holds. */
export const NUMBER_STOP =
  "a bigint operator over a value holding undefined (Node answers a number, which this bigint-typed result cannot hold — SEMANTICS.md S119)";
