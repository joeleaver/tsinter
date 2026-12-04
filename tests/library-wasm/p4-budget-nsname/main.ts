// SEMANTICS.md S153: a stop inside a namespace member names it with its
// namespace path, also when the member is not exported (its IR name carries
// the block's source position, which the name leaves out).
import * as pw from "pw";

namespace Phys {
  function step(): void {
    while (true) {}
  }
  export function spin(): void {
    pw.note_f64(1);
    step();
  }
}

export function run(): void { Phys.spin(); }
