// filter with a type-predicate callback: written (`x is string`) or
// inferred, inline or a value, with the index and array arguments.
const layers: (string | null)[] = ["world", null, "player", null, "enemy"];
const bits = 0b10101;
const named = layers.filter((n, slot): n is string => n !== null && ((bits >>> slot) & 1) === 1);
console.log(named, named.length, named.map((s) => s.toUpperCase()).join(","));

const withArr = layers.filter((n, i, arr): n is string => n !== null && i < arr.length - 1);
console.log(withArr.join("|"));

const isName = (x: string | null): x is string => x !== null;
const viaValue = layers.filter(isName);
console.log(viaValue);
function isLong(x: string | null): x is string {
  return x !== null && x.length > 5;
}
console.log(layers.filter(isLong));

// An inferred predicate that also reads the index.
const inferred = layers.filter((x, i) => isName(x) && i !== 2);
console.log(inferred);

const nums: (number | undefined)[] = [1, undefined, 3, NaN];
const defined = nums.filter((n): n is number => n !== undefined);
console.log(defined.map((n) => n * 2));

// A callback that shrinks the array: removed indices are not visited.
const shrink: (string | null)[] = ["a", null, "b", "c"];
const seen: number[] = [];
const kept = shrink.filter((x, i, arr): x is string => {
  seen.push(i);
  if (i === 0) arr.pop();
  return x !== null;
});
console.log(kept, seen, shrink.length);

// Retention through a predicate that admits undefined into `number[]`:
// Node keeps it, and so does this tier.
const loose = nums.filter((n): n is number => n !== 3);
console.log(loose, loose.length);

// filter(Boolean) over a holey array: the hole is skipped, as in Node.
// (Last: once a hole exists, the predicate forms above would be fenced.)
const holey: (string | null)[] = [];
holey[3] = "x";
const truthy = holey.filter(Boolean);
console.log(truthy.join("|"), truthy.length);
