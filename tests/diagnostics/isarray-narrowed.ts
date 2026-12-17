// What stays refused on a readonly array that Array.isArray narrowed (tsc
// answers any[], so every element is a dynamic value; corpus 3223..3225).
function loose(p: readonly number[]): boolean {
  return Array.isArray(p) && p[0] == 1;
}
function bits(p: readonly number[]): number {
  return Array.isArray(p) ? p[0] | 0 : 0;
}
function pick(p: readonly number[]): string {
  if (!Array.isArray(p)) return "no";
  switch (p[0]) {
    case 1:
      return "one";
    default:
      return "other";
  }
}
function bump(p: readonly number[]): void {
  if (Array.isArray(p)) p[0]++;
}
console.log(loose([1]), bits([1]), pick([1]));
bump([1]);

// A typed loop variable over a plain array: compared with another type.
function loop(p: readonly number[]): boolean {
  if (Array.isArray(p)) for (const x of p) if (x === "1") return true;
  return false;
}
console.log(loop([1]));

// A union with an arm that has no dynamic form.
function beside(p: readonly number[] | Map<string, number>): number {
  return Array.isArray(p) ? p.length : 0;
}
console.log(beside([1]));
