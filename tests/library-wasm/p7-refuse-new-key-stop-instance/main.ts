// One write in a generic function: a stop for `A` in both lowerings, for
// `B` only in the one that shares the tuple. A new stop at an old place.
import * as pw from "pw";

interface A { a: number[]; b?: number[]; c?: number[] }
interface B { d: number[]; b?: number[]; c?: number[] }
const fill = <T extends { b?: number[]; c?: number[] }>(p: T): T => {
  for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each];
  return p;
};
const readA = (text: string): number => (JSON.parse(text) as A).a.length;
const own: number[] = [0, 0, 0, 1];
const turn = (r: [number, number, number, number] | undefined, text: string): number => {
  const x = { rotation: r ?? own, parts: JSON.parse(text) as B };
  return x.rotation.length + x.parts.d.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, '{"d":[1]}') + readA('{"a":[1]}'));
}
export function write(): void {
  pw.note_f64(fill<A>({ a: [1] }).a.length + fill<B>({ d: [1] }).d.length);
}
