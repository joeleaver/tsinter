// assert's strict deep equality over typed arrays (PR #407's review
// blocker): Node compares two typed arrays of one kind BYTE for byte over
// their whole byte length (element count × BYTES_PER_ELEMENT), so a
// difference past the first `length` bytes of a wider kind counts, 0 and
// -0 differ, and NaNs match only with the same bit pattern. Arrays of two
// different kinds are never deep-equal. node:assert/strict's deepEqual /
// notDeepEqual ARE the strict forms. (node:assert's loose deepEqual has no
// lowering — it refuses by name.)
import assert from "node:assert";
import strict from "node:assert/strict";

type Cmp<T> = (x: T, y: T) => void;
function verdict<T>(cmp: Cmp<T>, x: T, y: T): boolean {
  try {
    cmp(x, y);
    return true;
  } catch {
    return false;
  }
}

function f64(label: string, x: Float64Array, y: Float64Array): void {
  console.log(
    `f64 ${label}:`,
    verdict((a: Float64Array, b: Float64Array) => assert.deepStrictEqual(a, b), x, y),
    verdict((a: Float64Array, b: Float64Array) => assert.notDeepStrictEqual(a, b), x, y),
    verdict((a: Float64Array, b: Float64Array) => strict.deepEqual(a, b), x, y),
    verdict((a: Float64Array, b: Float64Array) => strict.notDeepEqual(a, b), x, y),
  );
}

function f32(label: string, x: Float32Array, y: Float32Array): void {
  console.log(
    `f32 ${label}:`,
    verdict((a: Float32Array, b: Float32Array) => assert.deepStrictEqual(a, b), x, y),
    verdict((a: Float32Array, b: Float32Array) => assert.notDeepStrictEqual(a, b), x, y),
    verdict((a: Float32Array, b: Float32Array) => strict.deepEqual(a, b), x, y),
    verdict((a: Float32Array, b: Float32Array) => strict.notDeepEqual(a, b), x, y),
  );
}

function i32(label: string, x: Int32Array, y: Int32Array): void {
  console.log(
    `i32 ${label}:`,
    verdict((a: Int32Array, b: Int32Array) => assert.deepStrictEqual(a, b), x, y),
    verdict((a: Int32Array, b: Int32Array) => assert.notDeepStrictEqual(a, b), x, y),
    verdict((a: Int32Array, b: Int32Array) => strict.deepEqual(a, b), x, y),
    verdict((a: Int32Array, b: Int32Array) => strict.notDeepEqual(a, b), x, y),
  );
}

function u8(label: string, x: Uint8Array, y: Uint8Array): void {
  console.log(
    `u8 ${label}:`,
    verdict((a: Uint8Array, b: Uint8Array) => assert.deepStrictEqual(a, b), x, y),
    verdict((a: Uint8Array, b: Uint8Array) => assert.notDeepStrictEqual(a, b), x, y),
    verdict((a: Uint8Array, b: Uint8Array) => strict.deepEqual(a, b), x, y),
    verdict((a: Uint8Array, b: Uint8Array) => strict.notDeepEqual(a, b), x, y),
  );
}

// The blocker's own cases: a difference in the last element, and -0.
f64("last element", new Float64Array([1, 2, 3, 4]), new Float64Array([1, 2, 3, 5]));
f64("-0 vs 0", new Float64Array([NaN, 0]), new Float64Array([NaN, -0]));
f64("equal", new Float64Array([1.5, -0, Infinity]), new Float64Array([1.5, -0, Infinity]));
f64("NaN vs NaN", new Float64Array([NaN]), new Float64Array([NaN]));
// A NaN with a payload (low word 1) is a different bit pattern.
const payloadF64 = new Float64Array(new Uint32Array([1, 0x7ff80000]).buffer);
f64("NaN payload", new Float64Array([NaN]), payloadF64);
f64("same payload", payloadF64, new Float64Array(new Uint32Array([1, 0x7ff80000]).buffer));
f64("longer", new Float64Array([1, 2]), new Float64Array([1, 2, 0]));
f64("empty", new Float64Array(0), new Float64Array([]));
f64("view", new Float64Array([9, 1, 2]).subarray(1), new Float64Array([1, 2]));
f64("view differs", new Float64Array([9, 1, 2]).subarray(1), new Float64Array([1, 3]));
f64("high byte only", new Float64Array([1]), new Float64Array([-1]));

f32("last element", new Float32Array([1, 2, 3]), new Float32Array([1, 2, 4]));
f32("-0 vs 0", new Float32Array([0]), new Float32Array([-0]));
f32("equal", new Float32Array([0.1, 3]), new Float32Array([0.1, 3]));
f32("NaN vs NaN", new Float32Array([NaN, 1]), new Float32Array([NaN, 1]));
const payloadF32 = new Float32Array(new Uint32Array([0x7fc00001]).buffer);
f32("NaN payload", new Float32Array([NaN]), payloadF32);
f32("longer", new Float32Array([1]), new Float32Array([1, 1]));

i32("256 vs 512", new Int32Array([256]), new Int32Array([512]));
i32("high byte", new Int32Array([1, 1 << 24]), new Int32Array([1, 2 << 24]));
i32("equal", new Int32Array([-1, 0, 2147483647]), new Int32Array([-1, 0, 2147483647]));
i32("longer", new Int32Array([7]), new Int32Array([7, 0]));
i32("view", new Int32Array([5, 6, 7]).subarray(2), new Int32Array([7]));

u8("differs", new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]));
u8("equal", new Uint8Array([255, 0]), new Uint8Array([255, 0]));
u8("longer", new Uint8Array([1]), new Uint8Array([1, 0]));

// Different kinds: never deep-equal, whatever the contents; both operands
// still evaluate, left to right.
function mixed(label: string, run: () => void): void {
  try {
    run();
    console.log(`mixed ${label}: passed`);
  } catch (e) {
    console.log(`mixed ${label}: threw`, (e as Error).name);
  }
}
function tick<T>(name: string, v: T): T {
  console.log(`  eval ${name}`);
  return v;
}
mixed("f64/f32 deep", () => assert.deepStrictEqual(tick("a", new Float64Array([1])), tick("b", new Float32Array([1]))));
mixed("f64/f32 notDeep", () => assert.notDeepStrictEqual(new Float64Array([1]), new Float32Array([1])));
mixed("i32/u8 deep", () => assert.deepStrictEqual(new Int32Array(0), new Uint8Array(0)));
mixed("i32/f64 strict.deepEqual", () => strict.deepEqual(new Int32Array([1]), new Float64Array([1])));
mixed("u8/i32 strict.notDeepEqual", () => strict.notDeepEqual(new Uint8Array([1]), new Int32Array([1])));
