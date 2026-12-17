// PromiseLike<T> slots: a literal with a contextually typed `then`, a real
// promise beside it, class fields, optional members, arrays (one read past
// its end), PromiseLike<number>, and `.then` with two callbacks, null or
// undefined among them.
export {};
const log = (s: string): void => { console.log(s); };
const num = (n: number): PromiseLike<number> => ({
  then(done, failed) {
    log("then " + n);
    if (n < 0) return Promise.reject(new Error("neg")).then(undefined, failed);
    return Promise.resolve(n).then(done, failed);
  },
});
interface Opts { gate?: PromiseLike<void>; all: PromiseLike<void>[] }
class Holder { gate: PromiseLike<void>; constructor(g: PromiseLike<void>) { this.gate = g; } wait(): PromiseLike<void> { return this.gate; } }
let count = 0;
const gate: PromiseLike<void> = { then(done, failed) { count++; log("gate " + count); if (done) done(); return new Promise<void>(() => {}).then(done, failed); } };
async function add(a: PromiseLike<number>, b: PromiseLike<number>): Promise<number> { return (await a) + (await b); }
async function pass(a: PromiseLike<number>): Promise<number> { return a; }
async function lit(): Promise<number> { return { then(done, failed) { return Promise.resolve(41).then(done, failed); } }; }
async function tried(u: PromiseLike<number>): Promise<number> { try { return u; } catch (e) { log("local"); return 0; } }
async function opts(o: Opts) { if (o.gate) { await o.gate; } log("len " + o.all.length); for (const g of o.all) await g;  }
const ticks = (name: string, n: number): void => { let p = Promise.resolve(); for (let i = 1; i <= n; i++) p = p.then(() => { log(name + i); }); };
async function main() {
  ticks("a", 12);
  log(String(await add(num(1), num(2))));
  log(String(await pass(num(5))));
  log(String(await lit()));
  try { await pass(num(-1)); } catch (e) { log(String(e)); }
  try { await tried(num(-1)); } catch (e) { log("out " + String(e)); }
  await opts({ gate, all: [gate, Promise.resolve(), gate] });
  await opts({ all: [] });
  const h = new Holder(gate); await h.wait(); await h.gate;
  ticks("b", 12);
  await Promise.resolve(1).then(() => { log("in"); return gate; }, () => {}); log("k");
  await gate.then(() => gate, () => gate); log("k2");
  await Promise.reject(new Error("z")).then(() => { log("no"); }, () => gate); log("k3");
  await Promise.resolve().then(() => Promise.resolve(), null); log("k4");
  await Promise.resolve().then(undefined, undefined); log("k5");
  const maybe: (() => void) | undefined = count > 100 ? undefined : () => { log("maybe"); };
  await Promise.resolve().then(maybe, () => {}); log("k6");
  const st: PromiseLike<void> = { async then(done) { log("async then"); if (done) done(); } } as PromiseLike<void>;
  await st; log("k7");
}
main().then(() => { log("done " + count); });
const g: PromiseLike<void>[] = [];
const gn: PromiseLike<number>[] = [];
async function past() {
  await g[3]; log("u"); const v = await gn[2]; log(String(v));
  try { g[3].then(() => {}); } catch (e) { log(String(e)); }
}
setTimeout(() => { void past(); }, 20);
