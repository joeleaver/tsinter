// GH #1003: the program's own queueMicrotask is refused, also beside a
// thenable's await (where: wasm-reach-names.test.ts).
import * as pw from "pw";

const now = (): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve().then(done, failed);
  },
});
const task = async (): Promise<void> => {
  await now();
  pw.note_f64(1);
};
export function run(): void {
  void task();
  queueMicrotask(() => pw.note_f64(2));
}
