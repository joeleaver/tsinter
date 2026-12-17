// `void | PromiseLike<void>` hooks, a queue that chains them, and thenables
// awaited in try, catch, finally and loops.
export {};
const t = (name: string): PromiseLike<void> => ({ then(done, failed) { console.log("then " + name); return Promise.resolve().then(done, failed); } });
const maybe = (n: number): void | PromiseLike<void> => { if (n > 0) return t("m" + n); };
type Hook = () => void | PromiseLike<void>;
const hooks: Hook[] = [() => { console.log("h1"); }, () => t("h2"), () => { console.log("h3"); return Promise.resolve(); }];
class Q { private last: PromiseLike<void> = Promise.resolve(); push(f: Hook): void { const prev = this.last; this.last = (async () => { await prev; await f(); })(); } get idle(): PromiseLike<void> { return this.last; } }
async function m() {
  await maybe(0); console.log("0"); await maybe(1); console.log("1");
  for (const h of hooks) await h();
  const q = new Q(); for (const h of hooks) q.push(h); await q.idle; console.log("idle");
  try { await t("try"); throw new Error("e"); } catch (e) { await t("catch"); console.log(String(e)); } finally { await t("fin"); }
  const all = [t("x"), Promise.resolve()]; let i = 0; while (i < all.length) await all[i++];
  const u = t("same"); const v = u; await u; await v;
}
void m();
