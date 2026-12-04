// SEMANTICS.md S153: a sort with a leaf comparator is metered: 100,000
// elements cost about 4.87M units (the comment in rows_p4.py says how).
import * as pw from "pw";

const xs: number[] = [];
export function build(n: number): void {
  for (let i = 0; i < n; i++) xs.push((i * 7919) % 100003);
}
export function sortIt(): void {
  xs.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < xs.length; i++) sum = (sum * 31 + xs[i]! * (i + 1)) % 1000000007;
  pw.note_f64(xs[0]!);
  pw.note_f64(xs[xs.length - 1]!);
  pw.note_f64(sum);
}
