// String, Number and Boolean held in an `any` (TypeScript source) are the
// conversion functions themselves: argument count, the symbol rule of
// String(), `name` and `length`, and one identity however they got there —
// directly, through a binding typed as the constructor, a record field, an
// array, a Map key, or back out to a typed function (GH #623).
const S: any = String;
const N: any = Number;
const B: any = Boolean;
const sym = Symbol("desc");
console.log(S(sym), S(Symbol()), S(), S(1, 2), S({ toString() { return "custom"; } }));
console.log(N("  4 "), N(), N(null), N([5]), B(0), B("x"), B());
console.log(S === String, N === Number, B === Boolean, S === N, typeof S, S.name, S.length, N.name, B.name);
const fns: any[] = [String, Number, Boolean];
console.log(fns.map((f) => f("1")).join("|"), fns.map((f) => typeof f("1")).join("|"));
const t = String;
const viaTyped: any = t;
console.log(viaTyped(sym), viaTyped === S);
const user = (s: string): string => s + "!";
const u: any = user;
console.log(u("x"), u === S);
try { N(sym); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const back: (s: string) => string = S;
console.log(back("a"), back === S, back === String);
const opt = { type: String };
const anyOpt: any = opt;
console.log(anyOpt.type === S, anyOpt.type(sym));
const byCtor = new Map<any, number>([[String, 1], [Number, 2]]);
console.log(byCtor.get(S), byCtor.get(N), byCtor.get(B));
function call(fn: any, v: any): any {
  return fn(v);
}
console.log(call(String, 5), call(Number, "7") + 1, call(Boolean, 0));
