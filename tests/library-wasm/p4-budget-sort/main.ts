// SEMANTICS.md S153: the runtime's own loops are charged in proportion to
// their work: a sort stops inside the sort, at the same comparison on V8 and
// wasmtime.
import * as pw from "pw";

const xs: number[] = [];
export function build(n: number): void {
  for (let i = 0; i < n; i++) xs.push((i * 7919) % 100003);
}
export function sortIt(): void {
  let compared = 0;
  xs.sort((a, b) => {
    compared++;
    pw.tally(compared);
    return a - b;
  });
  pw.tally(-1);
}
