// Array.isArray, and a user predicate over it, on a union with several
// array and tuple arms: `.length` and element reads pick the arm at run time.
type T3 = readonly [number, number, number];
type T4 = readonly [number, number, number, number];
type FieldWrite = number | boolean | string | T3 | T4 | null;

const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);
const setVec3 = (i: number, v: T3): string => `vec3 ${i} ${v[0]} ${v[1]} ${v[2]}`;

function write(i: number, v: FieldWrite): string {
  if (!isList(v) || v.length !== 3 || typeof v[0] !== "number" || typeof v[1] !== "number" || typeof v[2] !== "number") {
    return `other ${i}`;
  }
  return setVec3(i, v);
}
const writes: FieldWrite[] = [[1, 2, 3], [1, 2, 3, 4], "abc", null, 3, true];
console.log(writes.map((v, i) => write(i, v)).join("; "));

function viaIsArray(v: FieldWrite): string {
  return Array.isArray(v) ? `list ${v.length} ${v[0]} ${v[2]}` : `scalar ${typeof v}`;
}
for (const v of writes) console.log(viaIsArray(v));

// An array arm beside a tuple arm, and arms of different elements.
function mixed(v: readonly string[] | readonly [number, boolean] | undefined): string {
  if (!Array.isArray(v)) return "none";
  return `${v.length} ${v[0]} ${typeof v[0]} ${v[1]}`;
}
console.log(mixed(["a", "b", "c"]), "/", mixed([7, true]), "/", mixed([]), "/", mixed(undefined));

function arrays(v: readonly number[] | readonly string[] | null): string {
  if (!Array.isArray(v)) return "none";
  return `${v.length} ${v[0]} ${typeof v[0]} ${v[9]}`;
}
console.log(arrays([1, 2]), "/", arrays(["x"]), "/", arrays([]), "/", arrays(null));

function dynamicIndex(v: readonly number[] | readonly string[], i: number): string {
  if (!isList(v)) return "none";
  return `${v.length} ${v[i]}`;
}
console.log(dynamicIndex([1, 2], 1), "/", dynamicIndex(["x"], 0), "/", dynamicIndex(["x"], 4));

// typeof of a union a call or an element read answers reads it once.
let asked = 0;
const ask = (): string | number | null => [5, "s", null][asked++ % 3] ?? null;
console.log(typeof ask(), typeof ask(), typeof ask(), asked);

// The receiver is evaluated once.
let calls = 0;
const next = (): T3 | T4 => (++calls % 2 === 1 ? [1, 2, 3] : [1, 2, 3, 4]);
console.log(next().length, next().length, next()[1], calls);

// A union of one array arm and other kinds; a typed array is no Array.
function oneArm(v: string | readonly string[]): string {
  return Array.isArray(v) ? `${v.length} ${v[0]} ${v.join("|")}` : `text ${v}`;
}
console.log(oneArm(["a", "b"]), "/", oneArm("q"));
function bytes(v: Float32Array | readonly number[] | string): string {
  return Array.isArray(v) ? `array ${v.length} ${v[0]} ${v.at(-1)}` : "not an array";
}
console.log(bytes([1, 2]), "/", bytes(new Float32Array(2)), "/", bytes("ab"));

// A dynamic value.
function dynamic(v: unknown): string {
  return isList(v) ? `list ${v.length}` : "no";
}
console.log(dynamic([1, 2]), dynamic("ab"), dynamic(new Uint8Array(2)), dynamic(JSON.parse("[1,2,3]")));

// Array.isArray over several arms: the elements are `any` to tsc, so a
// missing one takes its default and a loop or pattern reads either arm.
function walked(v: readonly number[] | readonly string[] | null): string {
  if (!Array.isArray(v)) return "none";
  let s = "";
  for (const x of v) s += typeof x === "string" ? x.toUpperCase() : `n${x}`;
  const [first = "none", ...rest] = v;
  return `${s} ${first} ${rest.length} ${v[3] ?? "d"} ${v[0] || "e"} ${v[0] === "x"} ${v.join("+")}`;
}
console.log(walked([0, 2]), "/", walked(["x"]), "/", walked([]), "/", walked(null));
function tupleArms(v: T3 | T4 | string): string {
  if (!Array.isArray(v)) return "text";
  let total = 0;
  for (const x of v) total += x;
  const [, second] = v;
  return `${total} ${second} ${v[3] ?? "three"} ${v.map((x) => x * 2).join()}`;
}
console.log(tupleArms([1, 2, 3]), "/", tupleArms([1, 2, 3, 4]), "/", tupleArms("s"));

// A missing element: undefined to typeof, and a TypeError on a member read.
type A = { kind: "a"; n: number };
type B = { kind: "b"; n: number; b: string };
const thrown = (f: () => unknown): string => {
  try {
    return String(f());
  } catch (e) {
    return `${e instanceof TypeError} ${(e as Error).message}`;
  }
};
function missing(v: readonly (number | string)[] | null, w: readonly (A | B)[] | string, i: number): string {
  if (!isList(v) || !Array.isArray(w)) return "none";
  const x = v[i];
  const r = w[i];
  return `${typeof x === "undefined"} ${typeof r === "undefined"} ${thrown(() => w[i]!.n)}`;
}
console.log(missing([1, "s"], [{ kind: "a", n: 4 }], 0), "/", missing([1, "s"], [{ kind: "b", n: 4, b: "q" }], 9));
const plain: (number | string)[] = [1, "s"];
const records: (A | B)[] = [{ kind: "a", n: 4 }, { kind: "b", n: 5, b: "q" }];
for (const i of [1, 9]) {
  const x = plain[i];
  console.log(typeof x === "undefined", typeof x, thrown(() => records[i]!.n));
}
