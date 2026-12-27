/* GH #1137 (SEMANTICS.md S125 (a)): when a build lowers calls that pass a
 * class instance where only its structure is asked for as instances of the
 * called function (calls/structural-class.ts).
 *
 * The program is first lowered without them, every way the build may lower it
 * (lowering-choice.ts, keep-default.ts). If it builds so, that is the answer:
 * which of those lowerings is kept, and every byte of it, are as if these
 * calls had no rule. Only a program refused so, where some class instance met
 * a record it cannot be copied into, is lowered again with them, and its
 * diagnostics are then the second lowering's, which name what kept such a
 * call from its instance. */
import { lowerAgain } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";
import { passValid } from "./pass-valid.js";

/** The rule, in the lowerings of one program with or without it
 * (LowererMode.structuralClasses). */
export class StructuralClasses {
  /** Did a lowering refuse a class instance for a record? */
  found = false;

  /** `on`: may a call pass a class instance as its structure? */
  constructor(readonly on: boolean) {}
}

/** `lower`'s lowering of the program without the rule, or with it where the
 * program is refused without. */
export function chooseStructural(lower: (rule: StructuralClasses) => LowerResult): LowerResult {
  const off = new StructuralClasses(false);
  const base = lower(off);
  if (base.module !== null || !off.found) return base;
  return lowerAgain(() => {
    let withRule: LowerResult;
    try {
      withRule = lower(new StructuralClasses(true));
    } catch {
      // (No answer: the program keeps its named refusal.)
      return null;
    }
    return withRule.module === null || passValid(withRule) ? withRule : null;
  }) ?? base;
}
