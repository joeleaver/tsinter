/* The dynInvoke methods that call one of Array.prototype's own methods on
 * any value, `[].slice.call(x)` (GH #961): the name the frontend builds, the
 * validator checks and the emitter takes apart. */

/** What such a dynInvoke's method starts with; no JavaScript call spells it. */
export const BORROWED_CALL = "%borrow.";

/** What the method starts with where the list must have no holes: a slice
 * that meets one fails as one that cannot run does. */
export const BORROWED_WHOLE_CALL = "%borrow.whole.";

/** The `calleeName` of one read from `Array.prototype`: the word its failure
 * names, `call` or `apply`, belongs to one read from `[]`. */
export const BORROWED_FROM_PROTOTYPE = "Array.prototype";

/** Every `calleeName` such a dynInvoke has. */
export const BORROWED_CALLEES: readonly string[] = ["call", "apply", BORROWED_FROM_PROTOTYPE];

const BORROWED_METHODS = ["join", "slice"] as const;

/** The methods that can be borrowed. */
export type BorrowedMethod = (typeof BORROWED_METHODS)[number];

export function isBorrowedMethod(name: string): name is BorrowedMethod {
  return (BORROWED_METHODS as readonly string[]).includes(name);
}

/** The method a dynInvoke's `method` borrows, or null for an ordinary one. */
export function borrowedMethodOf(method: string): BorrowedMethod | null {
  const prefix = method.startsWith(BORROWED_WHOLE_CALL) ? BORROWED_WHOLE_CALL : BORROWED_CALL;
  const name = method.startsWith(prefix) ? method.slice(prefix.length) : "";
  return isBorrowedMethod(name) ? name : null;
}
