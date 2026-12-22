/* Marks on an expression whose slot may hold undefined where the program
 * needs a value (SEMANTICS.md S119 (a)): a Map, a regex, a Buffer, a
 * bigint … used as a receiver, iterable, constructor or operand. The
 * lowering sets them (frontend exprs/empty-use.ts), a pass drops those
 * no undefined can reach (lowering/empty-slots.ts), and the emitter tests
 * the value where it is marked and throws Node's TypeError. (A string or
 * array binding's mark is `undefRecv`, exprs/undef-guards.ts.) */
export interface EmptyUse {
  /** The TypeError's message, thrown as soon as the marked value is
   * evaluated: before a call's arguments, as in Node. */
  undefThrow?: string;
  /** That error's `code`, if it has one. */
  undefCode?: string;
  /** The same test on a node's receiver once its other operands have run
   * (`b[i()]`, `b[i()] = v()`, `re.lastIndex = v()`, `new X(a())`): the
   * message, or null where it names the run-time index or key. */
  undefLate?: string | null;
  /** The named fence (S122) that ends the program there instead, where Node
   * goes on with a value the result's type cannot hold (`x++` on a bigint
   * is NaN), or where its message is not printed. */
  undefStop?: string;
  /** A bigint operator's two operands, tested once both have run: Node
   * cannot mix a bigint with undefined. Two undefineds make NaN in Node:
   * the named fence's text. */
  undefMix?: string;
  /** A node that only answers undefined of this slot kind (slotKind): a ternary
   * whose `else_` is the answer for a value, or a helper call handing its
   * argument on. */
  undefAnswer?: string;
}

/** The name prefix of the helpers an `undefAnswer` call goes to. */
export const EMPTY_CHECK = "%empty.check.";

export function emptyUse(e: object): EmptyUse {
  return e as EmptyUse;
}

/** Whether evaluating `e` itself throws, or ends the program, where a slot
 * is empty. */
export function throwsWhenEmpty(e: object): boolean {
  const m = emptyUse(e);
  return m.undefThrow !== undefined || m.undefStop !== undefined || m.undefLate !== undefined || m.undefMix !== undefined;
}

/** `e` with `marks` added. */
export function withEmptyUse<T extends object>(e: T, marks: EmptyUse): T {
  return { ...e, ...marks };
}
