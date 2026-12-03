// SEMANTICS.md S153: the budget is the host's to set; an export call does
// not reset it. work(10000) costs a little over 10000 units (one per
// iteration), so 25000 is
// two calls' worth: set once, the third call stops; set again before each
// call, every call finishes. A negative budget is unlimited.
import * as pw from "pw";

let total = 0;
export function work(n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += i;
  total += s;
  return s;
}
export function sum(): number { return total; }
