// GH #1003: a `then` that throws rejects the await; with nobody listening
// that is fatal at the export's drain, and the next call is refused.
import * as pw from "pw";

const bad = (): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    pw.note_f64(2);
    throw new Error("from then");
  },
});
const task = async (): Promise<void> => {
  await bad();
  pw.note_f64(-1);
};
export function heard(): void {
  task().catch(() => pw.note_f64(7));
}
export function unheard(): void {
  void task();
  pw.note_f64(1);
}
