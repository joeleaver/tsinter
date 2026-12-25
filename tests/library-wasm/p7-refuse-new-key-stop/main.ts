// Only the lowering that shares the tuple gets as far as the copy of a
// `Parts` beside it, which gives `p[key] = [each]` its stop for other keys:
// the program stays refused.
import * as pw from "pw";

interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => {
  for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each];
  return p;
};
const own: number[] = [0, 0, 0, 1];
const turn = (r: [number, number, number, number] | undefined, text: string): number => {
  const x = { rotation: r ?? own, parts: JSON.parse(text) as Parts };
  return x.rotation.length + x.parts.a.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, '{"a":[1]}'));
}
export function write(): void {
  pw.note_f64(fill({ a: [1] }).a.length);
}
