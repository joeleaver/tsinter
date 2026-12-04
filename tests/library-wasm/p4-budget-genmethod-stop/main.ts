// SEMANTICS.md S153: for-of over a class whose *[Symbol.iterator]() yields
// forever stops when the budget runs out, at the same point on V8 and
// wasmtime.
import * as pw from "pw";

class Naturals {
  *[Symbol.iterator](): Generator<number> {
    let i = 0;
    while (true) yield i++;
  }
}

export function walk(): void {
  for (const x of new Naturals()) {
    if (x % 3 === 0) pw.tally(x);
  }
}
