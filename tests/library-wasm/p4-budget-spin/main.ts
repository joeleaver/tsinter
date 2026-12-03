// SEMANTICS.md S153: `while (true) {}` stops when the budget runs out, with
// code 6, and the instance is stopped for good (S140).
import * as pw from "pw";

export function ok(): void { pw.note_f64(1); }
export function spin(): void {
  while (true) {}
}
