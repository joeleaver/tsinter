// Reads on a readonly array that Array.isArray has narrowed. tsc answers
// `any[]` there (a readonly array is not assignable to any[]), so every
// element is `any`: a value that can be missing, or of any type.
type Vec = readonly number[];

function finite3(point: Vec): string {
  if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return "no";
  return `${point[0]},${point[1]},${point[2]}`;
}
console.log(finite3([1, 2, 3]), finite3([1, 2]), finite3([1, NaN, 3]), finite3([]));

function members(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  const doubled = p.map((x) => x * 2);
  const big = p.filter((x, i) => x + i > 2).length;
  let seen = "";
  p.forEach((x, i, all) => {
    seen += `${x}@${i}/${all.length};`;
  });
  const total = p.reduce((sum, x) => sum + x, 0);
  return [
    doubled.join(), String(big), seen, String(total), p.join("-"), String(p.indexOf(2)), String(p.includes(9)),
    p.map(String).join("+"), String(p.some((x) => x > 2)), String(p.findIndex((x) => x > 1)),
  ].join(" | ");
}
console.log(members([1, 2, 3]));
console.log(members([]));

function folds(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  return `${p.reduce((acc, x) => acc + x)} ${p.reduceRight((acc, x) => {
    return acc - x;
  })} ${p.reduce((text, x) => text + x, "t")}`;
}
console.log(folds([1, 2, 3]));
try {
  folds([]);
} catch (e) {
  console.log((e as Error).message);
}

function results(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  const last = p.at(-1);
  const found = p.find((x) => x > 1);
  return `${last} ${typeof last} ${found} ${p.slice(1).at(0)} ${p.filter((x) => x > 1).map((x) => x * 2).join()} ${p.toSorted((x, y) => y - x).join()}`;
}
console.log(results([1, 2, 3]), "/", results([1]), "/", results([]));

function sources(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  let s = "";
  for (const x of p) s += x;
  for (const i in p) s += `[${i}${p[i]}]`;
  const [first, second = 7, ...rest] = p;
  const { length } = p;
  return `${s} ${first} ${second} ${rest.length} ${length} ${Math.max(...p)} ${[0, ...p].length}`;
}
console.log(sources([4, 5, 6]), "/", sources([8]));

// Through an optional parameter, a field, a captured name and a module binding.
function optional(p?: Vec): string {
  if (!Array.isArray(p)) return "none";
  return `${p?.length}${p?.[0]}`;
}
console.log(optional([1]), optional());

class Shape {
  points: Vec | null = [5, 6];
  count(): string {
    if (!Array.isArray(this.points)) return "none";
    return `${this.points.length} ${this.points[1]} ${this.points.slice(1).length}`;
  }
}
const shape = new Shape();
console.log(shape.count());
shape.points = null;
console.log(shape.count());

function later(p: Vec): () => number {
  if (!Array.isArray(p)) return () => -1;
  return () => p.length + p[0];
}
console.log(later([4, 5])());

interface Pt {
  readonly x: number;
  readonly y: number;
}
function records(p: readonly Pt[]): string {
  if (!Array.isArray(p)) return "no";
  let sum = 0;
  for (const q of p) sum += q.x;
  return `${sum} ${p[0].y} ${p.filter((q) => q.x > 1).length} ${p.some((q) => q.y === 4)}`;
}
console.log(records([{ x: 1, y: 2 }, { x: 3, y: 4 }]));

// Past the end, and a slot that holds undefined.
function pastEnd(p: Vec): string {
  return Array.isArray(p) ? `${p[5]} ${p[0] + p[5]}` : "no";
}
console.log(pastEnd([1]));
function slots(p: readonly (number | undefined)[]): string {
  if (!Array.isArray(p)) return "no";
  let s = `${p.length}:`;
  for (const x of p) s += `${x},`;
  const [a, b] = p;
  return `${s} ${a} ${b} ${p[1]} ${p.map((x) => (x === undefined ? "u" : "n")).join("")}`;
}
console.log(slots([1, undefined, 3]));

// A missing element takes the default, whatever reads it.
interface R {
  readonly a: number;
}
function defaults(p: Vec, i: number): string {
  if (!Array.isArray(p)) return "no";
  const x = p[i];
  const last = p.at(-1) ?? "none";
  return [p[i] ?? 7, p[i] || 8, p[i] && 9, x ?? 7, p[0] || "none", last, (p.find((v) => v > 5) ?? "nothing"), p.length || 5].map(String).join();
}
console.log(defaults([0, 2], 1), defaults([0, 2], 3), defaults([], 0));
function textDefaults(p: readonly string[]): string {
  return Array.isArray(p) ? `${p[3] ?? "d"} ${p[0] || "empty"} ${p[0] ?? "d"} ${(p[1] ?? "dd").length}` : "no";
}
console.log(textDefaults(["", "bcd"]), textDefaults([]));
function recordDefaults(p: readonly R[] | string): string {
  return Array.isArray(p) ? `${(p[2] ?? { a: 9 }).a} ${p[0]?.a} ${p.map((r) => r.a).join()}` : "text";
}
console.log(recordDefaults([{ a: 1 }]), recordDefaults([]), recordDefaults("text"));

// An element tested against another type, then used as that type.
function kinds(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  const direct = typeof p[0] === "string" ? p[0].toUpperCase() : "n" + p[0];
  const size = typeof p[0] === "string" ? p[0].length : -1;
  const x = p[0];
  const local = typeof x === "string" ? x.toUpperCase() : typeof x;
  const each = p.map((v) => (typeof v === "string" ? v.toUpperCase() : typeof v === "number" ? v.toFixed(1) : "?")).join();
  const [y] = p;
  return `${direct} ${size} ${local} ${each} ${typeof y === "string" ? y.length : typeof y} ${typeof p[9]}`;
}
console.log(kinds([1, 2]), "/", kinds([]));
function mixedKinds(p: readonly (number | string)[]): string {
  return Array.isArray(p) ? p.map((v, i) => (typeof p[i] === "string" ? p[i].toUpperCase() : "n" + p[i])).join() : "no";
}
console.log(mixedKinds([1, "s", 0]));

// Compared with a value of another type.
function compared(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  return [
    p[0] === "1", p[0] !== "1", p[0] === 1, p[0] === undefined, p[0] < 2, !p[0], p.includes("1"), p.indexOf("1"),
    p.some((x) => x === "1"), p.every((x) => x !== null), p[0] === p[1],
  ].join();
}
console.log(compared([1, 1]), compared([]));

// Operators, calls and slots that take the element.
const typeName = (v: unknown): string => typeof v;
const plain = (v: number): string => v.toFixed(2);
function consumed(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  const get = (): number => p[0];
  const typed: number = p[1];
  const list = [p[0], p[5]];
  const boxed = { k: p[0], none: p[5] };
  let sum = 0;
  sum += p[1];
  return `${p[0] + 1} ${p[0] * 2} ${-p[0]} ${"" + p[0]} ${typeName(p[0])} ${typeName(p[5])} ${plain(p[0])} ${get()} ${typed} ${sum} ${JSON.stringify(list)} ${JSON.stringify(boxed)} ${Number(p[5])}`;
}
console.log(consumed([1, 2]));

// A callback may answer another type than the elements'.
function widened(p: Vec): string {
  if (!Array.isArray(p)) return "no";
  const top = p.reduce((acc, x) => (x > 2 ? "big" : acc));
  const same = p.map((x) => x);
  const next = p.map((x) => x + 1);
  return `${top} ${same[0]} ${same[9] ?? "none"} ${next.join()} ${p.flatMap((x) => [x, "|"]).join("")} ${JSON.stringify(p.map((x) => ({ x })))}`;
}
console.log(widened([1, 2, 3]), "/", widened([1]));

// A method of a missing element throws, and can be caught.
function missing(p: Vec, i: number): string {
  if (!Array.isArray(p)) return "no";
  try {
    return p[i].toString() + p[i].toFixed(1);
  } catch (e) {
    return (e as Error).message;
  }
}
console.log(missing([1], 0), "/", missing([1], 4));

// So does toString of undefined or null, thrown in one function and caught
// in another (GH #285).
const textOf = (p: readonly (string | null | undefined)[], i: number): string => (Array.isArray(p) ? p[i].toString() : "no");
for (const i of [0, 1, 2, 3]) {
  try {
    console.log(textOf(["s", null, undefined], i));
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}
