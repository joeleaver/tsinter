// GH #647: `.prototype` read from String, Number or Boolean held in an
// `any` is the object Node gives: the same one `String.prototype` and
// Object.getPrototypeOf of a primitive name, never the value undefined.
// With it, the attribute operations over the constructors themselves.

const S: any = String;
const N: any = Number;
const B: any = Boolean;

function attempt(label: string, f: () => void): void {
  try {
    f();
    console.log(label, "ok");
  } catch (e: any) {
    console.log(label, e.name + ": " + e.message);
  }
}

console.log(S.prototype === String.prototype, N.prototype === Number.prototype, B.prototype === Boolean.prototype);
console.log(S.prototype === N.prototype, S.prototype === Object.prototype, S.prototype === S["prototype"]);
const text: any = "text";
const five: any = 5;
const yes: any = true;
console.log(Object.getPrototypeOf(text) === S.prototype, Object.getPrototypeOf(five) === N.prototype, Object.getPrototypeOf(yes) === B.prototype);
console.log(Object.getPrototypeOf(text) === N.prototype, Object.getPrototypeOf(S.prototype) === Object.prototype);
console.log(typeof S.prototype, S.prototype ? "truthy" : "falsy", S.prototype == null);
console.log(S.prototype.constructor === S, N.prototype.constructor === Number, B.prototype.constructor.name);
console.log(S.prototype, [N.prototype, B.prototype], { p: S.prototype });
const { prototype, name } = N;
console.log(prototype === Number.prototype, name);
console.log(text instanceof S, five instanceof N, {} instanceof S, S instanceof S);

// Own keys, in Node's order, and deletes.
console.log(Object.getOwnPropertyNames(S));
console.log(Object.getOwnPropertyNames(N));
console.log(Object.getOwnPropertyNames(B));
attempt("delete S.prototype", () => { delete S.prototype; });
attempt("delete N.MAX_VALUE", () => { delete N.MAX_VALUE; });
attempt("delete B.absent", () => { delete B.absent; });
S.extra = 1;
console.log(Object.getOwnPropertyNames(S).length, delete S.extra, "extra" in S);

// defineProperty over them keeps Node's attributes.
attempt("define own", () => { Object.defineProperty(B, "fixed", { value: 1 }); });
attempt("write own", () => { B.fixed = 2; });
console.log(B.fixed, Object.keys(B), Object.getOwnPropertyDescriptor(B, "fixed"));
console.log(Object.getOwnPropertyDescriptor(N, "EPSILON"));
console.log(Object.getOwnPropertyDescriptor(S, "name"));
attempt("define prototype", () => { Object.defineProperty(S, "prototype", { value: 1 }); });
attempt("define name", () => { Object.defineProperty(B, "name", { value: "Renamed" }); });
console.log(B.name);
