// GH #1003: when an awaited `then` is called and when the await continues,
// beside counted ticks of the promise queue, for each way `then` can settle.
import * as pw from "pw";

const ticks = (n: number): void => {
  let p = Promise.resolve();
  for (let i = 1; i <= n; i++) p = p.then(() => pw.log("o" + i));
};
type Settle = (done: () => void, failed: (why: unknown) => void) => void;
const made = (settle: Settle): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    pw.log("then");
    settle(() => { if (done) done(); }, (why) => { if (failed) failed(why); });
    return new Promise<void>(() => {}).then(done, failed);
  },
});
const chained = (): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    pw.log("then");
    return Promise.resolve().then(done, failed);
  },
});
const waits = async (name: string, u: PromiseLike<void>): Promise<void> => {
  pw.log(name);
  try {
    await u;
    pw.log("after");
  } catch (e) {
    pw.log("caught " + String(e));
  }
};
const beside = (name: string, u: PromiseLike<void>): void => {
  ticks(6);
  void waits(name, u);
  pw.log("body done");
};

export function sync(): void { beside("sync", made((done) => done())); }
export function late(): void { beside("late", made((done) => { void Promise.resolve().then(() => done()); })); }
export function throwsBefore(): void { beside("throws before", made(() => { throw new Error("T"); })); }
export function throwsAfter(): void { beside("throws after", made((done) => { done(); throw new Error("T"); })); }
export function twice(): void { beside("twice", made((done) => { done(); done(); })); }
export function doneThenFailed(): void { beside("done, failed", made((done, failed) => { done(); failed(new Error("F")); })); }
export function failedThenDone(): void { beside("failed, done", made((done, failed) => { failed(new Error("F")); done(); })); }
export function chain(): void { beside("chain", chained()); }
export function returned(): void {
  ticks(6);
  const give = async (): Promise<void> => { return made((done) => done()); };
  void give().then(() => pw.log("given"));
}
