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
