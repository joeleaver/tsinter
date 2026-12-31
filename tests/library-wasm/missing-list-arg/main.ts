// SEMANTICS.md S119 (a): the host takes a pointer and a length, so a typed
// array that is missing stops by name (Node would hand undefined on).
import * as pw from "pw";

const rows: Uint8Array[] = [new Uint8Array([1, 2])];

export function send(i: number): void {
  pw.put_bytes(rows[i]!);
}
