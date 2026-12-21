// Vec3 crossings: held [number, number, number] tuples passed to a function taking an array, as a game calls its API.
type Vec3 = [number, number, number];
const held: Vec3[] = [];
for (let i = 0; i < 1000; i++) held.push([i, i + 1, i + 2]);
let fx = 0;
let fy = 0;
let fz = 0;
function applyForce(v: readonly number[]): void {
  if (v.length !== 3) throw new Error("a vector has three numbers");
  fx += v[0]!;
  fy += v[1]!;
  fz += v[2]!;
}
function run(n: number): void {
  for (let k = 0; k < n; k++) for (let i = 0; i < held.length; i++) applyForce(held[i]!);
}
run(40_000);
console.log(fx, fy, fz);
