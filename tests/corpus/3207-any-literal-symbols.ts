// GH #627: a symbol inside a fresh literal that flows into an `any` slot
// (an array or object literal typed `any`, an `as any` literal, an
// assignment to an `any` object's property, an `any` argument) is built
// as Node builds it: the symbol lifts by reference, so identity,
// `typeof`, `description` and String() all hold on the dynamic side.
// Nested literals, mixed-kind elements and `any[]` element writes too.
export {};

const e = Symbol("e");
const x: any = [e, Symbol("f")];
console.log(x.length, typeof x[0], x[0] === e, String(x[1]), x[1].description);

const nested: any = [[e], [1, [Symbol("deep")]]];
console.log(nested.length, nested[0][0] === e, nested[1][0], String(nested[1][1][0]));

const obj: any = { s: e, n: 1, inner: { t: Symbol("t") }, list: [e, "a"] };
console.log(typeof obj.s, obj.s === e, String(obj.inner.t), obj.list[0] === e, Object.keys(obj).join(","));

const mixed: any = [1, e, "a", undefined, null, true];
console.log(mixed.map((v: any) => typeof v).join(" "));

const arr: any[] = [Symbol("a1")];
arr[1] = e;
arr.push(Symbol("p"));
console.log(arr.length, arr[1] === e, arr.map((v: any) => String(v)).join("|"));

const o: any = {};
o.k = [e];
o.r = { s: e, deeper: [{ u: Symbol("u") }] };
console.log(o.k[0] === e, o.r.s === e, String(o.r.deeper[0].u));

const asAny = [Symbol("c")] as any;
console.log(String(asAny[0]), asAny[0].description);

function take(v: any): string {
  return `${v.length}:${String(v[0])}`;
}
console.log(take([Symbol("arg"), 2]));

const tuple: any = [e, 1] as [symbol, number];
console.log(tuple[0] === e, tuple[1]);

// The dynamic side owns the literal: any value may replace a symbol.
x[0] = 5;
obj.s = "now a string";
console.log(x[0], x.length, obj.s);

// ToString of a symbol read back out still throws, as in Node.
try {
  console.log(`${x[1]}`);
} catch (err: any) {
  console.log(err.name, err.message);
}
try {
  console.log("" + obj.inner.t);
} catch (err: any) {
  console.log(err.name, err.message);
}

// A spread literal holding symbols is built in Node's own-key order: each
// spread copies its source's keys in the source's order, an override keeps
// the key where it was first created, integer keys come first.
const rec = { s: e, n: 1 };
const rec2 = { z: 2, q: Symbol("q") };
const sp1: any = { ...rec };
console.log(sp1, Object.keys(sp1).join());
const sp2: any = { ...rec, ...rec2 };
console.log(sp2, Object.keys(sp2).join());
const sp3: any = { ...rec, c: 3 };
console.log(sp3, Object.keys(sp3).join());
const sp4: any = { ...rec, s: Symbol("over") };
console.log(sp4, Object.keys(sp4).join(), sp4.s === e);
const sp5: any = { ...rec2, ...rec, z: 9 };
console.log(sp5, Object.keys(sp5).join());
const sp6: any = { m: 1, v: e, w: "x", u: { ...rec2 } };
console.log(sp6, Object.keys(sp6).join(), Object.keys(sp6.u).join());
const inner = { ...rec, x: 1 };
const sp7: any = { ...inner, y: 2 };
console.log(sp7, Object.keys(sp7).join());
const sp8: any = { o: { ...rec }, p: [{ ...rec2 }] };
console.log(sp8, Object.keys(sp8.o).join(), Object.keys(sp8.p[0]).join());
const sp9: any = { ...rec, 2: "two", 1: e };
console.log(sp9, Object.keys(sp9).join());
