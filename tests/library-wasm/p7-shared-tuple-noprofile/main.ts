// Without a profile the imports are the ones the library calls.
import * as pw from "pw";

const own: number[] = [0, 0, 0, 1];
const turn = (r?: [number, number, number, number]): number => {
  const rotation = r ?? own;
  rotation[0] = rotation[0]! + 10;
  return rotation[0]!;
};
export function run(): void {
  pw.note_f64(turn([1, 2, 3, 4]) + turn());
}
