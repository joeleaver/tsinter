// GH #604: `delete o[k]` on a dynamic receiver with a key that is not a
// string, number or boolean (an `any`, a union, an object) converts the key
// at run time with ToPropertyKey, after the receiver's ToObject: a nullish
// receiver throws before an object key's toString runs; an object key's
// toString runs once and its throw is catchable; an array element deleted
// by an `any` index leaves a hole.
export {};

const o: any = { a: 1, b: 2, "1": 3, "[object Object]": 4, "x,y": 5, c: 6, d: 7, undefined: 8, null: 9 };
const k: any = "a";
console.log(delete o[k], o);
const n: any = 1;
console.log(delete o[n], o);
const plain: any = {};
console.log(delete o[plain], o);
const list: any = ["x", "y"];
console.log(delete o[list], o);
let calls = 0;
const t: any = { toString() { calls++; return "c"; } };
console.log(delete o[t], calls, o);
function pick(i: number): string | number { return i > 0 ? "d" : 0; }
console.log(delete o[pick(1)], o);
const u: any = undefined;
const nl: any = null;
console.log(delete o[u], delete o[nl], o);
const missing: any = "zzz";
console.log(delete o[missing], o);

const thrower: any = { toString() { throw new Error("boom"); } };
try {
  delete o[thrower];
  console.log("not reached");
} catch (e) {
  console.log("caught", (e as Error).message);
}

const nul: any = null;
const watched: any = { toString() { console.log("key converted"); return "x"; } };
try {
  delete nul[watched];
} catch (e) {
  console.log(e instanceof TypeError, (e as Error).message);
}

class Named { toString(): string { return "zz"; } }
const byClass: any = { zz: 1, q: 2 };
console.log(delete byClass[new Named() as any], byClass);

const arr: any = [10, 20, 30];
const i: any = 1;
console.log(delete arr[i], arr, arr.length);

const frozen: any = JSON.parse('{"a":1}');
Object.freeze(frozen);
try {
  delete frozen[k];
} catch (e) {
  console.log(e instanceof TypeError, (e as Error).message);
}
console.log(frozen);
