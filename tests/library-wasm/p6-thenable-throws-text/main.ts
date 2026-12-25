// GH #1003: a `then` that throws a string nobody listens to: the report
// carries the string (S140).
import * as pw from "pw";

const bad = (): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    pw.note_f64(2);
    throw "plain";
  },
});
export function unheard(): void {
  void (async () => { await bad(); })();
  pw.note_f64(1);
}
