// GH #683: a typed value thrown in an async function, a promise handler, a
// timer, an event listener or a generator, or handed to a generator through
// .throw(), is the value every reader of the rejection or the catch sees.
import { EventEmitter } from "node:events";
class P0 { k = 0; }
class P extends P0 { x = 1; m(): number { return this.x; } }
const o = { b: 2, a: [1, { z: "z" }] };
async function at(v: number): Promise<number> { if (v === 0) throw o; if (v === 1) throw [1, 2]; if (v === 2) throw new P(); if (v === 3) throw "str"; return v; }
async function late(): Promise<number> { await Promise.resolve(); throw { late: true }; }
function* g(): Generator<number, void, unknown> { try { yield 1; } catch (e) { const a: any = e; console.log("in gen", e, a === o); } yield 2; throw { from: "gen" }; }

async function main(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    try { console.log(await at(i)); } catch (err) { const e: any = err; console.log(i, typeof err, JSON.stringify(e), e === o, err instanceof P ? err.m() : "-", e.a); }
  }
  try { await late(); } catch (e) { console.log(e); }
  await late().catch((e) => { console.log("catch", e, e.late); });
  await late().catch((e: any) => { console.log("then2", e.late); });
  const s = await Promise.allSettled([at(0), at(1), at(2), at(3), at(4), late()]);
  for (const x of s) if (x.status === "rejected") { const q: any = x.reason; console.log("settled", typeof x.reason, JSON.stringify(x.reason)); if (q.b === 2) { q.b = 3; console.log(o.b); o.b = 2; } } else console.log(x.value);
  try { await Promise.all([at(4), at(0)]); } catch (e) { const a: any = e; console.log("all", a === o, e); }
  try { await Promise.race([at(1)]); } catch (e) { console.log("race", e); }
  const it = g(); it.next(); console.log(it.throw(o)); try { it.next(); } catch (e) { console.log(e); }
  const em = new EventEmitter();
  em.on("x", () => { throw { em: 1 }; });
  try { em.emit("x"); } catch (e) { console.log(e); }
  await new Promise<void>((res) => setTimeout(() => { try { throw { t: 1 }; } catch (e) { console.log(e); } res(); }, 1));
  await Promise.resolve(1).then(() => { throw { th: [1] }; }).catch((e) => console.log(e.th, e));
  try { await (async () => { try { throw o; } finally { o.b++; } })(); } catch (e) { console.log(e, e === o); }
}

// .throw(v): every kind, and a union by the arm it holds
function* h(): Generator<number, void, unknown> { while (true) { try { yield 1; } catch (e) { const a: any = e; console.log(typeof e, e instanceof RangeError, a instanceof RangeError ? "re" : a); } } }
const it = h(); it.next();
const v1: (number | string)[] = [1, "s"];
for (const v of v1) it.throw(v);
const v2: (number | { z: number })[] = [1, { z: 1 }];
for (const v of v2) it.throw(v);
const v3: (boolean | RangeError)[] = [true, new RangeError("x")];
for (const v of v3) it.throw(v);
const hole: number[] = [];
it.throw(hole[3]);
const recs: { q: number }[] = [{ q: 1 }];
it.throw(recs[0]);
it.throw(recs[4]);
const ou: ({ q: number[] } | undefined | null)[] = [{ q: [1] }, undefined, null];
for (const v of ou) if (v !== undefined) it.throw(v);
for (const v of ou) it.throw(v);
it.throw([new Error("in").message]);
it.throw((n: number) => n);
// a dynamic number, string, boolean or Error thrown keeps its own kind
class E2 extends Error { extra = 3; }
const a1: any = "dyn", a2: any = 4, a3: any = false, a4: any = new E2("q");
async function m(): Promise<void> { for (const v of [a1, a2, a3, a4]) { try { await (async () => { throw v; })(); } catch (e) { if (typeof e === "string") console.log("S", e); else if (typeof e === "number") console.log("N", e + 1); else if (typeof e === "boolean") console.log("B", e); else if (e instanceof E2) console.log("E", e.extra); else console.log("other"); } } }
main().then(m);
