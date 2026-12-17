// GH #613: a statement `yield*` over a value only known at run time (`any`,
// an `any[]`, a flatMap whose callback answers `any`) delegates to that
// value's own iterator, as over a typed array.
function all(g: Generator<any>): any[] {
  const out: any[] = [];
  for (const v of g) out.push(v);
  return out;
}

// A flatMap's dynamic result, on array and tuple receivers, into each kind
// of yield channel.
function* gen() { yield* [1, 2].flatMap((x): any => x + 1); }
for (const v of gen()) console.log(v);
const tp: [number, number] = [3, 4];
function* viaTuple() { yield* tp.flatMap((x): any => [x, [x]]); }
console.log(all(viaTuple()));
function* viaUnknown(): Generator<unknown> { yield* tp.flatMap((x): unknown => [x, [x]]); }
for (const v of viaUnknown()) console.log(v);
function* numbers(): Generator<number> { yield* [1, 2].flatMap((x): any => [x, x * 2]); }
let sum = 0;
for (const v of numbers()) sum += v;
console.log(sum);
function* strings(): Generator<string> { yield "a"; yield* JSON.parse('["b","c"]'); yield "d"; }
for (const v of strings()) console.log(v.toUpperCase());

// The array is read live: pushes extend the walk, a splice moves it, and a
// finished delegation stays finished. Sent values are ignored.
const arr: any[] = [1, "b", { c: 1 }, null, undefined];
function* sent(): Generator<any, void, any> {
  const r: any = yield "first";
  console.log("got", r);
  yield* arr;
  console.log("delegation over");
}
const it = sent();
console.log(it.next(), it.next("x"), it.next("y"));
arr.push("live");
arr.splice(2, 2);
console.log(it.next(5), it.next(5), it.next(5));
arr.push("late");
console.log(it.next());
function* over(q: any): Generator<any> { yield* q; }
const q: any[] = [2];
let steps = 0;
for (const n of over(q)) {
  steps++;
  if (q.length < 5) q.push([n, steps]);
}
console.log(q, steps);
const shrinking: any[] = [1, 2, 3, 4];
for (const n of over(shrinking)) { console.log("at", n); shrinking.pop(); }
const typed: number[] = [1, 2];
const asAny: any = typed;
const live = over(asAny);
console.log(live.next());
asAny.push(3);
console.log(live.next(), live.next(), live.next());

// Holes read as undefined.
const holes: any[] = [1];
holes[3] = 4;
const h = over(holes);
console.log(h.next(), h.next(), h.next(), h.next(), h.next());

// An early return: the array iterator has no return(); the finally runs.
function* guarded(v: any): Generator<number, string> {
  try { yield* v; } finally { console.log("finally"); }
  return "end";
}
const r1 = guarded([1, 2]);
console.log(r1.next(), r1.return("early"), r1.next());
for (const v of guarded([1, 2])) { console.log(v); break; }

// A throw: the array iterator has no throw(), which is a TypeError at the
// `yield*`, whatever was thrown.
const t1 = guarded([1, 2]);
t1.next();
try { t1.throw(new RangeError("boom")); } catch (e: any) {
  console.log(e.name, e.message, e instanceof TypeError, e instanceof RangeError);
}
console.log(t1.next());
function* recovers(v: any): Generator<any> {
  try { yield* v; } catch (e: any) { yield "caught " + e.message; }
  yield* v;
}
const t2 = recovers(["p", "q"]);
console.log(t2.next(), t2.throw("str"), t2.next(), t2.next(), t2.next());

// Nested, empty, conditional and string operands; a method's `this`.
function* mixed(): Generator<any> {
  const m: any = [[1, 2], [3], [], "xy"];
  for (const row of m) yield* row;
  yield* m[0];
  yield* (m.length > 1 ? m[1] : m);
  yield* [] as any;
  yield* ([7] as any);
  yield* "aé😀" as any;
  for (let i = 0; i < 2; i++) yield* m[i];
}
console.log(all(mixed()));
class Bag {
  items: any[] = [1, "x"];
  *[Symbol.iterator]() { yield* this.items; yield* this.items.map((x) => [x]); }
}
for (const v of new Bag()) console.log(v);

// A value that is not iterable. Node names the value for a plain name and
// the delegation for a member, a call or an element.
const o: any = { p: 5, q: null };
const five: any = 5;
const undef: any = undefined;
const nul: any = null;
const yes: any = true;
const fn: any = () => 1;
const negZero: any = -0;
const els: any[] = [7];
function num(): any { return 5; }
const bad: [string, () => Generator<any>][] = [
  ["number", function* () { yield* five; }],
  ["undefined", function* () { yield* undef; }],
  ["null", function* () { yield* nul; }],
  ["boolean", function* () { yield* yes; }],
  ["function", function* () { yield* fn; }],
  ["-0", function* () { yield* negZero; }],
  ["cast", function* () { yield* (five as any); }],
  ["literal", function* () { yield* 5 as any; }],
  ["member", function* () { yield* o.p; }],
  ["null member", function* () { yield* o.q; }],
  ["element", function* () { yield* els[0]; }],
  ["call", function* () { yield* num(); }],
  ["JSON.parse", function* () { yield* JSON.parse("5"); }],
];
for (const [name, make] of bad) {
  try {
    console.log(name, all(make()));
  } catch (e: any) {
    console.log(name, e.name, e.message);
  }
}
