// PromiseLike<void> held as a hand-written thenable (docs: types/thenable-slot.ts):
// `await`, `return` from an async function and a then callback's result call
// its `then` one job later and only then, a throw out of `then` rejects, and
// the first of the two callbacks to run settles. Beside counted ticks, so a
// resolution one job early or late moves a line.
export {};
const log = (s: string): void => { console.log(s); };
const ticks = (name: string, n: number): void => {
  let p = Promise.resolve();
  for (let i = 1; i <= n; i++) p = p.then(() => { log(name + i); });
};
const lazy = (name: string): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    log("then " + name);
    return new Promise<void>((resolve) => { setTimeout(resolve, 1); }).then(done, failed);
  },
});
const sync = (name: string, times: number): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    log("then " + name);
    for (let i = 0; i < times; i++) if (done) done();
    if (failed) failed(new Error("late"));
    return new Promise<void>(() => {}).then(done, failed);
  },
});
const bad = (early: boolean): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    if (early && done) done();
    throw new Error("from then");
  },
});
const rejects = (why: unknown): PromiseLike<void> => ({
  then<A = void, B = never>(
    done?: ((value: void) => A | PromiseLike<A>) | null,
    failed?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    if (failed) failed(why);
    return new Promise<void>(() => {}).then(done, failed);
  },
});
const native = (): PromiseLike<void> => Promise.resolve();

async function ret(u: PromiseLike<void>): Promise<void> { return u; }
const conc = async (u: PromiseLike<void>) => u;

async function main() {
  lazy("unused");
  ticks("a", 8);
  log("1"); await sync("s1", 1); log("2");
  await native(); log("3");
  await sync("s2", 2); log("4");
  await lazy("l"); log("5");
  ticks("b", 10);
  await ret(sync("r", 1)); log("6");
  await ret(native()); log("7");
  await conc(sync("c", 1)); log("8");
  ticks("c", 10);
  await Promise.resolve().then(() => sync("cb", 1)); log("9");
  await Promise.resolve().then(() => native()); log("10");
  for (const t of [bad(true), bad(false), rejects("str"), rejects(7), rejects(new TypeError("te")), rejects(undefined)]) {
    ticks("d", 4);
    try { await t; log("ok"); } catch (e) { log("caught " + String(e) + " " + (e instanceof TypeError)); }
    try { await ret(t); log("ok"); } catch (e) { log("caught " + String(e) + " " + (e instanceof Error)); }
    await ret(t).then(() => { log("fine"); }, (e: unknown) => { log("second " + String(e)); });
  }
  await t2();
}
async function t2() {
  ticks("e", 6);
  const p = native();
  p.then(() => { log("x"); }).then(() => { log("y"); return sync("z", 1); }).then(() => { log("w"); });
  Promise.reject(new Error("q")).then(() => { log("no"); }, (e: unknown) => { log("rej " + String(e)); });
  Promise.resolve(3).then((n) => { log("n" + n); throw new Error("inner"); }, () => { log("never"); }).catch((e) => { log("outer " + String(e)); });
  const r = lazy("chain").then(() => { log("chained"); }, () => { log("no"); });
  log(typeof r + " " + (r === r));
  await r; log("end");
}
void main();
