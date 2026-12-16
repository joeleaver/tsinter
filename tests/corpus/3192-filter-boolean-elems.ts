// filter(Boolean) whose elements are booleans: a bool element is its own
// truth value (GH #598, #599), beside the other element kinds ToBoolean
// answers per value.
const bs: boolean[] = [true, false, true];
console.log(bs.filter(Boolean));
console.log(bs.filter(Boolean).length);

const allFalse: boolean[] = [false, false];
console.log(allFalse.filter(Boolean), allFalse.filter(Boolean).length);
const none: boolean[] = [];
console.log(none.filter(Boolean));

// The result is a fresh boolean[]: it can be read and grown.
const kept = bs.filter(Boolean);
kept.push(false);
console.log(kept, kept.every((b) => b), bs.length);

// Built at run time, and filtered twice (the same interned loop).
const flags: boolean[] = [];
for (let i = 0; i < 6; i++) flags.push(i % 3 === 0);
console.log(flags.filter(Boolean), flags.filter(Boolean).length);

// Mixed unions with a boolean arm: false, 0, NaN and "" drop.
const mixed: (boolean | number)[] = [true, 0, false, 1, NaN, -0, 2.5];
console.log(mixed.filter(Boolean));
const tri: (boolean | string | undefined)[] = [false, "", "on", undefined, true];
console.log(tri.filter(Boolean), tri.filter(Boolean).length);

// The other element kinds, for comparison.
const ns: number[] = [0, 1, -0, NaN, 3];
console.log(ns.filter(Boolean));
const ss: string[] = ["", "a", "", "b"];
console.log(ss.filter(Boolean));
const big: bigint[] = [0n, 1n, -2n, 0n];
console.log(big.filter(Boolean));
