// GH #656: `str.matchAll(re)` held in an `any` is Node's one-shot
// RegExpStringIterator, and every match it yields is a real match array:
// its elements plus `index`, `input` and `groups`.
function show(label: string, v: any): void {
  console.log(label, v);
}

// One walk exhausts it.
const m: any = "a1b2".matchAll(/[0-9]/g);
for (const x of m) console.log(x[0]);
console.log("again");
for (const x of m) console.log(x[0]);

// Manual next(), then a walk over what is left, then next() after the end.
const n: any = "x1y2z3".matchAll(/([a-z])([0-9])/g);
const first = n.next();
console.log(first.done, first.value[0], first.value.index, first.value.input);
console.log(typeof n.next, n.next === n.next, "next" in n);
for (const x of n) console.log("rest", x[1], x[2], x.index);
console.log(n.next());
console.log(n.next().done);

// Spread, then the matches' own members.
const all: any = [..."a1b2".matchAll(/([0-9])/g)];
console.log(all.length, all[0].index, all[0].input, all[1].index);
console.log(all[0]);
console.log(all);
console.log(JSON.stringify(all));
console.log(Array.isArray(all[0]), Object.keys(all[0]), all[0].length);
console.log(Object.entries(all[1]));
show("spread of an exhausted one:", [...m]);

// Named groups, one of them not taking part.
const g: any = "k=v; w=".matchAll(/(?<key>\w+)=(?<val>\w+)?/g);
for (const x of g) {
  console.log(x);
  console.log(x.groups.key, x.groups.val, Object.keys(x.groups), x[2]);
}

// Destructuring takes what it needs; the rest stays for later.
const d: any = "1-2-3-4".matchAll(/\d/g);
const [p, q] = d;
console.log(p[0], q[0], p.index, q.index);
const r = d.next();
console.log(r.value[0], r.value.index);
const [...tail] = d;
console.log(tail.length, tail[0][0]);

// `return` out of a for-of leaves the iterator where it stopped.
function firstDigit(it: any): string {
  for (const x of it) return x[0];
  return "none";
}
const f: any = "a7b8c9".matchAll(/\d/g);
console.log(firstDigit(f), firstDigit(f), [...f].map((x: any) => x[0]), firstDigit(f));

// yield* over it.
function* digits(it: any): Generator<any> {
  yield "start";
  yield* it;
  yield "end";
}
const y: any = "q1w2".matchAll(/\d/g);
for (const v of digits(y)) console.log(typeof v === "string" ? v : `${v[0]}@${v.index}`);
for (const v of digits(y)) console.log("second", typeof v === "string" ? v : v[0]);

// No match at all.
const none: any = "abc".matchAll(/\d/g);
console.log([...none], none.next());

// A function handed the iterator directly.
function count(it: any): number {
  let k = 0;
  for (const _ of it) k++;
  return k;
}
console.log(count("aaa".matchAll(/a/g)), count("".matchAll(/a/g)));

// The matches survive a round trip through an any[] and JSON.
const kept: any[] = [];
for (const x of "ab".matchAll(/(.)/g) as any) kept.push(x);
console.log(kept, JSON.stringify(kept));

// A non-global regex still throws Node's TypeError, catchably.
try {
  const bad: any = "a".matchAll(/a/ as RegExp);
  console.log(bad);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
