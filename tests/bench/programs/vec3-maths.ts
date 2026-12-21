// Vec3 maths: small functions over [number, number, number], each making new tuples; one passes an array parameter.
type Vec3 = [number, number, number];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const total = (v: readonly number[]): number => v[0]! + v[1]! + v[2]!;
function maths(n: number): number {
  let p: Vec3 = [0.1, 0.2, 0.3];
  const q: Vec3 = [0.5, -0.25, 0.125];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    p = add(add(scale(p, 0.5), cross(p, q)), q);
    acc += dot(p, q);
  }
  return acc + total(p);
}
console.log(maths(30_000_000));
