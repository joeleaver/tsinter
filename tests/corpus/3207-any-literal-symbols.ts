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
