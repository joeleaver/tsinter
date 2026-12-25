// `A` and `B` differ only in the type argument of a generic class. `A` is
// copied in both lowerings, `B` only in the one that shares the tuple: the
// stop for `B` is new.
import * as pw from "pw";

interface A { d: Box<number>; b?: number[]; c?: number[] }
interface B { d: Box<string>; b?: number[]; c?: number[] }
class Box<T> { constructor(public v: T) {} }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cutA = (w: A): { d: Box<number> } => w;
const own: number[] = [0, 1];
const turn = (r: [number, number] | undefined, w: B): number => {
  const x: { r: number[]; p: { d: Box<string> } } = { r: r ?? own, p: w };
  return x.r.length + x.p.d.v.length;
};
export function run(): void {
  pw.note_f64(turn(undefined, { d: new Box<string>("x") }));
  pw.note_f64(cutA({ d: new Box<number>(1) }).d.v);
  pw.log(String(put<A>({ d: new Box<number>(1) }, "b").b));
  pw.log(String(put<B>({ d: new Box<string>("x") }, "c").c));
}
