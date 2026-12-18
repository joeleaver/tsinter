// GH #712: the plain array methods on a tuple (includes, indexOf, at,
// join, concat) may read a copy of its positions only when
// no program code runs between the copy and the reads. That holds for
// readonly and mutable tuples alike once a mutable alias has written the
// tuple: the copy is taken at the call, after every earlier write, and its
// arguments are literals, bindings or record fields. slice reads after its
// arguments run.
const m: [number, number, number] = [1, 2, 3];
const r: readonly [number, number, number] = m;
m[1] = 7;
console.log(r.includes(7), r.indexOf(7), r.at(-2), r.join("-"), r.concat([8]));

const words: [string, string] = ["a", "b"];
const view: readonly [string, string] = words;
words[0] = "z";
console.log(view.join(), view.includes("z"), view.indexOf("a"), view.at(0));

// Arguments read off records: a record field read runs no program code.
const SOURCES = ["timer", "assignment", "on_demand"] as const;
type Source = (typeof SOURCES)[number];
const opts: { source: string; at: number } = { source: "assignment", at: 1 };
console.log(SOURCES.includes(opts.source as Source), SOURCES.indexOf(opts.source as Source), SOURCES.at(opts.at));
const mut: [number, number] = [3, 4];
console.log(mut.includes(opts.at), mut.indexOf(opts.at));

// slice evaluates its arguments first, then reads the positions.
let n = 0;
function next(): number { m[0] = 100 + n; n++; return 0; }
console.log(r.slice(next()), r.slice(next(), 2), m);

// A type parameter constrained to a readonly array, bound to a tuple.
function has<T extends readonly number[]>(presets: T, x: number): string {
  return `${presets.includes(x)} ${presets.indexOf(x)} ${presets.join("/")}`;
}
const preset: [number, number] = [5, 6];
preset[1] = 9;
console.log(has(preset, 9), has(preset, 6));
