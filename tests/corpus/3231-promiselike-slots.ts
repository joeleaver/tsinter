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

// An ordinary field named `then` makes no thenable of a literal.
interface Step { then: string; a: number }
interface Schema { if?: { min: number }; then?: { min: number } }
const step = async (): Promise<Step> => { return { then: "x", a: 1 }; };
const schema = async (): Promise<Schema> => { return { if: { min: 2 }, then: { min: 1 } }; };
const counts = async (): Promise<Record<string, number>> => { return { then: 1, b: 2 }; };
// An undefined the checker narrowed away.
const some = (n: number): PromiseLike<number> | undefined => n > 0 ? num(n) : undefined;
const orZero = async (u?: PromiseLike<number>): Promise<number> => { if (u === undefined) return 0; return u; };
// A class whose subclass has a `then`: instances without one settle as
// themselves.
class Plain { n = 1; }
class Query extends Plain { then(done: (v: Plain) => void): void { done(new Plain()); } }
const pick = (query: boolean): Plain => query ? new Query() : new Plain();
async function ordinary() {
  const s = await step(); const sc = await schema(); const c = await counts();
  log(s.then + sc.then?.min + c["then"]);
  const r = await Promise.resolve().then((): Record<string, number> => ({ then: 4 })); log(String(r["then"]));
  const u = some(3); if (u) log("v" + (await u)); if (some(0) === undefined) log("none");
  log("z" + (await orZero()) + (await orZero(some(2))));
  const b = pick(false); const same = async (): Promise<Plain> => b; const w = Promise.withResolvers<Plain>(); w.resolve(b);
  log(String((await b).n + (await same()).n + (await Promise.resolve(b)).n + (await w.promise).n + (await new Promise<Plain>((r) => { r(b); })).n));
  log("query " + (pick(true) instanceof Query));
}
setTimeout(() => { void ordinary(); }, 40);

// A `then` that may hold a function and does not.
const hooks = async (m: Record<string, () => void>): Promise<number> => Object.keys(await m).length;
const loose = async (o: { n: number; then?: any }): Promise<number> => (await o).n;
const either = async (o: { then: number | (() => void) }): Promise<string> => { const r = await o; return typeof r.then; };
async function unheld() {
  log("h" + (await hooks({ b: () => {} }))); log("l" + (await loose({ n: 1 })) + (await loose({ n: 2, then: "later" })));
  log(await either({ then: 3 }));
  const steps: { n: number; then?: () => void }[] = [{ n: 1 }]; const next: () => void = () => steps[0];
  await Promise.resolve().then(next); await Promise.resolve(1).finally(() => steps[0]); log("steps");
}
setTimeout(() => { void unheld(); }, 60);

// A copy without its `then` settles nothing here; objects of the same type
// without one settle as themselves.
interface Row { n: number }
const query = { n: 1, then(done: (x: number) => void): void { log("query then"); done(5); } };
const show = (r: Row): void => { log("row " + r.n); };
const load = async (n: number): Promise<Row> => { const r: Row = { n }; return r; };
const wait = async (r: Row): Promise<number> => (await r).n;
async function copies() {
  show(query); log("load " + (await load(2)).n);
  const renew = async (r: Row): Promise<void> => { log("new " + (await wait({ n: r.n }))); }; await renew(query);
  const { then, ...rest } = query; log("rest " + (await wait(rest)) + typeof then);
  const labeled = { n: 3, then: "later" }; const count = { n: 4, then: 7 };
  log("data " + (await wait(labeled)) + (await wait(count)));
  const held: { n: number; then?: () => void } = { n: 5 }; log("unheld " + (await wait(held)));
  const none: Record<string, () => void>[] = []; const rows: Row[] = [];
  const gap = await none[2]; log("gap " + (gap === undefined)); const row = await rows[2]; log("gap " + (row === undefined));
}
setTimeout(() => { void copies(); }, 80);
