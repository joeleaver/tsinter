/* A fault of the compiler's own in a part of it a build can do without.
 *
 * Such a part is tried, and left out where it fails: the program builds as if
 * there were none, and no fault in it may fail a build. But it must not stay
 * hidden either: whoever runs the compiler gets a warning, and the tests of
 * the part ask that there is none. */
import { PoisonError } from "./frontend/lowering/lower-errors.js";

/** The object rests that ask a copy for its original (GH #312). */
export const RESTS = "object rests over copied records";

/** Reports the exception `e`, unless it is the one lowering refuses code
 * with. */
export function reportFault(part: string, e: unknown): void {
  if (e instanceof PoisonError) return;
  const what = e instanceof Error ? e.stack ?? e.message : String(e);
  process.emitWarning(`tsinter: internal error in ${part}; the program is built without them. Please report this.\n${what}`, { code: "TSINTER_INTERNAL" });
}
