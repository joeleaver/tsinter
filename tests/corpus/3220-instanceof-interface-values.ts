// `instanceof` on interface-typed values and mixed unions (Playweft's
// spawn.ts and object.ts): an interface of plain fields whose one class the
// program asks its values `instanceof` of holds the instances themselves
// (SEMANTICS.md S157), so the answer, the private state behind it and
// identity are the instance's own.
interface Obj { readonly index: number; label(): string }
interface Copy { readonly name: string }
class Live implements Obj { #i: number; constructor(i: number) { this.#i = i; } get index(): number { return this.#i; } label(): string { return "live" + this.#i; } static indexOf(o: Live): number { return o.#i; } }
class Spawned implements Copy { #id: string; #tick: number; declare readonly name: string; constructor(id: string, name: string, t: number) { this.#id = id; this.#tick = t; this.name = name; Object.freeze(this); } static idOf(s: Spawned): string { return s.#id; } static tickOf(s: Spawned): number { return s.#tick; } }
class Deep extends Spawned { twice(): string { return this.name + this.name; } }
function place(parent: Obj | Copy | null | undefined): string {
  if (parent === null || parent === undefined) return "empty";
  if (parent instanceof Spawned) { if (Spawned.tickOf(parent) !== 3) return "old " + parent.name; return Spawned.idOf(parent) + parent.name; }
  const left: Obj | Copy = parent;
  return "label" in left ? left.label() + left.index : "record";
}
const s = new Spawned("a", "car", 3); const c: Copy = s;
console.log(place(new Live(4)), place(s), place(new Spawned("b", "bus", 1)), place(new Deep("d", "deep", 3)), place(null), place(undefined), place(c), c === s);
type W = number | string | readonly [number, number, number] | readonly [number, number, number, number] | Obj | Copy | null;
let n = 0;
function write(v: W): string {
  n++;
  let target: string | null | number;
  if (v === null) target = null;
  else if (v instanceof Spawned) target = Spawned.idOf(v);
  else if (v instanceof Live) target = v.index;
  else if (typeof v === "string") target = v + "!";
  else if (typeof v === "number") target = v * 2;
  else target = "other";
  return String(target);
}
const ws: W[] = [1, "x", [1, 2, 3], [1, 2, 3, 4], new Live(9), s, null, new Deep("z", "q", 0)];
console.log(ws.map(write).join(" "), n);
function next(): W { n++; return ws[n % ws.length]!; }
let hits = 0; for (let i = 0; i < 16; i++) if (next() instanceof Spawned) hits++;
console.log(hits, n);


// A recursive data interface, its class tested at every level.
interface Tree { readonly id: number; readonly kids: readonly Tree[] }
class El implements Tree { readonly id: number; readonly kids: El[] = []; constructor(id: number) { this.id = id; } }
function count(t: Tree): number { let c = t instanceof El ? 1 : 0; for (const k of t.kids) c += count(k); return c; }
const root = new El(1);
root.kids.push(new El(2), new El(3));
root.kids[0]!.kids.push(new El(4));
console.log(count(root), root);
// Two classes of one abstract implementation.
interface Part { readonly name: string }
abstract class Base implements Part { name = "base"; }
class C1 extends Base { c = 1; }
class C2 extends Base { d = 2; }
const kind = (p: Part): string => p instanceof C1 ? "c1:" + p.c : p instanceof C2 ? "c2:" + p.d : p instanceof Base ? "base" : "none";
console.log(kind(new C1()), kind(new C2()));
// Identity through Set and Map keys, before and after narrowing.
{
  const a = new Spawned("1", "a", 1), b = new Deep("2", "b", 2), twin = new Spawned("1", "a", 1);
  const seen = new Set<Copy>([a, b, a]);
  const ids = new Map<Copy, number>([[a, 10], [b, 20]]);
  const look = (c: Copy): string => {
    const has = seen.has(c), id = ids.get(c);
    if (c instanceof Deep) return `deep ${has} ${id} ${c === b} ${seen.has(c)} ${ids.get(c)} ${c.twice()}`;
    if (c instanceof Spawned) return `spawned ${has} ${id} ${c === a} ${seen.has(c)} ${ids.get(c)} ${Spawned.idOf(c)}`;
    return "none";
  };
  console.log(seen.size, look(a), look(b), look(twin));
  for (const c of seen) console.log(c instanceof Deep, c === a, c === b, ids.get(c));
  for (const [k, v] of ids) console.log(k instanceof Deep ? k.twice() : "-", v, k === a);
  const out = new Set<Spawned>();
  for (const c of seen) if (c instanceof Spawned) out.add(c);
  console.log(out.size, out.has(a), out.has(b), out.has(twin));
}
