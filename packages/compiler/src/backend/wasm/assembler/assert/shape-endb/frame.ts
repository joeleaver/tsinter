/* The frame of %w.assert.shapeEnd's body: its Code, the array types, the
 * shape's globals, the clearAll closure and the locals. assert/shape-end.ts's
 * shapeEndHelper builds it once and hands it to each step's emitter in
 * shape-endb/ (present, lines, lcs, walk) in turn, then sets the body from
 * its Code. Passed explicitly, never a module-level singleton. */
import type { Code } from "../../../code.js";

/** The shared state of %w.assert.shapeEnd's body emitters. Parameters:
 * MSG = 0, HASMSG = 1; the declared locals follow in setBody's order. */
export interface ShapeEndFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The error struct type index (exc().errT). */
  readonly errT: number;
  /** The mutable string-array type index (alines / elines). */
  readonly strArrT: number;
  /** The mutable i32-array type index (the LCS table). */
  readonly i32ArrT: number;
  /** The shape's actual-error global. */
  readonly errGlobal: number;
  /** Slot 0's expected string value global. */
  readonly val0: number;
  /** Slot 1's expected string value global. */
  readonly val1: number;
  /** Slot 2's expected string value global. */
  readonly val2: number;
  /** Slot 0's present-flag global. */
  readonly present0: number;
  /** Slot 1's present-flag global. */
  readonly present1: number;
  /** Slot 2's present-flag global. */
  readonly present2: number;
  /** Slot 0's is-regex flag global. */
  readonly isRegex0: number;
  /** Slot 1's is-regex flag global. */
  readonly isRegex1: number;
  /** Slot 2's is-regex flag global. */
  readonly isRegex2: number;
  /** Slot 0's expected regex value global. */
  readonly regexVal0: number;
  /** Slot 1's expected regex value global. */
  readonly regexVal1: number;
  /** Slot 2's expected regex value global. */
  readonly regexVal2: number;
  /** Emits the reset of every shape global (the error, flags and values). */
  readonly clearAll: () => void;
  /** Parameter 0. */
  readonly MSG: number;
  /** Parameter 1. */
  readonly HASMSG: number;
  /** Local 2. */
  readonly P0: number;
  /** Local 3. */
  readonly P1_: number;
  /** Local 4. */
  readonly P2: number;
  /** Local 5. */
  readonly AP0: number;
  /** Local 6. */
  readonly EQ0: number;
  /** Local 7. */
  readonly EQ1: number;
  /** Local 8. */
  readonly EQ2: number;
  /** Local 9. */
  readonly CODEACT: number;
  /** Local 10. */
  readonly MATCH: number;
  /** Local 11. */
  readonly ALINES: number;
  /** Local 12. */
  readonly ELINES: number;
  /** Local 13. */
  readonly AN: number;
  /** Local 14. */
  readonly EN: number;
  /** Local 15. */
  readonly LTAB: number;
  /** Local 16. */
  readonly I: number;
  /** Local 17. */
  readonly J: number;
  /** Local 18. */
  readonly A1: number;
  /** Local 19. */
  readonly A2: number;
  /** Local 20. */
  readonly LINEMARK: number;
  /** Local 21. */
  readonly DIFFMARK: number;
  /** Local 22. */
  readonly RESULT: number;
  /** Local 23. */
  readonly REBC: number;
  /** Local 24. */
  readonly RECNT: number;
}
