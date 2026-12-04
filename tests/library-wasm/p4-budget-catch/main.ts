// SEMANTICS.md S153: a budget stop is a trap, not an exception: a catch-all
// loop around the spinning call still stops (its catch runs only for the
// script's own throws).
import * as pw from "pw";

function boom(): void { throw new Error("boom"); }
function spin(): void {
  while (true) {}
}

export function run(): void {
  let k = 0;
  while (true) {
    try {
      if (k++ < 3) boom();
      else spin();
    } catch {
      pw.note_f64(k);
    } finally {
      pw.note_f64(-k);
    }
  }
}
