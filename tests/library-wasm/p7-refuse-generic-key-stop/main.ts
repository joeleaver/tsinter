// The write in `put` stops in both lowerings. In a generic function that is
// not enough: which instance's stop it is cannot be told, so it counts as new.
import * as pw from "pw";

interface A { a: number[]; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cut = (w: A): { a: number[] } => w;
const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
  pw.note_f64(cut({ a: [1] }).a.length);
  pw.log(String(put<A>({ a: [1] }, "b").b));
}
