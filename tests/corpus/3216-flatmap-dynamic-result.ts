// GH #613: a flatMap callback that returns `any` or `unknown` decides per
// value whether the result flattens, as Node does: an array's elements are
// appended (one level, holes skipped), anything else is appended whole. On
// array and tuple receivers.
const a: number[] = [1, 2];
const t: [number, number] = [1, 2];
console.log(a.flatMap((x): any => [x, x]));
console.log(a.flatMap((x): unknown => [x, x]));
console.log(t.flatMap((x): any => [x, x]));
console.log(t.flatMap((x): unknown => (x > 1 ? [x, x] : x)));

// An array literal of unknown elements, and one array inside another.
console.log([1, 2].flatMap((n) => [n as unknown]));
console.log([1, 2].flatMap((n) => [[n] as unknown]));
console.log(t.flatMap((n) => [n as unknown]));
console.log(t.flatMap((n) => [[n] as unknown]));
console.log(a.flatMap((x): any[] => [x, [x]]), t.flatMap((x): unknown[] => [x, [x]]));
console.log(a.flatMap((x): number | any[] => (x > 1 ? [x, x] : x)));
console.log(a.flatMap((x): object => [x, { x }]));

// Each kind of value.
const like: any = { length: 2 };
const vals: any[] = [
  1, [2, [3, [4]]], [], [[]], null, undefined, [null, undefined], "ab", "", true,
  new Uint8Array([1, 2]), like,
];
const at: number[] = vals.map((_, i): number => i);
console.log(at.length);
const idx: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
console.log(idx.flatMap((i) => vals[i]));
const tidx: [number, number, number, number] = [1, 2, 7, 10];
console.log(tidx.flatMap((i): unknown => vals[i]));

// A returned array's holes are skipped.
const sparse: any[] = [];
sparse[0] = 1;
sparse[3] = undefined;
console.log(a.flatMap((): any => sparse), t.flatMap((): any => sparse));
const allHoles: any = new Array(3);
console.log(a.flatMap((): any => allHoles));

// A typed array of numbers returned as any is read when it is returned.
const nums: number[] = [5];
const grown = a.flatMap((x): any => { nums.push(x); return nums; });
nums[0] = 99;
console.log(grown, nums);

// A tuple, and tuples whose length is a run-time fact.
const pair: [number, string] = [5, "x"];
console.log(a.flatMap((): any => pair), a.flatMap((x): [any, any] => [x, [x]]));
console.log(a.flatMap((x): [number, number?] => (x > 1 ? [x, x] : [x])));
console.log(a.flatMap((x): [number, ...string[]] => [x, "a", "b"]), t.flatMap((x): [number, number?] => [x]));

// Elements are shared, not copied.
const shared: any[] = [{ k: 1 }];
const got: any[] = a.flatMap((): any => shared);
got[0].k = 5;
got.push("own");
console.log(shared, got);

// Index and array parameters; a receiver the callback grows or shrinks.
const live: number[] = [1, 2, 3];
console.log(live.flatMap((x, i, arr): any => { if (i === 0) arr.push(9); return i === 1 ? arr : [x, i, arr.length]; }));
let calls = 0;
const shrunk: number[] = [1, 2, 3, 4];
console.log(shrunk.flatMap((x): any => { calls++; shrunk.pop(); return [x, [x]]; }), calls);
const tw: [number, number, number] = [1, 2, 3];
console.log(tw.flatMap((v, i): any => { if (i === 0) tw[2] = 30; return i === 1 ? v : [v, i]; }));
console.log(tw.flatMap((v, i, arr): any => [v + i, arr.length]));

// A throwing callback ends the walk.
try {
  a.flatMap((x): any => { console.log("saw", x); if (x === 2) throw new RangeError("no " + x); return [x]; });
} catch (e: any) {
  console.log(e.name, e.message);
}
try {
  t.flatMap((x): any => { if (x === 2) throw new RangeError("tuple " + x); return [x]; });
} catch (e: any) {
  console.log(e.name, e.message);
}

// Callbacks passed by name, and through a generic function.
function named(x: number): any { return x > 1 ? [x, x] : x; }
const arrow = (x: number): unknown => [x, "q"];
console.log(a.flatMap(named), a.flatMap(arrow), t.flatMap(named), t.flatMap(arrow));
function via<T>(xs: T[], f: (x: T) => any): any[] { return xs.flatMap(f); }
console.log(via(a, (x) => [x, x]), via(["p"], (x) => x));
console.log(a.flatMap(() => JSON.parse("[1,[2]]")));

// Receivers of dynamic elements.
const anys: any[] = [1, [2], [[3]], "s"];
const unks: unknown[] = [1, [2], [[3]], "s"];
console.log(anys.flatMap((x) => x), anys.flatMap((x): any => [x]));
console.log(unks.flatMap((x) => x), unks.flatMap((x): unknown => [x]));
const dynT: [any, unknown] = [[1, [2]], 3];
console.log(dynT.flatMap((x): any => x), dynT.flatMap((x) => [x]));

// The result as a value: typed slots, chained calls, iteration.
const r1: any[] = a.flatMap((x): any => [x, [x]]);
const r2: unknown[] = t.flatMap((x): unknown => [x, [x]]);
const r3: any = a.flatMap((x): any => [x, x]);
console.log(r1, r1.length, r2, r2[1], r3);
console.log(a.flatMap((x): any => [x, [x, [x]]]).flatMap((y): any => y).map((y) => y).filter((y) => y !== 1));
console.log(a.flatMap((x): any => [x, x]).join("-"), a.flatMap((x): any => [[x]]).flat());
let sum = 0;
for (const v of a.flatMap((x): any => [x, x])) sum += v;
console.log(sum, [...a.flatMap((x): any => [x, x])], JSON.stringify(a.flatMap((x): any => [x, { x }])));
const none: number[] = [];
console.log(none.flatMap((x): any => [x]), Array.isArray(a.flatMap((x): any => x)));
async function later(): Promise<void> {
  const ps = a.flatMap(async (x) => [x, x]);
  console.log(ps.length, await ps[0]);
}
later();
