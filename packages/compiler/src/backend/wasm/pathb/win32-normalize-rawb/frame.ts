/* The frame of %w.path.w32NormalizeRaw's body: its Code, the string type and
 * its locals. pathb/win32-normalize-raw.ts's w32NormalizeRawHelper builds it
 * once and hands it to each step's emitter in win32-normalize-rawb/ (prelude,
 * unc-root, device-root, tail, guards, finish) in turn, then sets the body
 * from its Code. Passed explicitly, never a module-level singleton. */
import type { Code } from "../../code.js";

/** The shared state of %w.path.w32NormalizeRaw's body emitters. Parameter:
 * PATH = 0; the declared locals follow in setBody's order. */
export interface Win32NormalizeRawFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The string (i16 array) type index. */
  readonly strT: number;
  /** Local 0. */
  readonly PATH: number;
  /** Local 1. */
  readonly LEN: number;
  /** Local 2. */
  readonly ROOTEND: number;
  /** Local 3. */
  readonly HASDEV: number;
  /** Local 4. */
  readonly ISABS: number;
  /** Local 5. */
  readonly CODE: number;
  /** Local 6. */
  readonly J: number;
  /** Local 7. */
  readonly LAST: number;
  /** Local 8. */
  readonly FPSTART: number;
  /** Local 9. */
  readonly FPLEN: number;
  /** Local 10. */
  readonly DEV: number;
  /** Local 11. */
  readonly CI: number;
  /** Local 12. */
  readonly PDLEN: number;
  /** Local 13. */
  readonly DEVSCRATCH: number;
  /** Local 15. */
  readonly TAIL: number;
  /** Local 16. */
  readonly NORM: number;
  /** Local 17. */
  readonly RESULT: number;
  /** Local 18. */
  readonly INDEX: number;
  /** Local 19. */
  readonly OUTLEN: number;
  /** Local 20. */
  readonly POS: number;
}
