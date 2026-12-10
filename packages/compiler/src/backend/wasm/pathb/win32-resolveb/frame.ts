/* The frame of %w.path.win32Resolve's body: its Code, the string type and
 * its locals. pathb/win32-resolve.ts's win32ResolveHelper builds it once and
 * hands it to each step's emitter in win32-resolveb/ (pick-pathb, root, tail,
 * finish) in turn, then sets the body from its Code. Passed explicitly, never
 * a module-level singleton. */
import type { Code } from "../../code.js";

/** The shared state of %w.path.win32Resolve's body emitters. Parameter:
 * PARTS = 0; the declared locals follow in setBody's order. */
export interface Win32ResolveFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The string (i16 array) type index. */
  readonly strT: number;
  /** Local 0. */
  readonly PARTS: number;
  /** Local 1. */
  readonly N: number;
  /** Local 2. */
  readonly I: number;
  /** Local 3. */
  readonly DEV: number;
  /** Local 4. */
  readonly TAIL: number;
  /** Local 5. */
  readonly RESOLVEDABS: number;
  /** Local 6. */
  readonly PATHB: number;
  /** Local 8. */
  readonly FAST: number;
  /** Local 9. */
  readonly A0: number;
  /** Local 10. */
  readonly EMPTYORDOT: number;
  /** Local 11. */
  readonly PLEN: number;
  /** Local 12. */
  readonly ROOTEND: number;
  /** Local 13. */
  readonly DEVICE: number;
  /** Local 14. */
  readonly ISABS: number;
  /** Local 15. */
  readonly CODE: number;
  /** Local 16. */
  readonly J: number;
  /** Local 17. */
  readonly LAST: number;
  /** Local 18. */
  readonly FPSTART: number;
  /** Local 19. */
  readonly FPLEN: number;
  /** Local 20. */
  readonly BREAKOUTER: number;
  /** Local 21. */
  readonly K: number;
  /** Local 22. */
  readonly NORM: number;
  /** Local 23. */
  readonly OUT: number;
  /** Local 25. */
  readonly NT: number;
}
