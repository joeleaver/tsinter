// TypeScript's evolving array (stmts/evolving-array.ts): `const xs = []`
// followed by pushes takes the type tsc evolves it to, so it passes to typed
// parameters and is shared by reference; a read in mid-evolution, or a push
// widening past the last read, keeps the checked-dynamic array.
interface P { x: number; y: number }
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const names = (ps: P[]): string => ps.map((p) => p.x + ":" + p.y).join(" ");
function build(n: number): number[] {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i * i);
  return out;
}
function shared(): void {
  const xs = [];
  xs.push(1, 2);
  const keep = xs;
  keep.push(3);
  console.log(sum(xs), xs === keep, xs.length);
}
function points(): void {
  const ps = [];
  ps.push({ x: 1, y: 2 });
  ps.unshift({ x: 0, y: 0 });
  console.log(names(ps), ps[1]!.y);
}
function mixed(): void {
  const vs = [];
  vs.push(1);
  vs.push("two");
  console.log(vs.join("|"), vs.length);
}
function strs(): void {
  const parts = [];
  for (const w of ["a", "b"]) parts.push(w.toUpperCase());
  parts[2] = "C";
  console.log(parts.join(""), parts.indexOf("B"));
}
console.log(build(4));
shared();
points();
mixed();
strs();
function early(): void {
  const ys = [];
  ys.push(1);
  console.log(ys[0]);
  ys.push("s");
  console.log(ys.join());
}
early();
function late(): void {
  const ys = [];
  ys.push(1);
  console.log(ys.join());
  ys.push("s");
  console.log(ys.length, ys[1]);
}
late();
