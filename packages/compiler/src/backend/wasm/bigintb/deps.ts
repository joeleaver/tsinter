/* What bigint.ts's BigBuilder needs from the emitter that owns it:
 * BigDeps. */
import type { Code } from "../code.js";
import type { ValType } from "../module.js";

export interface BigDeps {
  /** The flat string type `(ref null $chars)` and its array index. */
  strRef: () => ValType;
  strType: () => number;
  lit: (c: Code, s: string) => void;
  concat: () => number;
  /** Number::toString of an f64 (the RangeError message's number). */
  f64ToStr: () => number;
  /** Set the exception cell to a fresh builtin error (no unwind); `code`
   * fills the error's `.code`. */
  throwError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, code?: string) => void;
}
