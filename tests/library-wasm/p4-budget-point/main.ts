// SEMANTICS.md S153: the stop's point is the module's, not the engine's: the
// last value the loop reported is the same on V8 and wasmtime.
import * as pw from "pw";

export function count(): void {
  let i = 0;
  let j = 0;
  while (true) {
    i++;
    if (++j === 3) {
      j = 0;
      pw.tally(i);
    }
  }
}
