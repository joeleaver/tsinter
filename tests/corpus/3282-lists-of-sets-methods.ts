// GH #1176: the methods of a list of Sets or Maps, and which Set it is that
// comes back.
const a: Set<number>[] = [new Set([1, 2]), new Set([3])];
const m: Map<string, number>[] = [new Map([["a", 1]]), new Map()];
const last = a[1]!;
console.log(a.includes(last), a.indexOf(last), a.includes(new Set([3])), m.indexOf(new Map()), m.includes(m[1]!));
console.log(a.find((s) => s.has(3)) === last, a.findIndex((s) => s.has(9)), a.at(-1) === last, a.at(7), a[9]?.size);
console.log(a.filter((s) => s.size > 1)[0] === a[0], a.some((s) => s.has(3)), a.every((s) => s.has(3)), a.reduce((n, s) => n + s.size, 0));

const copies = a.map((s) => new Set([...s, 0]));
console.log(copies, a.map((s) => s)[1] === last, [1, 2].map((n) => new Map([[n, "v"]])));
const more = [...a, ...copies];
more[0]!.add(50);
console.log(more.length, a[0]!.has(50), a.concat(copies).length, a.slice(1)[0] === last);
console.log(more.sort((p, q) => q.size - p.size).map((s) => s.size).join());

console.log(a.push(new Set([9]), new Set()), a.pop()!.size, a.shift()!.has(50), a.unshift(new Set([0])), a);
a[1] = a[0]!;
a[0]!.delete(0);
console.log(a[1]!.size, a[0] === a[1]);
for (const s of a) for (const x of s) console.log("x", x);
for (const [i, q] of m.entries()) for (const [k, v] of q) console.log(i, k, v);
const [first, ...rest] = m;
console.log(first!.get("a"), rest.length);
const none: Set<string>[] = [];
console.log(none.pop(), none.shift(), none[0], none.map((s) => s.size), none);
const weak: WeakSet<Set<number>>[] = [new WeakSet(), new WeakSet()];
weak[0]!.add(last);
console.log(weak[0]!.has(last), weak[1]!.has(last));

function count(...sets: ReadonlySet<number>[]): number { return sets.reduce((n, s) => n + s.size, 0); }
console.log(count(), count(new Set([1]), new Set([1, 2])), count(...a));
const by: Record<string, Set<string>[]> = { p: [new Set(["q"])] };
(by["r"] ??= []).push(new Set(["s", "t"]));
console.log(by, Object.keys(by).join());

const some: (Set<number> | undefined)[] = [new Set([1]), undefined];
some.push(new Set([2, 3]), undefined);
console.log(some, some[0]?.has(1), some[1]?.has(1), some.filter((s): s is Set<number> => s !== undefined).map((s) => s.size));
