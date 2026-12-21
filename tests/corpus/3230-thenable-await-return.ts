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

// What a `() => void` function really returned: a promise or a thenable an
// await, an async return or a then callback's result waits for.
const slow = async () => { await null; await null; log("slow"); };
const f: () => void = slow;
const rej: () => void = async () => { await null; throw new Error("R"); };
const t = (name: string, fails = false): PromiseLike<void> => ({
  then(done, failed) {
    log("T" + name);
    return (fails ? Promise.reject<void>(new Error("bad")) : Promise.resolve()).then(done, failed);
  },
});
const pl = (n: number): PromiseLike<number> => ({
  then(done, failed) {
    log("PL" + n);
    if (n > 2) return Promise.reject(new Error("big")).then(undefined, failed);
    return Promise.resolve(n).then(done, failed);
  },
});
function declared(): void { return f(); }
function inFinally(): void { try { return f(); } finally { rejected(); log("fin"); } }
const rejected = (): void => { declared(); };
class A { run(): void { return f(); } cb: () => void = f; go(): void { this.run(); } }
class B extends A { run(): void { log("B"); return super.run(); } }
const twice = (g: () => void): (() => void) => { let d = false; return () => { if (d) return; d = true; return g(); }; };
async function generic<T>(g: () => T): Promise<T> { return g(); }
const ticked = (): boolean => true;
interface Service { start(): void; stop: () => void }
// Each case runs beside its own counted ticks, after the one before it is done.
const cases: [string, () => void][] = [
  ["await", () => { const g: () => void = () => t("g"); const h: (() => void) | undefined = f; (async () => { await f(); log("1"); await g(); log("2"); await h?.(); log("3"); await declared(); log("4"); })(); }],
  ["await rejects", () => { (async () => { try { await rej(); log("no"); } catch (e) { log("c " + String(e)); } })(); }],
  ["plain callbacks", () => { (async () => { const g: () => void = () => { f(); }; await g(); log("g"); await [1].forEach(() => {}); log("h"); const v = () => void f(); await v(); log("v"); })(); }],
  ["a promise's resolve", () => { let rs: () => void = () => {}; const p = new Promise<void>((r) => { rs = r; }); (async () => { f(); await rs(); log("rs"); })(); p.then(() => { log("p"); }); }],
  ["return", () => { const a = async () => f(); const b = async (): Promise<void> => { return f(); }; a().then(() => { log("a"); }); b().then(() => { log("b"); }); (async () => t("r", true))().catch((e) => { log(String(e)); }); }],
  ["return through finally", () => { const a = async (): Promise<void> => { try { return f(); } finally { log("fin"); } }; a().then(() => { log("a"); }); const b = async (): Promise<void> => { try { return rej(); } catch (e) { log("never"); } finally { log("fin2"); await null; log("fin2b"); } }; b().catch((e) => { log("b " + String(e)); }); }],
  ["return a thenable through finally", () => { const a = async (): Promise<void> => { try { try { return t("x"); } finally { log("in"); } } finally { await null; log("out"); } }; a().then(() => { log("a"); }); const b = async (): Promise<void> => { try { return t("y", true); } finally { log("finb"); } }; b().catch((e) => { log("b " + String(e)); }); const c = async (): Promise<void> => { try { return t("lost"); } finally { if (ticked()) throw new Error("instead"); } }; c().catch((e) => { log("c " + String(e)); }); }],
  ["one callback", () => { Promise.resolve().then(f).then(() => { log("b"); }); Promise.resolve().then(rej).catch((e) => { log("r " + String(e)); }); }],
  ["two callbacks", () => { Promise.resolve().then(f, f).then(() => { log("b"); }); Promise.reject(new Error("q")).then(f, f).then(() => { log("c"); }); }],
  ["passed along", () => { const run = (cb: () => void): void => { Promise.resolve().then(cb).then(() => { log("b"); }); Promise.resolve().then(() => cb()).then(() => { log("c"); }); Promise.resolve().then(() => { cb(); }).then(() => { log("d"); }); }; run(slow); run(() => t("x")); run(() => { log("v"); }); }],
  ["methods", () => { const s: Service = { async start() { await slow(); log("started"); }, stop: () => slow() }; (async () => { const b: A = new B(); await b.run(); log("run"); await b.cb(); log("cb"); await b.go(); log("go"); await s.start(); log("1"); await s.stop(); log("2"); })(); }],
  ["a sync finally", () => { (async () => { await inFinally(); log("g"); })(); }],
  ["branches", () => { const c = (b: boolean): void => b ? f() : log("no"); (async () => { await c(true); log("T"); await c(false); log("F"); })(); const o: { cb?: () => void } = {}; (async () => { f(); await o.cb?.(); log("none"); })(); }],
  ["variables", () => { (async () => { const r = f(); if (r === undefined) log("u"); await r; log("1"); })(); (async () => { let r = f(); r = rej(); try { await r; } catch (e) { log("c " + String(e)); } })(); }],
  ["unions", () => { const g: () => Promise<void> | void = f; (async () => { await g(); log("g"); })(); const h: () => PromiseLike<void> | void = () => declared(); (async () => { await h(); log("h"); })(); }],
  ["a value dropped", () => { const g: () => void = () => pl(1); (async () => { await g(); log("g"); })(); const g2: () => void = () => pl(3); (async () => { try { await g2(); } catch (e) { log("g2 " + String(e)); } })(); }],
  ["higher order", () => { const o = twice(f); (async () => { await o(); log("o1"); await o(); log("o2"); for (const x of [f, () => {}, rej]) { try { await x(); log("x"); } catch (e) { log("x " + String(e)); } } })(); generic(f).then(() => { log("w"); }); Promise.try(f).then(() => { log("try"); }); }],
];
const next = (i: number): void => {
  if (i === cases.length) return;
  log("-- " + cases[i]![0]);
  cases[i]![1]();
  ticks("o", 14);
  setTimeout(() => { next(i + 1); }, 5);
};
main().then(() => { setTimeout(() => { next(0); }, 5); });
