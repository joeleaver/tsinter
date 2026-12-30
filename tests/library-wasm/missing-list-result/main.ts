// SEMANTICS.md S119 (a): a list result that is missing stops by name. Inside
// the program the function may well answer undefined.
import * as pw from "pw";

const rows: Uint8Array[] = [new Uint8Array([1, 2])];

export function pick(i: number): Uint8Array {
  if (i === 0 && pick(5) === undefined) pw.put_bytes(rows[0]!);
  return rows[i]!;
}
