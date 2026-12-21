// `instanceof` over a union of a class and a plain record (Playweft's
// view.ts), and over a record alone: an object literal is no instance, a
// subclass is one of its ancestor's, primitives and null answer false, each
// operand runs once, and both branches narrow. `#x in v` over the same
// unions answers the same way (Playweft's object.ts).
class Live { #i: number; constructor(i: number) { this.#i = i; } get index(): number { return this.#i; } }
class Sub extends Live { z = 1; }
class Un { q = 1; }
interface Placed { readonly camera: Live; readonly rect?: readonly [number, number, number, number] }
const isPlaced = (v: Live | Placed): v is Placed => v !== null && typeof v === "object" && !(v instanceof Live) && "camera" in v;
const a = new Live(2);
const vs: (Live | Placed)[] = [a, new Sub(3), { camera: a }, { camera: a, rect: [0, 0, 1, 1] }];
for (const v of vs) { const p = isPlaced(v); console.log(p, p ? v.camera.index : v.index); }
let n = 0; const mk = (k: number): Live | Placed => { n++; return k === 0 ? a : k === 1 ? new Sub(8) : { camera: a }; };
console.log([0, 1, 2].map((k) => mk(k) instanceof Sub), [0, 1, 2].map((k) => mk(k) instanceof Live), [0, 1, 2].map((k) => "camera" in mk(k)), n);
function g(v: Live | Placed | string | null): string { if (v instanceof Sub) return "sub" + v.z + v.index; if (v instanceof Live) return "live" + v.index; if (v === null) return "null"; if (typeof v === "string") return v; return "placed" + v.camera.index; }
console.log(g(a), g(new Sub(4)), g({ camera: a }), g("s"), g(null));
const r: Placed = { camera: a }; console.log(r instanceof Live, mk(2) instanceof Live, ({ camera: a } as Placed) instanceof Live);
function pr(v: Placed | string): boolean { return v instanceof Live; }
console.log(pr(r), pr("x"), n);

// Subclasses of the one class arm: reads, writes and calls after narrowing.
class Shape { #n: number; tag = "s"; constructor(n: number) { this.#n = n; } size(): number { return this.#n; } static raw(s: Shape): number { return s.#n; } }
class Round extends Shape { r = 2; override size(): number { return super.size() * this.r; } grow(): void { this.r++; } }
class Ball extends Round { bounce = true; }
interface Lit { readonly name: string; note?: string }
type V = Shape | Lit | string | number | null | undefined | number[];
function show(v: V): string {
  if (v instanceof Ball) { v.grow(); v.tag = "ball"; return `ball ${v.r} ${v.bounce} ${v.size()} ${Shape.raw(v)}`; }
  if (v instanceof Round) { v.r += 3; return "round " + v.r + " " + v.size(); }
  if (!(v instanceof Shape)) { if (v === null || v === undefined) return "none"; if (typeof v === "string") return "str " + v.length; if (typeof v === "number") return "num"; return Array.isArray(v) ? "arr" : "lit " + v.name; }
  return "shape " + v.size() + v.tag;
}
const ball = new Ball(4);
const all: V[] = [new Shape(1), new Round(2), ball, ball, { name: "l" }, { name: "m", note: "x" }, "abc", 5, null, undefined];
for (const v of all) console.log(show(v));
console.log(ball.tag, ball.r);
const tagOf = (v: V): string => v instanceof Round ? v.r + "r" : v instanceof Shape ? v.tag : "-";
console.log(all.map(tagOf).join());
let k = 0; const nx = (): V => all[k++ % all.length];
const flags = [nx() instanceof Round, nx() instanceof Round, !(nx() instanceof Ball), nx() instanceof Shape && k > 0];
console.log(flags, k);
while (nx() instanceof Shape) k++; console.log(k);
const got = all.filter((v): boolean => v instanceof Round); console.log(got.length);

// A private-state test of what `instanceof` leaves, a branch at a time, and
// the same test where an untracked write replaced the value (Node's
// TypeError over a primitive).
class Made { #id: number; constructor(id: number) { this.#id = id; } static idOf(s: Made): number { return s.#id; } }
type Write = number | string | boolean | null | undefined | readonly [number, number, number] | Thing | Made | { tag: string };
class Thing {
  #idx: number; constructor(i: number) { this.#idx = i; }
  #live(w: string): void { if (this.#idx > 90) throw new Error("dead " + w); }
  set(v: Write): string {
    let target;
    if (v === null) target = null;
    else if (v instanceof Made) target = Made.idOf(v);
    else if (v !== undefined && typeof v === "object" && #idx in v) { v.#live("set"); target = v.#idx; }
    else throw new TypeError("needs an object");
    return String(target);
  }
  static stale(v: Write): string {
    let w = v;
    const put = (n: Write): void => { w = n; };
    if (typeof w === "object" && w !== null) { put(5); try { return String(#idx in w); } catch (e) { return String(e); } }
    return "-";
  }
  static stale2(v: Write, n: Write): string {
    let w = v;
    const put = (): void => { w = n; };
    if (typeof w === "object" && w !== null) { put(); try { return #idx in w ? "y" : "n"; } catch (e) { return String(e); } }
    return "-";
  }
  static rec(v: { tag: string }): boolean { return #idx in v; }
  static once(f: () => Thing | Made | { tag: string }): boolean { return #idx in f(); }
}
class SubThing extends Thing { s = 1; }
const thing = new Thing(7);
const vals: Write[] = [null, new Made(3), thing, new SubThing(8), new Thing(99), [1, 2, 3], { tag: "t" }, 4, "s", undefined, true];
for (const v of vals) { try { console.log(thing.set(v)); } catch (e) { console.log(String(e)); } }
for (const v of vals) console.log(Thing.stale(thing), Thing.stale2(thing, v));
let asked = 0;
console.log(Thing.rec({ tag: "q" }), Thing.once(() => { asked++; return thing; }), Thing.once(() => { asked++; return { tag: "" }; }), asked);
// Identity of what the test leaves, through Set and Map keys.
interface KeyRec { r: string }
class KeyBase { name = "a"; }
class KeySub extends KeyBase { b = 1; }
type Key = KeyBase | KeyRec | string | null;
{
  const a = new KeyBase(), b = new KeySub(), r: KeyRec = { r: "r" }, r2: KeyRec = { r: "r" };
  const us: Key[] = [a, b, r, r2, "s", null];
  const set = new Set<Key>(us), map = new Map<Key, number>();
  us.forEach((u, i) => { map.set(u, i); });
  const as = new Set<KeyBase>([a, b]), bm = new Map<KeySub, string>([[b, "B"]]), rs = new Set<KeyRec>([r]);
  for (const u of us) {
    let s = `${set.has(u)} ${map.get(u)} `;
    if (u instanceof KeySub) s += `B ${u === b} ${as.has(u)} ${bm.get(u)} ${set.has(u)} ${map.get(u)} ${us.indexOf(u)}`;
    else if (u instanceof KeyBase) s += `A ${u === a} ${as.has(u)} ${us.includes(u)}`;
    else if (u !== null && typeof u !== "string") s += `R ${u === r} ${rs.has(u)} ${map.get(u)}`;
    else s += String(u);
    console.log(s);
  }
  set.delete(b);
  console.log(set.size, set.has(b), set.has(a));
  const bs: KeySub[] = [];
  for (const u of us) if (u instanceof KeySub) bs.push(u);
  console.log(bs[0] === b, bs.length);
}
