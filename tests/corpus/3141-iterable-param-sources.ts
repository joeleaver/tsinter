// Iterable<T> parameters fed arrays, Sets, Maps, strings, typed arrays,
// generators and iterable classes; spread, Array.from, new Set and
// forwarding of the parameter (calls/iterable-params.ts).
function total(xs: Iterable<number>): number {
  let t = 0;
  for (const x of xs) t += x;
  return t;
}
const spread = (xs: Iterable<number>): number[] => [...xs];
const listed = (xs: Iterable<string>): string[] => Array.from(xs);
const uniq = (xs: Iterable<string>): number => new Set(xs).size;
const forward = (xs: Iterable<number>): number => total(xs) * 2;
const pairs = (es: Iterable<[string, number]>): string => {
  const out: string[] = [];
  for (const [k, v] of es) out.push(k + "=" + v);
  return out.join("&");
};
function* count(n: number): Generator<number> { for (let i = 0; i < n; i++) yield i; }
class Range implements Iterable<number> {
  lo: number;
  hi: number;
  constructor(lo: number, hi: number) { this.lo = lo; this.hi = hi; }
  *[Symbol.iterator](): Generator<number> { for (let i = this.lo; i < this.hi; i++) yield i; }
}
console.log(total([1, 2, 3]), total(new Set([4, 5])), total(count(4)), total(new Range(2, 5)), total(new Float64Array([0.5, 0.25])));
console.log(spread([7, 8]), spread(new Set([9])), spread(count(3)));
console.log(listed("héllo"), listed(["a", "b"]), uniq("banana"), uniq(["x", "x", "y"]));
console.log(forward([1, 2]), forward(new Range(0, 3)));
console.log(pairs(new Map([["a", 1], ["b", 2]])), pairs([["c", 3]]));
const ws = ["p", "q"].map((s) => s.toUpperCase());
console.log(listed(ws), listed(ws) === ws);
function nested(): void {
  const local = (xs: Iterable<number>): string => {
    const seen: number[] = [];
    for (const x of xs) seen.push(x * 3);
    return seen.join("/");
  };
  console.log(local([1, 2]), local(count(2)));
}
nested();
