// Vec3 reads: a tight loop over a held list of [number, number, number]; one of them meets an array parameter.
type Vec3 = [number, number, number];
const total = (v: readonly number[]): number => v[0]! + v[1]! + v[2]!;
const held: Vec3[] = [];
for (let i = 0; i < 1000; i++) held.push([i, i + 1, i + 2]);
function read(n: number): number {
  let acc = 0;
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < held.length; i++) {
      const v = held[i]!;
      acc += v[0] * v[1] + v[2];
    }
  }
  return acc;
}
console.log(read(600_000), total(held[7]!));
