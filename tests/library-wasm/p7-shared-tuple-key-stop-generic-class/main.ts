// The same generic class's instances, in records that are copied in both
// lowerings: neither stop is new, and the tuple is shared.
import * as pw from "pw";

interface A { d: Box<number>; b?: number[]; c?: number[] }
interface B { d: Box<Box<string>[]>; b?: number[]; c?: number[] }
class Box<T> { constructor(public v: T) {} }
const as = <K extends string>(v: string): K => v as K;
const put = <T extends { b?: number[]; c?: number[] }>(p: T, k: string): T => { p[as<"b">(k)] = [7]; return p; };
const cutA = (w: A): { d: Box<number> } => w;
const cutB = (w: B): { d: Box<Box<string>[]> } => w;
const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
  pw.note_f64(cutA({ d: new Box<number>(1) }).d.v);
  pw.log(cutB({ d: new Box([new Box("x")]) }).d.v[0]!.v);
  pw.log(String(put<A>({ d: new Box<number>(1) }, "b").b));
  pw.log(String(put<B>({ d: new Box([new Box("x")]) }, "b").b));
}
