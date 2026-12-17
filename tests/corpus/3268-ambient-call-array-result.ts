// GH #713: a compiled function stored on the global object and called
// through its `declare function` hands back its array or record result
// as the same object, not a copy: writes through it are seen on both
// sides, and two calls answering one array answer the same array.

type Rec = { x: number; tags: string[] };

declare function mkNums(i: number): number[];
declare function mkVec3(i: number): [number, number, number];
declare function mkStrs(): string[];
declare function mkBools(): readonly boolean[];
declare function mkRec(x: number): Rec;
declare function mkGrid(): number[][];
declare function cached(): number[];
declare function maybe(i: number): number[] | undefined;
declare function maybeNull(i: number): Rec | null;
declare function fill(a: number[], v: number): number[];
declare function pick(b: boolean): number[];
declare const pw: { vec(i: number): [number, number, number]; list(): number[] };

const G = globalThis as any;
G.mkNums = (i: number): number[] => [i, 2, 3];
(globalThis as unknown as Record<string, unknown>).mkVec3 = (i: number): [number, number, number] => [i, i + 1, i + 2];
G.mkStrs = (): string[] => ["a", "b"];
G.mkBools = (): readonly boolean[] => [true, false];
G.mkRec = (x: number): Rec => ({ x, tags: ["t"] });
G.mkGrid = (): number[][] => [[1, 2], [3]];
const shared: number[] = [10, 20];
G.cached = (): number[] => shared;
G.maybe = (i: number): number[] | undefined => (i > 0 ? [i] : undefined);
G.maybeNull = (i: number): Rec | null => (i > 0 ? { x: i, tags: [] } : null);
G.fill = (a: number[], v: number): number[] => {
  a.push(v);
  return a;
};
G.pw = { vec: (i: number): [number, number, number] => [i, 0, -i], list: (): number[] => shared };

// A literal result into a typed local, and used directly.
const n: number[] = mkNums(1);
n.push(4);
console.log(n.join(","), n.length, mkNums(7)[0]);

// A tuple behind a tuple declaration.
const v = mkVec3(5);
console.log(v[0], v[1], v[2], v.length);

// Other element types.
const s = mkStrs();
s.push("c");
console.log(s.join("|"), mkBools().length, mkBools()[1]);
const r = mkRec(3);
r.tags.push("u");
console.log(r.x, r.tags.join(","), JSON.stringify(mkRec(4)));
const g = mkGrid();
g[1]!.push(4);
console.log(JSON.stringify(g), g[0]!.length);

// The same array twice, and writes seen on both sides.
const c1 = cached();
const c2 = cached();
console.log(c1 === c2, c1 === shared);
c1.push(30);
shared[0] = 11;
console.log(shared.join(","), c2.join(","));

// A missing result.
const m0 = maybe(0);
const m1 = maybe(2);
console.log(m0 === undefined, m1 === undefined ? -1 : m1[0]);
const q0 = maybeNull(0);
const q1 = maybeNull(9);
console.log(q0 === null, q1 === null ? -1 : q1.x);

// An array argument comes back as itself.
const arr: number[] = [1];
const back = fill(arr, 2);
console.log(back === arr, arr.join(","), back.length);

// Methods of an ambient object.
const pv = pw.vec(2);
console.log(pv.join(","), pw.list() === shared, pw.list().length);

// One function answering a shared array or a fresh literal, the shared one
// also written through 'any'.
const keep: number[] = [5];
G.keep = keep;
G.keep.push(6);
G.pick = (b: boolean): number[] => (b ? keep : [1]);
const p1 = pick(true);
p1.push(7);
console.log(p1 === keep, keep.join(","), pick(false).join(","));

// Only the call's own callee answers by reference. Inside it, a dynamic
// call of another compiled function gets the copy (a string pushed into it
// is a plain write), an ambient call gets its own result by reference, and
// a recursive call through the declaration does too.
declare function outer(i: number): number[];
declare function inner(i: number): number[];
declare function depth(n: number): number[];
G.h = (i: number): number[] => [i];
G.inner = (i: number): number[] => [i, i];
G.outer = (i: number): number[] => {
  const viaAny: any = G.h(9);
  viaAny.push("s");
  const got = inner(i);
  got.push(1);
  const again: any = G.inner(3);
  again.push("t");
  return [viaAny.length, got.length, again.length];
};
const o = outer(4);
o.push(0);
console.log(o.join(","));
G.depth = (n: number): number[] => {
  if (n === 0) return [0];
  const d = depth(n - 1);
  d.push(n);
  return [d.length, d[d.length - 1]!, n];
};
const dd = depth(3);
dd.push(9);
console.log(dd.join(","));

// One function reached directly and as a builtin's callback: the builtin
// gets the copy, which it may write anything into.
declare function step(acc: any, x: number): number[];
declare const list: { reduce(f: (acc: any, x: number) => number[], init: number): number[] };
G.step = (acc: any, x: number): number[] => {
  if (Array.isArray(acc)) acc.push("s");
  return [x];
};
const st = step(0, 5);
st.push(6);
G.list = JSON.parse("[1,2,3]");
const viaList: any = G.list.reduce(G.step, 0);
console.log(st.join(","), JSON.stringify(viaList));

// A throw out of an ambient call leaves no request behind.
declare function boom(): number[];
G.boom = (): number[] => {
  throw new Error("boom");
};
try {
  boom();
} catch (e) {
  console.log((e as Error).message);
}
const later: any = G.h(1);
later.push("w");
console.log(JSON.stringify(later));
