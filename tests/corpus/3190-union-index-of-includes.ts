// indexOf / includes on union-element arrays compare with JS strict
// equality per arm (includes: SameValueZero, so NaN finds NaN).
const layers: (string | null)[] = ["world", null, "player"];
console.log(layers.indexOf("player"), layers.indexOf(null), layers.indexOf("zz"));
console.log(layers.includes(null), layers.includes("world"), layers.includes("q"));
const names = ["player", "ghost", "world"];
for (const n of names) console.log(n, layers.indexOf(n));

const ns: (number | null)[] = [1, NaN, -0, null];
console.log(ns.indexOf(NaN), ns.includes(NaN), ns.indexOf(0), ns.includes(0));
console.log(ns.indexOf(-0), ns.includes(-0), ns.indexOf(null), ns.includes(7));
const plain: (number | null)[] = [0, null];
console.log(plain.indexOf(-0), plain.includes(NaN));

const mixed: (number | string | boolean | undefined)[] = [1, "1", true, undefined];
console.log(mixed.indexOf("1"), mixed.indexOf(1), mixed.indexOf(true), mixed.indexOf(undefined));
console.log(mixed.includes(false), mixed.includes(undefined), mixed.includes("true"));

// Object arms compare by identity, as JS does.
const o = { a: 1 };
const p = { a: 1 };
const objs: ({ a: number } | string)[] = [o, "s"];
console.log(objs.indexOf(o), objs.indexOf(p), objs.includes(p), objs.includes("s"));
const xs = [1, 2];
const arrs: (number[] | null)[] = [null, xs];
console.log(arrs.indexOf(xs), arrs.indexOf([1, 2]), arrs.includes(null));

// The array is read as it is now, after pushes.
layers.push("late");
console.log(layers.indexOf("late"), layers.includes("late"));
const empty: (string | null)[] = [];
console.log(empty.indexOf(null), empty.includes(null));
