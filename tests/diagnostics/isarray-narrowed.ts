// A readonly array that Array.isArray narrowed (tsc answers any[]) reads as
// the array it was declared (corpus 3223..3225). What stays refused: a
// write the declared elements cannot hold, and iterating or destructuring a
// union of several array types.
function store(p: readonly number[]): void {
  if (!Array.isArray(p)) return;
  p.push("x");
  p.fill("y");
  p.splice(0, 1, "z");
}
store([1]);

function iterate(p: readonly number[] | readonly string[]): string {
  if (!Array.isArray(p)) return "no";
  let s = "";
  for (const x of p) s += x;
  return s;
}
console.log(iterate([1]));

function destructure(p: readonly number[] | readonly string[]): string {
  if (!Array.isArray(p)) return "no";
  const [first] = p;
  return `${first}`;
}
console.log(destructure([1]));
