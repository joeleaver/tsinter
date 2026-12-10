// Array-extending interfaces (PR 2): Object.values and Object.entries list
// the elements, then the enumerable named members in the order they were
// added (a hidden one is left out); a record element comes back by
// reference. Dynamic code sees a hidden member as not enumerable.
class Obj { readonly id: number; constructor(id: number) { this.id = id; } }
interface L extends Array<number> { tag: string; n: number; hid?: number }
const l: L = Object.assign([1, 2], { tag: "x", n: 3 });
Object.defineProperty(l, "hid", { value: 9 });
console.log(Object.values<number | string>(l), Object.entries<number | string>(l));
interface P extends ReadonlyArray<string> { readonly 0: string; readonly 1: string; readonly length: 2; readonly w: string }
const p: P = Object.assign(["a", "b"] as [string, string], { w: "1" });
console.log(Object.values<string>(p), Object.entries<string>(p));
interface Os extends ReadonlyArray<Obj> { readonly best: Obj }
const o1 = new Obj(1);
const os: Os = Object.assign([o1, new Obj(2)], { best: o1 });
const vs = Object.values<Obj>(os);
console.log(vs.length, vs[0] === o1, vs[2] === o1, vs);
const d: any = l;
console.log(d.propertyIsEnumerable("tag"), d.propertyIsEnumerable("hid"), d.propertyIsEnumerable("0"), d.propertyIsEnumerable("length"));
console.log(d.hasOwnProperty("hid"), Object.keys(d), d.hid, l.hid);
