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
  /** The same test on a node's receiver once its other operands have run
   * (`b[i()]`, `b[i()] = v()`, `re.lastIndex = v()`, `new X(a())`): the
   * message, or null where it names the run-time index. */
  undefLate?: string | null;
  /** A bigint operator's operands, tested once both have run: Node cannot
   * mix a bigint with undefined. The text is the named fence (S122) for
   * the uses Node answers with a number, which a bigint slot cannot hold. */
  undefMix?: string;
  /** A ternary added only to answer undefined of the type it tests: its
   * `cond` is the `isUndef` test. */
  undefAnswer?: true;
}

export function emptyUse(e: object): EmptyUse {
  return e as EmptyUse;
}

/** `e` with `marks` added. */
export function withEmptyUse<T extends object>(e: T, marks: EmptyUse): T {
  return { ...e, ...marks };
}
