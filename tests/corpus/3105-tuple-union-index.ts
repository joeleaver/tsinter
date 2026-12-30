// Tuple indexing by a union of literal indices (`pair[which]` with
// `which: 0 | 1`): the read is the chosen element, typed as the union of
// the elements; the receiver and the index evaluate once, in order. A
// write stores into the chosen element.
const pair: readonly [string, number] = ["a", 1];
const same: [number, number] = [10, 20];
interface Side { index: number }
const sides: readonly [Side, Side] = [{ index: 4 }, { index: 9 }];
function pick(which: 0 | 1): number { return same[which]; }
console.log(pick(0), pick(1));
function either(which: 0 | 1): string | number { return pair[which]; }
console.log(either(0), either(1));
const indexOf = (which: 0 | 1): number => sides[which].index;
console.log(indexOf(0), indexOf(1));
function put(which: 0 | 1, v: number): void { same[which] = v; }
put(1, 7);
put(0, 3);
console.log(same);
const order: string[] = [];
const recv = (): [number, number, number] => { order.push("recv"); return [1, 2, 3]; };
const at = (w: 0 | 2): 0 | 2 => { order.push("index"); return w; };
console.log(recv()[at(2)], order.join(","));
const triple: [string, string, string] = ["x", "y", "z"];
const pos = (w: 1 | 2): string => triple[w];
console.log(pos(1) + pos(2));

// Any number indexes a tuple whose elements share one type: a loop
// variable, a callback's parameter, read, written and updated. An index
// that is no position reads undefined.
type Vec = readonly [number, number, number];
const minus = (a: Vec, b: Vec): number[] => [0, 1, 2].map((k) => a[k]! - b[k]!);
console.log(minus([5, 7, 9], [1, 2, 3]));
const sum: [number, number, number] = [1, 2, 3];
const step: Vec = [10, 20, 30];
for (let k = 0; k < 3; k++) sum[k] += step[k]!;
for (let k = 2; k >= 0; k--) sum[k]++;
for (let k = 0; k < sum.length; k++) sum[k] = sum[k]! * 2;
console.log(sum);
for (const i of [0, 3, -1, 0.5, NaN]) console.log(i, step[i], step[i] === undefined, step[i] ?? 77);
const names: [string, string] = ["a", "b"];
for (let i = 0; i < 2; i++) names[i] = `${names[i]}${i}`;
console.log(names);
