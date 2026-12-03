// SEMANTICS.md S153: JSON.parse of a big text is charged as it goes: with a
// small budget it stops inside the parse.
import * as pw from "pw";

let text = "";
export function build(n: number): void {
  const rows: { id: number; name: string; tags: string[] }[] = [];
  for (let i = 0; i < n; i++) rows.push({ id: i, name: "row " + i, tags: ["a", "b" + (i % 10)] });
  text = JSON.stringify(rows);
  pw.note_f64(text.length);
}
export function parse(): void {
  const v = JSON.parse(text) as unknown[];
  pw.note_f64(v.length);
}
