// SEMANTICS.md S119 (a): the host takes a string, so one that is missing stops
// by name (Node would hand undefined on).
import * as pw from "pw";

const rows: string[] = ["one"];

export function send(i: number): void {
  pw.log(rows[i]!);
}
