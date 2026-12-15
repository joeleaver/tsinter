// An ambient global function's result used directly as a receiver
// (`f().map(…)`, `f()[0]`, `f().x`) is the same value a local binding of it
// would hold: the program's own array or record, by reference (SEMANTICS.md
// S115, ambient-global note). Playweft's mesh.ts `pw_meshPieces(…).map(…)`.

interface Piece {
  positions: Float32Array;
  centre: [number, number, number];
  size: [number, number, number];
}
interface Stats {
  count: number;
  names: string[];
}
declare function nativePieces(size: number): Piece[];
declare function nativeStats(): Stats;

const G = globalThis as unknown as Record<string, unknown>;
const made: Piece[] = [];
function pieces(size: number): Piece[] {
  made.length = 0;
  for (let i = 0; i < 3; i++) {
    made.push({ positions: new Float32Array(3 * (i + 1)), centre: [i, i + 1, i + 2], size: [size, size, size] });
  }
  return made;
}
const stats: Stats = { count: 2, names: ["a", "b"] };
G.nativePieces = pieces;
G.nativeStats = (): Stats => stats;

interface Out {
  readonly centre: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly n: number;
}

// mesh.ts's shape: the callback's parameter is a typed record, so its
// tuple fields freeze as themselves.
function cut(size: number): readonly Out[] {
  return Object.freeze(
    nativePieces(size).map((p) =>
      Object.freeze({ centre: Object.freeze(p.centre), size: Object.freeze(p.size), n: p.positions.length }),
    ),
  );
}
const out = cut(2);
console.log(out.length, out[1].centre, out[2].size, out.map((o) => o.n));
console.log(Object.isFrozen(out), Object.isFrozen(out[0]), Object.isFrozen(out[0].centre), Object.isFrozen(made[0].centre));
console.log(out[0].centre === made[0].centre);

// map, filter, index, length, chained calls
console.log(nativePieces(1).length, nativePieces(1)[2].centre, nativePieces(1).filter((p) => p.centre[0] > 0).length);
console.log(nativePieces(4).map((p) => p.size[0] + p.centre[2]).filter((v) => v > 5));
console.log(nativePieces(1).some((p) => p.positions.length === 9), nativePieces(1).findIndex((p) => p.centre[1] === 2));

// the result is the holder's value: identity, and writes through it
console.log(nativePieces(1) === made, nativeStats() === stats);
nativePieces(1)[0].size[0] = 42;
nativeStats().names.push("c");
nativeStats().count = 3;
console.log(made[0].size, stats.count, stats.names.join("+"), nativeStats().names.length);

// a mutation method on the result
nativePieces(5).pop();
console.log(made.length);

// an unwritten write target (the host never defined it) still throws
// Node's ReferenceError before any argument runs
declare function missingHost(tag: string): Piece[];
try {
  missingHost((console.log("arg ran"), "x")).map((p) => p.centre);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}

// a method signature further along the chain (a record holds no method to
// call) keeps the whole chain a live read: the never-defined root throws
// first, as in Node
declare function deepHost(): { o: { map<U>(f: (x: number) => U): U }; arr: number[] };
try {
  deepHost().o.map((x) => x + 1);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
try {
  console.log(deepHost().arr.length);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
