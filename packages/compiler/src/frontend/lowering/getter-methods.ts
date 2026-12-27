/* A getter that answers a declared METHOD (`press(): number` satisfied by
 * `get press() { return fn; }`, GH #1134).
 *
 * The member is a dual one (types/dual-members.ts), as a data member with a
 * getter is: every read of it asks the getter. But a dual member changes its
 * interface for the whole program, and some uses of such a record are refused
 * (Object.values, a read by a run-time key, a class instance entering it). A
 * program can hold such a literal and be right as it is: in a function that
 * is never called, the literal is not lowered.
 *
 * So the program is lowered as before first. Only where that refused such a
 * literal, and with it the program, is it lowered again with those methods
 * dual. A program that builds without them is never changed by them. */
import { lowerAgain } from "../lib-host.js";
import type { LowerResult } from "./lower-api.js";
import { passValid } from "./pass-valid.js";

/** Whether one lowering makes such methods dual (LowererMode.getterMethods). */
export class GetterMethods {
  /** Did a lowering refuse a getter for a method it could make dual? */
  refused = false;
  /** `on`: are they dual, or only found? */
  constructor(readonly on: boolean) {}
}

/** The lowering `lower` makes, or the one with such methods dual where the
 * first is refused for one. Where that is refused too, its diagnostics are
 * what is left to say. */
export function chooseGetterMethods(lower: (getterMethods: GetterMethods) => LowerResult): LowerResult {
  const off = new GetterMethods(false);
  const first = lower(off);
  if (first.module !== null || !off.refused) return first;
  return lowerAgain(() => {
    const again = lower(new GetterMethods(true));
    if (again.module === null) return again.diagnostics.some((d) => d.code === "SC9001") ? null : again;
    return passValid(again) ? { ...again, refusedAs: first.diagnostics } : null;
  }) ?? first;
}
