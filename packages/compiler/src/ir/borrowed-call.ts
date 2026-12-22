/* The dynInvoke methods that call one of Array.prototype's own methods on
 * any value, `[].slice.call(x)` (GH #961): the name the frontend builds, the
 * validator checks and the emitter takes apart. */

/** What such a dynInvoke's method starts with; no JavaScript call spells it. */
export const BORROWED_CALL = "%borrow.";

const BORROWED_METHODS = ["join", "slice"] as const;

/** The methods that can be borrowed. */
export type BorrowedMethod = (typeof BORROWED_METHODS)[number];

export function isBorrowedMethod(name: string): name is BorrowedMethod {
  return (BORROWED_METHODS as readonly string[]).includes(name);
}

/** The method a dynInvoke's `method` borrows, or null for an ordinary one. */
export function borrowedMethodOf(method: string): BorrowedMethod | null {
  const name = method.startsWith(BORROWED_CALL) ? method.slice(BORROWED_CALL.length) : "";
  return isBorrowedMethod(name) ? name : null;
}
