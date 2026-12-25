// SEMANTICS.md S164: `r ?? own` is refused with a copy of the tuple and
// built with the tuple shared, also where the library calls its host.
import * as pw from "pw";

const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
export function run(): void {
  const q: [number, number, number, number] = [1, 2, 3, 4];
  pw.note_f64(turn(q));
  pw.note_f64(turn());
  pw.log(q.join() + " " + own.join());
}
