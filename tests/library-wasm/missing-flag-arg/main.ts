// SEMANTICS.md S119 (a): the host takes a boolean, so one that is missing stops
// by name (Node would hand undefined on).
import * as pw from "pw";

const rows: boolean[] = [true];

export function send(i: number): void {
  pw.note_bool(rows[i]!);
}
