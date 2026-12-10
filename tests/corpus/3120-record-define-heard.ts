// SEMANTICS.md S160: Object.defineProperty onto index-signature records,
// in the shape of Playweft's heard events (stdlib/matched.ts): each event
// is built as a Record, its fields defined first and `name` and `seat`
// last through a generic `asserts` helper, then frozen and handed over as
// the interface type that declares `name` and `seat` beside its index
// signature. The two types share one keyed representation, so the frozen
// value flows into the array without a copy and keeps its key order.
type Val = string | number | boolean;
interface Heard {
  readonly name: string;
  readonly seat: number;
  readonly [field: string]: Val;
}
function defineField<T extends object, K extends string, V>(o: T, key: K, value: V): asserts o is T & { readonly [P in K]: V } {
  Object.defineProperty(o, key, { value: value, enumerable: true });
}
const frames = [
  { name: "hit", seat: 2, fields: { hp: 3, who: "x", crit: true } as Record<string, Val> },
  { name: "miss", seat: 1, fields: {} as Record<string, Val> },
  { name: "heal", seat: 0, fields: { hp: 5 } as Record<string, Val> },
];
const heard: Heard[] = [];
for (const e of frames) {
  const one: Record<string, Val> = {};
  for (const k of Object.keys(e.fields)) {
    Object.defineProperty(one, k, { value: e.fields[k], enumerable: true });
  }
  defineField(one, "name", e.name);
  defineField(one, "seat", e.seat);
  heard.push(Object.freeze(one));
}
Object.freeze(heard);
for (const h of heard) {
  console.log(h);
  console.log(Object.keys(h), JSON.stringify(h), h.name.toUpperCase(), h.seat + 1, h["hp"]);
  const seen: string[] = [];
  for (const k in h) seen.push(k);
  console.log(seen.join(","), Object.values(h).length, Object.entries(h).map(([k, v]) => `${k}=${String(v)}`).join(" "));
  console.log({ ...h }, Object.isFrozen(h), Object.hasOwn(h, "name"), Object.hasOwn(h, "nope"));
}
// A defined key is read-only and non-configurable unless the descriptor
// says otherwise: the frozen events refuse every write and redefinition.
const first = heard[0]!;
try {
  Object.defineProperty(first, "hp", { value: 4 });
} catch (e) {
  console.log((e as Error).message);
}
try {
  Object.defineProperty(first, "extra", { value: 1 });
} catch (e) {
  console.log((e as Error).message);
}
Object.defineProperty(first, "hp", { value: 3 });
console.log(first["hp"], heard.length);
