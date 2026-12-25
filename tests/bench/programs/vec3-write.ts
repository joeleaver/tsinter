// Vec3 writes, the worst case: a tight loop writing one [number, number, number] in place, never opened as an array.
type Vec3 = [number, number, number];
const total = (v: readonly number[]): number => v[0]! + v[1]! + v[2]!;
function write(n: number): number {
  const v: Vec3 = [0, 0, 0];
  for (let k = 0; k < n; k++) {
    v[0] = v[0] + k;
    v[1] = v[1] - v[0] * 0.5;
    v[2] = v[1] + v[0];
  }
  return v[2];
}
const other: Vec3 = [1, 2, 3];
console.log(write(500_000_000), total(other));
