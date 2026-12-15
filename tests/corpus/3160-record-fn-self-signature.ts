// A record whose function field's signature names the record itself (or a
// record that names it back) is a cycle in its wasm layout: the closure's
// function type spells the record's ref, so the record, its closure pair
// and the other members resolve as one rec group.

// The field returns its own record.
interface Node1 { readonly n: number; next(step: number): Node1 }
const node1 = (n: number): Node1 => ({ n, next: (step) => node1(n + step) });
console.log(node1(1).next(2).next(3).n);

// The field takes its own record.
interface Acc { total: number; merge(other: Acc): void }
const acc = (total: number): Acc => {
  const self: Acc = { total, merge: (other) => { self.total += other.total; } };
  return self;
};
const a = acc(5);
a.merge(acc(7));
a.merge(a);
console.log(a.total);

// Mutual recursion through function signatures only.
interface Ping { readonly label: string; pong(): Pong }
interface Pong { readonly count: number; ping(tag: string): Ping }
const ping = (label: string, count: number): Ping => ({ label, pong: () => pong(count + 1) });
const pong = (count: number): Pong => ({ count, ping: (tag) => ping(tag + count, count) });
console.log(ping("a", 0).pong().ping("b").pong().ping("c").label);

// A field holding an array of such functions.
interface Chain { readonly id: number; steps: ((c: Chain) => Chain)[] }
const steps: ((c: Chain) => Chain)[] = [(c) => ({ id: c.id + 1, steps: c.steps }), (c) => ({ id: c.id * 10, steps: c.steps })];
const base: Chain = { id: 1, steps };
let cur = base;
for (const s of base.steps) cur = s(cur);
console.log(cur.id, cur.steps === steps, base.steps[1](base).id);
