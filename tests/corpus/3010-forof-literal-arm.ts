// An array literal at the head of a `for…of`, holding the dynamic arrays a
// boxed typed function was passed, is built as the array Node builds, each
// element the caller's own array (SEMANTICS.md S125 amendment (M), part A).
// So a push and an index write through the loop binding reach the
// caller's arrays, an identity test answers as in Node, and the loop's
// `break`, `continue` and `return` leave it as in Node.
const G = globalThis as any;

G.stamp = (tag: number, a: number[], b: number[], extra?: number[]): number => {
  let n = 0;
  for (const sec of [a, b, extra ?? [], [0]]) {
    sec.push(tag + n);
    if (sec.length > 1) sec[0] = sec[0]! * 10;
    console.log(n, sec === a, sec === b, sec.length);
    n++;
  }
  return n;
};

G.scan = (limit: number, a: number[], b: number[]): number => {
  let seen = 0;
  for (const sec of [a, b, []]) {
    if (sec.length === 0) continue;
    for (const v of sec) {
      if (v > limit) return -seen;
      if (v === 0) break;
      seen += v;
    }
  }
  return seen;
};

const left: any = [1, 2];
const right: any = [3];
left.push(4); // the program writes dynamic values
console.log(G.stamp(5, left, right));
console.log(left, right);
const more: any = [];
console.log(G.stamp(1, right, right, more), right, more);
console.log(G.scan(1000, [1, 0, 50], [2]), G.scan(20, left, right), G.scan(1000, [], []));
