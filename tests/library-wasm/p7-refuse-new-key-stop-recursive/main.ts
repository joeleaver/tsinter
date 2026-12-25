// `A` and `B` are recursive types of one structure. `A` is copied in both
// lowerings, `B` only in the one that shares the tuple: the stop for `B` is new.
import * as pw from "pw";

interface A { d: number; next?: A; b?: number[]; c?: number[] }
interface B { d: number; next?: B; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cutA = (w: A): { d: number } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => {
  const x: { r: number[]; p: { d: number } } = { r: r ?? own, p: w };
  return x.r.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, { d: 2 }));
  pw.note_f64(cutA({ d: 1 }).d);
  pw.log(String(put<A>({ d: 1 }, "b").b));
  pw.log(String(put<B>({ d: 2 }, "c").c));
}
