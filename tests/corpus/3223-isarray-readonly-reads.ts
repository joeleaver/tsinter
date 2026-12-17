// Reads on a readonly array that Array.isArray has narrowed. tsc answers
// `any[]` there (a readonly array is not assignable to any[]); the value is
// still the declared array.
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
  for (const [i, x] of p.entries()) s += `[${i}${x}]`;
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
