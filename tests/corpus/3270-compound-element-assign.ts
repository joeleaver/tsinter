// GH #726: compound assignment and ++/-- on an element of a typed receiver —
// arrays, tuples, records and typed arrays — in statement and value
// position. The receiver and the key evaluate once, in Node's order.
const log: string[] = [];
function note<T>(tag: string, v: T): T { log.push(tag); return v; }

// Every arithmetic and bitwise operator on a number[].
const s: number[] = [1, 2];
s[1] += 1;
s[0] -= 5; s[0] *= 3; s[0] /= 4; s[1] %= 2; s[1] **= 3;
console.log(s.join(","));
const b: number[] = [5, -9, 3, 7.9, -1];
b[0] <<= 2; b[1] >>= 1; b[1] >>>= 28; b[2] &= 6; b[2] |= 9; b[0] ^= 1; b[3] |= 0; b[4] >>>= 0;
console.log(b.join(","));
const big: number[] = [2, 1e300];
big[0] **= 0.5; big[1] *= 1e10; big[0] %= 0.25;
console.log(big.join(","));

// Past the end: the read is undefined, the write grows with holes.
s[3] += 1;
console.log(s.length, String(s[2]), s[3]);
const h: number[] = [];
h[2]++;
const hv = h[4]--;
console.log(h.length, String(h[2]), String(h[4]), hv);

// string[] concatenates; bigint[] stays bigint.
const t: string[] = ["a"];
t[0] += "b"; t[2] += "c"; t[0] += 1;
console.log(t.join(","), t.length);
const bb: bigint[] = [1n, 2n, 7n];
bb[0] += 5n; bb[1] **= 70n; bb[0]++; --bb[2]; bb[2] <<= 3n; bb[0] %= 4n;
const bpost = bb[0]++;
console.log(bb.join(","), bpost);

// Tuples, records, index signatures.
const tup: [number, string] = [1, "a"];
tup[0] += 10; tup[1] += "z"; tup[0]++;
console.log(tup[0], tup[1]);
const r: Record<string, number> = { x: 1 };
r["x"] += 1; r["y"] += 1; r["x"]++;
const keys = ["a", "b", "a"];
for (const k of keys) { r[k] ??= 0; r[k] += 1; }
for (const k of keys) r[k]--;
console.log(JSON.stringify(r), String(r["y"]));
const words: { [k: string]: string } = {};
words["w"] += "!";
console.log(words["w"]);
type Side = "w" | "b";
const castling: Record<Side, number> = { w: 0, b: 0 };
function side(x: Side): Side { return note("side", x); }
castling[side("b")] ^= 4; castling[side("w")] |= 1;
console.log(castling.w, castling.b, log.splice(0).join(" "));

// Typed arrays: ToNumber, then the element type's wrap or rounding.
const f = new Float64Array(3);
f[1] += 2.5; f[1]++; f[2]--; f[0] **= 0;
const u8 = new Uint8Array(2);
u8[0] += 300; u8[1]--;
const i32 = new Int32Array(2);
i32[0] += 2 ** 31 + 5; i32[1] |= -1; i32[1] >>>= 1;
const f32 = new Float32Array(1);
const r32 = (f32[0] += 0.1);
const u32 = new Uint32Array(1);
u32[0]--;
console.log(f[0], f[1], f[2], u8[0], u8[1], i32[0], i32[1], f32[0], r32, u32[0]);

// Side effects in the receiver, the key and the right side run once, in
// Node's order, in both positions.
const arr: number[] = [1, 2, 3];
function ga(): number[] { log.push("a"); return arr; }
ga()[note("k", 0)] += note("v", 7);
const x = (ga()[note("k", 1)] *= note("v", 2));
const y = ga()[note("k", 2)]++;
const z = --ga()[note("k", 2)];
console.log(arr.join(","), x, y, z, log.splice(0).join(" "));
let i = 0;
arr[i++] += 1; arr[i++] += 1;
const w = (arr[i++] -= 1);
console.log(arr.join(","), i, w);
const mat: number[][] = [[1, 2], [3, 4]];
let row = 0;
mat[row++][row] += 10;
console.log(JSON.stringify(mat), row);

// A right side that pushes or truncates the array.
const grow: number[] = [1, 2];
grow[1] += (grow.push(9), 10);
console.log(grow.join(","));
grow[3] += (grow.length = 1, 1);
console.log(grow.length, String(grow[1]), String(grow[3]));
const cut: number[] = [5, 6, 7];
const cv = (cut[2] += (cut.length = 0, 1));
console.log(cut.length, cv, String(cut[2]));

// A class field, a loop update, a helper returning the value.
class Acc {
  sums: number[] = [0, 0, 0, 0, 0, 0];
  add(face: number[], i: number): number {
    for (let k = 0; k < 3; k++) this.sums[3 * i + k] += face[k];
    return this.sums[3 * i + 1]++;
  }
}
const acc = new Acc();
console.log(acc.add([1, 2, 3], 0), acc.add([4, 5, 6], 1), acc.add([1, 1, 1], 1), acc.sums.join(","));
const lp: number[] = [0, 0, 0];
for (let j = 0; j < 3; lp[j++] += j) {}
console.log(lp.join(","));
function twice(xs: number[], k: number): number { return xs[k] *= 2; }
console.log(twice(lp, 1), twice(lp, 1), lp.join(","));
