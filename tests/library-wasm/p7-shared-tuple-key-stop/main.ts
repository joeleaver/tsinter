// `p[key] = [each]` stops for a key its type does not name, with the tuple
// copied and with it shared: `read` copies such a record in both. The tuple
// is shared then, and the keys the type names are written (SEMANTICS.md S125).
import * as pw from "pw";

interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => {
  for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each];
  return p;
};
const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
const read = (text: string): Parts => JSON.parse(text) as Parts;
export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
  pw.note_f64(read('{"a":[1]}').a.length);
}
export function write(): void {
  const p = fill({ a: [1] });
  pw.note_f64(p.b![0]!);
  pw.note_f64(p.c![0]!);
}
