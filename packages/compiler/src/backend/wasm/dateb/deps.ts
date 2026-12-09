/* What date.ts's DateBuilder needs from the module it builds into:
 * DateDeps (the emitter's string type, the host's tzCall and the
 * module's named trap). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

export interface DateDeps {
  strRef: () => ValType;
  strType: () => number;
  /** `tsinter.tzCall`'s function index (abi.ts) — minted in every module
   * that reaches `date.parseGetTime`, the one static surface that reads
   * local time (an offset-less date-time). */
  tzCall: () => number | null;
  /** Emits the module's named trap (an uncatchable report) with `message`. */
  namedTrap: (c: Code, message: string) => void;
}
