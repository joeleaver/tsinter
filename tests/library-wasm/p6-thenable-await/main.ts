// GH #1003: a task awaits an object with its own `then`; the object's
// promise is resolved by a later call of the export.
import * as pw from "pw";

let wake: (() => void) | null = null;
let steps = 0;
const wait = (): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    pw.note_f64(100);
    return new Promise<void>((resolve) => { wake = resolve; }).then(done, failed);
  },
});
const task = async (): Promise<void> => {
  pw.note_f64(101);
  await wait();
  steps++;
  pw.note_f64(102);
};
export function step(): void {
  pw.note_f64(steps);
  if (wake === null) void task();
  else wake();
  pw.note_f64(103);
}
