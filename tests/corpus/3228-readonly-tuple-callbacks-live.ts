// GH #712: a callback method on a READONLY tuple reads the tuple live, as on
// a mutable one. `readonly` bars writes through that name only: a mutable
// alias of the same tuple can still write it while the walk runs, and Node's
// walk sees the write. Every callback method, through a readonly-typed
// binding, a readonly parameter, an `as const` tuple held mutably elsewhere
// and a type parameter constrained to a readonly array.
const m: [number, number] = [1, 2];
const r: readonly [number, number] = m;
r.forEach((x) => { m[1] = 9; console.log("forEach", x); });

const m2: [number, number] = [1, 2];
const r2: readonly [number, number] = m2;
console.log("map", r2.map((x) => { m2[1] = 9; return x; }));

const m3: [number, number, number] = [1, 2, 3];
const r3: readonly [number, number, number] = m3;
console.log("filter", r3.filter((x, i) => { if (i === 0) m3[2] = 0; return x > 0; }));
console.log("some", r3.some((x) => { m3[1] = -1; return x < 0; }));
console.log("every", r3.every((x) => { m3[2] = 5; return x !== 5; }));
console.log("reduce", r3.reduce((acc, x) => { m3[2] = 100; return acc + x; }, 0));
console.log("reduceRight", r3.reduceRight((acc, x) => { m3[0] = 50; return acc + x; }, 0));
console.log("flatMap", r3.flatMap((x, i) => { if (i === 0) m3[1] = 8; return [x, -x]; }));

const m4: [string, string, string] = ["a", "b", "c"];
const r4: readonly [string, string, string] = m4;
console.log("find", r4.find((s) => { m4[1] = "z"; return s === "z"; }));
console.log("findIndex", r4.findIndex((s) => { m4[2] = "y"; return s === "y"; }));
console.log("findLast", r4.findLast((s) => { m4[0] = "w"; return s === "w"; }));
console.log("findLastIndex", r4.findLastIndex((s) => { m4[0] = "v"; return s === "v"; }));

// A readonly parameter whose argument is a mutable tuple the callback writes.
const held: [number, number] = [10, 20];
function walk(t: readonly [number, number]): number[] {
  const seen: number[] = [];
  t.forEach((x, i) => { if (i === 0) held[1] = 21; seen.push(x); });
  return seen;
}
console.log("param", walk(held), held);

// A type parameter constrained to a readonly array, bound to a tuple.
const preset: [number, number, number] = [1, 2, 3];
function total<T extends readonly number[]>(presets: T): number {
  let s = 0;
  presets.forEach((p, i) => { if (i === 0) preset[2] = 30; s += p; });
  return s;
}
console.log("generic", total(preset));

// Without an alias write, the walk reads what it always read.
const fixed = [4, 5, 6] as const;
console.log("const", fixed.map((x) => x * 2), fixed.some((x) => x === 5), fixed.reduce((a, x) => a + x, 0));
