// Array.isArray answers true for a tuple, reads through the narrowed name
// see the same array every other name does, and writes land in it.
type T3 = readonly [number, number, number];

function bare(p: T3): boolean {
  return Array.isArray(p);
}
function nullable(p: T3 | null): boolean {
  return Array.isArray(p);
}
function beside(p: [number, string] | string): string {
  return Array.isArray(p) ? "pair" : "text";
}
console.log(bare([1, 2, 3]), nullable([1, 2, 3]), nullable(null), beside([1, "a"]), beside("s"));

function tuple(p: T3 | null): string {
  if (!Array.isArray(p)) return "none";
  const [x, y] = p;
  let sum = 0;
  for (const v of p) sum += v;
  return `${p.length} ${p[0]} ${x} ${y} ${sum} ${[...p].length} ${p.map((v) => v * 2).join()} ${p.every(Number.isFinite)}`;
}
console.log(tuple([1, 2, 3]), "/", tuple(null));

// Methods that write through the narrowed name, seen through the first one.
function mutate(p: readonly number[]): string {
  if (!Array.isArray(p)) return "no";
  const before = p.length;
  p.push(9);
  p.sort((x, y) => y - x);
  return `${before} ${p.length} ${p[0]} ${p.pop()} ${p.join()}`;
}
const source = [1, 2, 3];
const alias: readonly number[] = source;
console.log(mutate(alias), source, alias === source);

// An element write, then a read through both names.
function poke(p: readonly number[]): string {
  if (!Array.isArray(p)) return "no";
  p[0] = 42;
  return `${p[0]} ${p.length}`;
}
console.log(poke(alias), source[0]);

// The narrowed value keeps its identity.
function same(p: readonly number[], q: readonly number[]): boolean {
  return Array.isArray(p) && p.length > 0 && p === q;
}
console.log(same(alias, source), same([1], [1]));

// A write to the original between two reads.
function between(p: readonly number[], grow: () => void): string {
  if (!Array.isArray(p)) return "no";
  const n = p.length;
  grow();
  return `${n} ${p.length} ${p[p.length - 1]}`;
}
console.log(between(source, () => {
  source.push(77);
}));
