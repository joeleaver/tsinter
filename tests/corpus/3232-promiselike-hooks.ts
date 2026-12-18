// `void | PromiseLike<void>` hooks, a queue that chains them, and thenables
// awaited in try, catch, finally and loops.
export {};
const t = (name: string, fails = false): PromiseLike<void> => ({ then(done, failed) { console.log("then " + name); return (fails ? Promise.reject<void>(new Error("bad")) : Promise.resolve()).then(done, failed); } });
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

// A catch or finally handler that returns a thenable or a promise: the
// result waits for it, and takes its rejection.
const log = (s: string): void => { console.log(s); };
const ticks = (name: string, n: number): void => { let p = Promise.resolve(); for (let i = 1; i <= n; i++) p = p.then(() => { log(name + i); }); };
const slow = async () => { await null; await null; log("slow"); };
const f: () => void = slow;
const rej: () => void = async () => { await null; throw new Error("R"); };
// Each case runs beside its own counted ticks, after the one before it is done.
const cases: [string, () => void][] = [
  ["catch", () => { Promise.reject<void>(new Error("x")).catch(() => t("c")).then(() => { log("after"); }); Promise.reject<void>(new Error("x")).catch(() => { return t("block"); }).then(() => { log("after2"); }); }],
  ["catch rejects", () => { Promise.reject<void>(new Error("x")).catch(() => t("c", true)).then(() => { log("no"); }, (e) => { log("rej " + String(e)); }); }],
  ["catch a promise", () => { Promise.reject<void>(new Error("x")).catch(() => slow()).then(() => { log("after"); }); Promise.reject<void>(new Error("x")).catch(() => f()).then(() => { log("after2"); }); }],
  ["catch unused", () => { Promise.resolve().catch(() => t("never")).then(() => { log("after"); }); }],
  ["finally", () => { Promise.resolve(7).finally(() => t("f")).then((v) => { log("after " + v); }); Promise.reject(new Error("q")).finally(() => t("g")).catch((e) => { log("rej " + String(e)); }); }],
  ["finally rejects", () => { Promise.resolve(7).finally(() => t("f", true)).then((v) => { log("no " + v); }, (e) => { log("rej " + String(e)); }); Promise.reject(new Error("lost")).finally(() => t("g", true)).catch((e) => { log("rej " + String(e)); }); }],
  ["finally a promise", () => { Promise.resolve(7).finally(slow).then((v) => { log("after " + v); }); Promise.resolve(8).finally(() => slow()).then((v) => { log("after " + v); }); Promise.resolve(9).finally(f).then((v) => { log("after " + v); }); Promise.resolve(1).finally(rej).catch((e) => { log("f " + String(e)); }); }],
  ["finally a value", () => { Promise.resolve(7).finally(() => {}).then((v) => { log("after " + v); }); Promise.resolve(8).finally(() => 5).then((v) => { log("after " + v); }); }],
  ["finally throws", () => { Promise.resolve(7).finally(() => { throw new Error("z"); }).catch((e) => { log("after " + String(e)); }); Promise.reject(new Error("q")).finally(() => {}).catch((e) => { log("q " + String(e)); }); }],
];
const next = (i: number): void => {
  if (i === cases.length) return;
  log("-- " + cases[i]![0]);
  cases[i]![1]();
  ticks("o", 14);
  setTimeout(() => { next(i + 1); }, 5);
};
m().then(() => { setTimeout(() => { next(0); }, 5); });
