// GH #1176: console.log of lists of Sets and Maps, at every depth.
const a: Set<number>[] = [new Set([1, 2]), new Set()];
const m: Map<string, number>[] = [new Map([["a", 1]]), new Map()];
console.log(a, m);
console.log({ a }, { x: { a } }, { y: { x: { a } } });
console.log([[m]], [[[m]]]);
console.log(new Map([["k", a]]), new Set([m]));
console.log(Array.from({ length: 8 }, (_, i) => new Set([i, i + 1000000, i + 2000000, i + 3000000])));
console.log(Array.from({ length: 103 }, (_, i) => new Set([i])));
console.log([new Set(Array.from({ length: 120 }, (_, i) => i))]);
console.log([new Map([[{ id: 1 }, ["x"]]])], [new Set([new Set(["in"])])]);
console.log(`${a.length} ${a[0]!.size}`);
