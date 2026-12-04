// SEMANTICS.md S153: a finite class generator method under an ample budget
// prints what Node prints, and what the module built without the budget
// prints.
import * as pw from "pw";

class Range {
  constructor(private readonly lo: number, private readonly hi: number) {}
  *[Symbol.iterator](): Generator<number> {
    for (let i = this.lo; i < this.hi; i++) yield i;
  }
}

export function walk(n: number): void {
  let sum = 0;
  let count = 0;
  for (const x of new Range(3, n)) {
    if (x % 7 === 0) continue;
    sum += x * x;
    count++;
  }
  pw.note_f64(count);
  pw.note_f64(sum);
}
