// SEMANTICS.md S153: catastrophic backtracking stops: the regex engine's
// steps are charged.
import * as pw from "pw";

export function test(n: number): void {
  pw.note_f64(/^(a+)+$/.test("a".repeat(n) + "b") ? 1 : 0);
}
