// GH #647: String, Number and Boolean held in an `any` have the own and
// inherited properties Node gives them, with Node's attributes: what
// `instanceof`, `in`, Object.hasOwn and a read answer, and which writes
// throw in strict code.

const ctors: any[] = [];
const S: any = String;
const N: any = Number;
const B: any = Boolean;
ctors.push(S, N, B);

function attempt(label: string, f: () => void): void {
  try {
    f();
    console.log(label, "ok");
  } catch (e: any) {
    console.log(label, e.name + ": " + e.message);
  }
}

// instanceof: each is a function, and a function is an object.
const F: any = Function;
const O: any = Object;
for (const c of ctors) {
  console.log(c.name, c instanceof Function, c instanceof F, c instanceof O, c instanceof Error);
}
const arrow: any = () => 1;
console.log(F instanceof F, O instanceof F, F instanceof O, arrow instanceof F, arrow instanceof O);
for (const v of [5, "x", null, undefined, true] as any[]) console.log(v instanceof F, v instanceof O);
const objects: any[] = [];
objects.push({}, [1], new Error("e"));
for (const v of objects) console.log(v instanceof F, v instanceof O);

// `in`, Object.hasOwn and hasOwnProperty over own, inherited and absent keys.
const keys: string[] = [
  "length", "name", "prototype", "raw", "fromCharCode", "fromCodePoint",
  "isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt",
  "MAX_VALUE", "MIN_VALUE", "NaN", "NEGATIVE_INFINITY", "POSITIVE_INFINITY",
  "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "EPSILON",
  "call", "apply", "bind", "toString", "constructor", "hasOwnProperty", "valueOf",
  "arguments", "caller", "displayName", "then", "",
];
for (const k of keys) {
  console.log(k, ctors.map((c: any) => [k in c, Object.hasOwn(c, k), c.hasOwnProperty(k), c.propertyIsEnumerable(k)].map(Number).join("")).join(" "));
}
console.log("raw" in S, "raw" in N, "isInteger" in N, "isInteger" in S, "call" in B, "nope" in B);

// The constants read; the rest of the own keys are functions (read by name elsewhere).
console.log(N.MAX_SAFE_INTEGER, N.MIN_SAFE_INTEGER, N.MAX_VALUE, N.MIN_VALUE, N.EPSILON);
console.log(N.POSITIVE_INFINITY, N.NEGATIVE_INFINITY, N.NaN);
console.log(S.MAX_SAFE_INTEGER, B.EPSILON, S.displayName);

// Read-only properties: a write throws, and the value stays.
attempt("S.name", () => { S.name = "x"; });
attempt("S.length", () => { S.length = 9; });
attempt("S.prototype", () => { S.prototype = {}; });
attempt("B.name", () => { B["name"] = "x"; });
attempt("N.NaN", () => { N.NaN = 1; });
attempt("N.MAX_VALUE", () => { N["MAX_VALUE"] = 1; });
attempt("assign name", () => { Object.assign(S, { before: 1, name: "x", after: 2 }); });
attempt("F.name", () => { F.name = "x"; });
console.log(S.name, S.length, B.name, N.NaN, S.before, S.after, "after" in S);

// Ordinary properties and replaced statics.
attempt("S.extra", () => { S.extra = 1; S.extra = S.extra + 1; });
attempt("N.isInteger", () => { N.isInteger = (x: any) => "mine " + x; });
attempt("assign", () => { Object.assign(B, { one: 1, two: 2 }); });
console.log(S.extra, "extra" in S, Object.hasOwn(S, "extra"), S.propertyIsEnumerable("extra"));
console.log(N.isInteger(5), N.propertyIsEnumerable("isInteger"), Object.keys(N));
console.log(Object.keys(S), Object.keys(B), Object.entries(B));
console.log(S, N, B);
console.log(JSON.stringify(S), S("still"), N("7") + 1, B(""));

// A deleted static is gone for every operation, and what the program puts
// there afterwards is an ordinary property.
function dropAndAdd(c: any, k: string): void {
  const asked = () => [k in c, Object.hasOwn(c, k), c.hasOwnProperty(k), c.propertyIsEnumerable(k), Object.getOwnPropertyNames(c).includes(k), Object.keys(c).includes(k)].map(Number).join("");
  console.log(k, asked());
  console.log(delete c[k], asked(), Object.getOwnPropertyDescriptor(c, k));
  c[k] = 5;
  console.log(c[k], asked(), JSON.stringify(Object.getOwnPropertyDescriptor(c, k)), { ...c }, Object.assign({}, c));
  console.log(delete c[k], asked());
}
dropAndAdd(N, "isNaN");
dropAndAdd(S, "raw");
dropAndAdd(N, "isInteger");
attempt("delete MAX_VALUE", () => { delete N.MAX_VALUE; });
attempt("delete prototype", () => { delete S.prototype; });
