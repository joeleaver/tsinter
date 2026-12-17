// GH #647: a list of conversion functions, or one given a wider function
// type, still holds Node's own String, Number and Boolean once it reaches
// an `any`: identity, name, length and calls.

const list = [String, Number];
const all: any[] = [String, Number, Boolean];
const option: any = { type: [String, Number], list, other: all };
console.log(option.type[0] === String, option.type[1] === Number, option.list[1] === option.type[1]);
console.log(option.other.map((c: any) => c.name), option.other.map((c: any) => c.length));
console.log(option.other.map((c: any) => c("0")), option.other.map((c: any) => c()));
console.log(option.other.includes(Boolean), option.other.indexOf(Number));
console.log(option);
console.log(option.type[0](Symbol("d")), option.type[1](" 12 ") + 1);

const toAny: (s: string) => any = Number;
const toUnknown: (s: string) => unknown = String;
const toEither: (s: string) => string | number = Number;
console.log((toAny as any) === Number, (toUnknown as any) === String, (toEither as any) === Number);
console.log((toAny as any).name, (toUnknown as any).name, (toEither as any).name);
console.log(toAny("4") + 1, toUnknown("4"), toEither("4"));
console.log(toAny as any, (toAny as any) instanceof Function, "isInteger" in (toAny as any));

// A program's own function given a wider type is one function too.
const own = (s: string): number => s.length;
const wider: (s: string) => any = own;
console.log((wider as any) === (own as any), (wider as any)("four"));
(wider as any).tag = 1;
console.log((own as any).tag);

// Vue's and commander's shape: the type list picks a coercion.
function coerce(types: any, value: any): any {
  if (types.includes(Boolean) && (value === "" || value === "true")) return true;
  if (types.includes(Number) && !Number.isNaN(Number(value))) return Number(value);
  return types.includes(String) ? String(value) : value;
}
console.log(coerce(option.type, "12"), coerce(option.type, "ab"), coerce(option.other, "true"));

// One taken from an `any` into some other function type and back is still
// the same function: a parameter, a record or class field, an array, a
// union, a return value, a collection key. So is the program's own.
const schema: any = { type: Number, s: String };
function check(cb: (s: string) => any): void {
  const z: any = cb;
  console.log(z === Number, z.name, z.length, "isInteger" in z, cb === Number, z === schema.type);
}
check(Number);
check(schema.type);
const opt: { type: (s: string) => unknown } = { type: schema.type };
const optAny: any = opt;
console.log(optAny.type === Number, optAny);
const ownAny: any = own;
const w1: (s: string) => any = ownAny;
const w2: (s: string) => unknown = ownAny;
const z1: any = w1;
const z2: any = w2;
console.log(z1 === own, z1 === z2, z1 === ownAny, w1 === own, w2 === own, z1.name, z1("abc"), w1("abcd"), w2("ab"));
z1.seen = 3;
console.log(ownAny.seen, z2.seen, Object.keys(z2), z1);
const fns: ((s: string) => any)[] = [ownAny, schema.type, schema.s];
const fnsAny: any = fns;
console.log(fns.includes(w1), fns.indexOf(w1), fnsAny.includes(Number), fnsAny.indexOf(String), fnsAny);
function pick(): (s: string) => any { return schema.type; }
console.log((pick() as any) === Number, pick() === Number, pick() === pick(), pick()("5") + 1);
class Holder { f: (s: string) => any; constructor(f: any) { this.f = f; } }
const holder: any = new Holder(schema.type);
console.log(holder.f === Number, holder.f("7"));
const set = new Set<(s: string) => any>([own, schema.type]);
set.add(ownAny);
set.add(Number);
console.log(set.size, set.has(own), set.has(schema.type));
const map = new Map<any, number>();
map.set(w1, 1);
map.set(own, 2);
map.set(Number, 3);
map.set(pick(), 4);
console.log(map.size, map.get(ownAny), map.get(schema.type));
type StringOrFn = string | ((s: string) => any);
const u1: StringOrFn = map.size > 5 ? "" : w1;
const w3: (s: string) => any = ownAny;
const u2: StringOrFn = map.size > 5 ? "" : w3;
const us: StringOrFn[] = [u1, "q"];
console.log(u1 === u2, us.includes(u2), us.indexOf(u2));
const longer: (s: string, k: number) => any = w1;
const longerAny: any = longer;
console.log(longerAny === own, longer === own, longerAny("xyz"));
const num: (s: string) => number = schema.type;
console.log(num("9") + 1, (num as any) === Number, (num as any)("a"), (num as any)());
z1.me = z2;
console.log(ownAny);

// A program's own wrapper that captures only a function is its own function,
// never the one inside it, held in an any or typed.
const calls: string[] = [];
const size = (s: string): number => s.length;
const asUnion: ((s: string) => string | number)[] = [size];
const asAny: ((s: string) => any)[] = [size];
const asUnknown: ((s: string) => unknown)[] = [size];
const asLonger: ((s: string, k: number) => string | number)[] = [size];
const logged = (g: (s: string) => number): ((s: string) => string | number) => (s) => { calls.push("union"); return g(s) * 100; };
const loggedAny = (g: (s: string) => number): ((s: string) => any) => (s) => { calls.push("any"); return g(s); };
const loggedUnknown = (g: (s: string) => any): ((s: string) => unknown) => (s) => { calls.push("unknown"); return g(s); };
const loggedLonger = (g: (s: string) => number): ((s: string, k: number) => string | number) => (s, k) => { calls.push("longer"); return g(s) + k; };
for (const inner of [size, Number, (s: any) => s.length] as any[]) {
  const held: any = { u: logged(inner), a: loggedAny(inner), k: loggedUnknown(inner), l: loggedLonger(inner) };
  for (const name of Object.keys(held)) console.log(name, held[name] === inner, held[name]("12", 1), calls.splice(0));
}
const wrapped = logged(size);
console.log(wrapped === asUnion[0], asUnion.includes(wrapped), asUnion.indexOf(wrapped), new Set([asUnion[0], wrapped]).size);
console.log(new Map<unknown, number>([[asUnion[0], 1], [wrapped, 2]]).size, [wrapped].includes(asUnion[0]));
console.log(asUnion[0] === size, (asAny[0] as any) === size, (asUnknown[0] as any) === size, (asLonger[0] as any) === size);
