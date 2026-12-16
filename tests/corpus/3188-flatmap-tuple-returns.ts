// GH #553: a flatMap callback that returns a tuple flattens it, as Node
// does (a tuple is an array at run time), on array and tuple receivers.
const a: number[] = [1, 2, 3];
console.log(a.flatMap((x): [number, number] => [x, x * 10]));
const r = [1, 2] as const;
console.log(r.flatMap((x) => [x, x * 10] as const));
console.log(a.flatMap((x, i): [string, number, boolean] => ["i" + i, x, x > 1]));
console.log(a.flatMap((x): readonly [number, string] => [x, "s" + x]).length);
const none: number[] = [];
console.log(none.flatMap((x): [number, number] => [x, x]));

// The positions flatten one level only: an array or tuple position stays whole.
console.log(a.flatMap((x): [number[], number] => [[x, x], -x]));
console.log(a.flatMap((x): [[number, number], string] => [[x, x + 1], "t"]));

// An array of tuples, returned as they are.
type P = readonly [number, number];
const ps: P[] = [[1, 2], [3, 4]];
console.log(ps.flatMap((p) => p));
const pairs: [string, number][] = [["a", 1], ["b", 2]];
console.log(pairs.flatMap(([k, v]): [number, string] => [v, k]));

// A mutable tuple receiver: positions are read live; a write from the
// callback is seen at the later position.
const t: [number, number, number] = [1, 2, 3];
console.log(t.flatMap((v, i): [number, number] => { if (i === 0) t[2] = 30; return [i, v]; }));
const m: [number, string] = [7, "q"];
console.log(m.flatMap((v): [string, typeof v] => [typeof v, v]));

// Each callback result is read once, position by position, after the call.
let calls = 0;
const out = a.flatMap((x): [number, number] => { calls++; return [calls, x]; });
console.log(out, calls);
