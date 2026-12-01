// @transform-types
// GH #171: narrowing a union of class instances, by instanceof and by a
// literal discriminant field.

// Unrelated classes, and two with the same fields in the same order.
class Alpha { readonly kind = "alpha"; constructor(public x: number) {} twice(): number { return this.x * 2; } }
class Beta { readonly kind = "beta"; constructor(public y: string) {} }
class Left { constructor(public a: number) {} }
class Right { constructor(public b: number) {} }

function byInstance(v: Alpha | Beta): string {
  if (v instanceof Alpha) return `alpha ${v.x} ${v.twice()}`;
  return `beta ${v.y}`;
}
function byField(v: Alpha | Beta): string {
  return v.kind === "alpha" ? `alpha ${v.x}` : `beta ${v.y}`;
}
function bySwitch(v: Alpha | Beta): string {
  switch (v.kind) {
    case "alpha": return `sw ${v.twice()}`;
    case "beta": return `sw ${v.y.toUpperCase()}`;
  }
}
function same(v: Left | Right): string {
  return v instanceof Left ? `left ${v.a}` : `right ${v.b}`;
}
function negated(v: Left | Right): string {
  if (!(v instanceof Left)) return `right ${v.b}`;
  return `left ${v.a}`;
}
for (const v of [new Alpha(3), new Beta("b")]) console.log(byInstance(v), byField(v), bySwitch(v), v.kind);
for (const v of [new Left(1), new Right(2)]) console.log(same(v), negated(v));

// The overload shape a game library offers.
class Field { readonly tag = "field"; constructor(readonly at: number) {} }
class Vec3Field { readonly tag = "vec3"; constructor(readonly at: number) {} }
function get(f: Field): number;
function get(f: Vec3Field): number[];
function get(f: Field | Vec3Field): number | number[] {
  if (f.tag === "field") return f.at;
  return [f.at, f.at + 1, f.at + 2];
}
console.log(get(new Field(4)), get(new Vec3Field(5)).join("/"));

// Inheritance: a class and its descendants as arms, in every order, and a
// class that is no arm of the union.
class Base { n = 1; self(): Base | Leaf | Other { return this; } name(): string { return "base"; } }
class Mid extends Base { m = 2; override name(): string { return "mid"; } }
class Leaf extends Mid { l = 3; override name(): string { return "leaf"; } }
class Leaf2 extends Mid { l = 4; }
class Other { o = 5; }
const atBase: Base = new Leaf();
const atMid: Mid = new Leaf();
function ladder(v: Base | Mid | Leaf | Other): string {
  if (v instanceof Leaf) return `leaf ${v.l} ${v.m} ${v.n} ${v.name()}`;
  if (v instanceof Mid) return `mid ${v.m} ${v.name()}`;
  if (v instanceof Base) return `base ${v.n} ${v.name()}`;
  return `other ${v.o}`;
}
console.log(ladder(new Base()), ladder(new Mid()), ladder(new Leaf()), ladder(new Leaf2()), ladder(new Other()));
console.log(ladder(atBase), ladder(atMid));
function unlisted(v: Base | Other): string {
  if (v instanceof Leaf) return `leaf ${v.l}`;
  if (v instanceof Mid) return `mid ${v.m} ${v instanceof Leaf2}`;
  return v instanceof Base ? `base ${v.n}` : `other ${v.o}`;
}
console.log(unlisted(new Base()), unlisted(new Mid()), unlisted(new Leaf()), unlisted(new Leaf2()), unlisted(new Other()));
function baseFirst(v: Leaf | Base | Other): string {
  if (v instanceof Base) return v.name() + v.n;
  return `other ${v.o}`;
}
console.log(baseFirst(new Leaf()), baseFirst(atBase), baseFirst(new Base()), baseFirst(new Other()));

// One object, wrapped from two static types, stays one object.
const leaf = new Leaf();
const leafAsBase: Base = leaf;
const u1: Base | Leaf | Other = leaf;
const u2: Base | Leaf | Other = leafAsBase;
function eq(x: Base | Leaf | Other, y: Base | Leaf | Other): boolean { return x === y; }
console.log(eq(u1, u2), eq(leaf, leafAsBase), eq(leaf, new Leaf()));

// Null, undefined and primitive arms.
function loose(v: Alpha | Left | string | number | null | undefined): string {
  if (v instanceof Alpha) return `alpha ${v.x}`;
  if (v instanceof Left) return `left ${v.a}`;
  return v === null ? "null" : v === undefined ? "undefined" : typeof v === "string" ? `string ${v}` : `number ${v}`;
}
console.log(loose(new Alpha(1)), loose(new Left(2)), loose("s"), loose(3), loose(null), loose(undefined));
const some: (Alpha | Beta)[] = [new Alpha(1)];
console.log(some[4] instanceof Alpha, some[0] instanceof Alpha, some[0] instanceof Beta, some[0] instanceof Left);
try {
  console.log(some[4]!.kind);
} catch (e) {
  console.log(e instanceof TypeError, (e as Error).message);
}

// Generic classes: every instantiation is one class.
class Box<T> { constructor(readonly v: T) {} }
class Fail { constructor(readonly why: string) {} }
function open(b: Box<number> | Box<string> | Fail): string {
  return b instanceof Box ? `box ${b.v}` : `fail ${b.why}`;
}
console.log(open(new Box(1)), open(new Box("s")), open(new Fail("no")));
function result<T>(r: Box<T> | Fail): T | null {
  return r instanceof Box ? r.v : null;
}
console.log(result<number>(new Box(7)), result<string>(new Fail("x")), result<boolean>(new Box(true)));

// Members: shared, typed differently per class, accessors, after part of
// the union is gone.
class Circle { readonly shape = "circle"; size = 2; get area(): number { return 3 * this.size * this.size; } }
class Square { readonly shape = "square"; size = "big"; get area(): number { return 4; } }
class Dot { readonly shape = "dot"; area = 0; }
function describe(s: Circle | Square | Dot): string {
  const area = s.area;
  if (s instanceof Dot) return `dot ${area}`;
  return `${s.shape} ${s.size} ${area}`;
}
console.log(describe(new Circle()), describe(new Square()), describe(new Dot()));
function rest(s: Circle | Square | Dot): string | number {
  switch (s.shape) {
    case "dot": return 0;
    default: return s.size;
  }
}
console.log(rest(new Circle()), rest(new Square()), rest(new Dot()));

// What is left of a union after a test on a common base: its methods,
// accessors, field writes and updates.
abstract class Shape2 { hp = 10; abstract area(): number; get half(): number { return this.area() / 2; } set half(v: number) { this.hp = v; } }
class Ball extends Shape2 { r = 2; area(): number { return 3 * this.r * this.r; } }
class Brick extends Shape2 { w = 5; area(): number { return this.w * 2; } }
function hit(t: Ball | Brick | Other): string {
  if (t instanceof Shape2) {
    t.hp -= 3;
    t.hp++;
    const a = t.area();
    t.half = a;
    return `${a} ${t.hp} ${t.half}`;
  }
  t.o = 50;
  return `other ${t.o}`;
}
console.log(hit(new Ball()), hit(new Brick()), hit(new Other()));
function both(t: Ball | Brick): number { return t.area() + t.half; }
console.log(both(new Ball()), both(new Brick()));
let picks = 0;
function pick(): Ball | Brick { picks++; return picks % 2 ? new Ball() : new Brick(); }
console.log(pick().area(), pick().area(), pick().hp, picks);

// Assignment widens a union into a base class and into a wider union.
function nameOf(b: Base): string { return b.name(); }
function either(v: Leaf | Leaf2): string { return nameOf(v); }
console.log(either(new Leaf()), either(new Leaf2()));
function wider(v: Leaf | Leaf2 | string): Base | string { return v; }
for (const w of [wider(new Leaf()), wider(new Leaf2()), wider("w")]) console.log(typeof w === "string" ? w : w.name());

// Narrowing is per evaluation: the operand runs once, and a reassignment
// between two tests is seen.
let made = 0;
function make(): Left | Right { made++; return made % 2 === 1 ? new Left(made) : new Right(made); }
console.log(make() instanceof Left, make() instanceof Left, make() instanceof Right, made);
function start(): Left | Right { return new Left(1); }
let slot = start();
function flip(): void { slot = slot instanceof Left ? new Right(9) : new Left(8); }
console.log(same(slot)); flip(); console.log(same(slot)); flip(); console.log(same(slot));
const later = (): string => (slot instanceof Right ? `right ${slot.b}` : `left ${slot.a}`);
flip();
console.log(later());

// In fields, arrays, records, closures, generators, promises.
class Holder { value: Base | Leaf | Other = new Other(); }
const h = new Holder();
h.value = atBase;
console.log(h.value instanceof Leaf ? h.value.l : "not a leaf");
const rec: { v: Base | Leaf } = { v: atBase };
console.log(rec.v instanceof Leaf ? rec.v.l : "not a leaf");
function* walk(): Generator<Base | Leaf | Other> { yield atBase; yield new Base(); yield new Other(); yield u2; }
for (const v of walk()) console.log(ladder(v));
async function waited(): Promise<Base | Leaf | Other> { return atBase; }
function lookup(k: string): Base | Leaf | undefined { return k === "leaf" ? atBase : k === "base" ? new Base() : undefined; }
for (const k of ["leaf", "base", "none"]) { const v = lookup(k); console.log(k, v instanceof Leaf, v instanceof Base); }
const raced = Promise.race([Promise.resolve<Base>(atBase), Promise.resolve<Other>(new Other())]);
void waited().then(async (v) => {
  console.log(v instanceof Leaf, v instanceof Base, v instanceof Other);
  const r = await raced;
  console.log(r instanceof Leaf, r instanceof Base, r instanceof Other);
});

// Every way a value gets into a union that lists a class and its descendant
// tags it by what it is: assertion, member and keyed read, yield, race, non-null.
function tag(v: Base | Leaf | Other): string { return v instanceof Leaf ? `leaf ${v.l}` : v instanceof Base ? `base ${v.n}` : `other ${v.o}`; }
function eitherClass(leafy: boolean): Base | Leaf { return leafy ? new Leaf() : new Base(); }
console.log(tag(new Leaf() as Base), tag(eitherClass(true)), tag(eitherClass(false)));
type Rec = { at: "base"; v: Base } | { at: "leaf"; v: Leaf; extra: number } | { at: "other"; v: Other };
const recs: Rec[] = [{ at: "base", v: atBase }, { at: "leaf", v: leaf, extra: 1 }, { at: "other", v: new Other() }];
for (const r of recs) console.log(r.at, tag(r.v), tag(r["v"]));
function* relay(v: Base | Other): Generator<Base | Leaf | Other> { yield v; yield atBase; yield new Leaf() as Base; yield new Other(); }
for (const v of relay(atBase)) console.log(tag(v));
const pBase: Promise<Base> = Promise.resolve(atBase);
const pLeaf: Promise<Leaf> = Promise.resolve(new Leaf());
const pMixed: Promise<Base | Other> = Promise.resolve<Base | Other>(atBase);
void Promise.race([pBase, pLeaf]).then((v) => console.log("race", tag(v)));
void Promise.race([pMixed, pLeaf]).then((v) => console.log("race mixed", tag(v)));
const pLeafOr: Promise<Leaf | Other> = Promise.resolve<Leaf | Other>(new Other());
void Promise.race([pBase, pLeafOr]).then((v) => console.log("race three", tag(v)));
function* last(): Generator<Leaf, Base | undefined, void> { yield new Leaf(); return atBase; }
const it = last();
for (let i = 0; i < 2; i++) { const v = it.next().value; console.log(v instanceof Leaf ? `leaf ${v.l}` : v instanceof Base ? `base ${v.n}` : "none"); }
const mixedHeld: Base | Other = new Leaf() as Base;
function* lastOf(v: Base | Other): Generator<Leaf, Base | Other | undefined, void> { yield new Leaf(); return v; }
const itOf = lastOf(mixedHeld);
for (let i = 0; i < 2; i++) { const v = itOf.next().value; console.log(v instanceof Leaf ? `leaf ${v.l}` : v instanceof Base ? `base ${v.n}` : "other"); }
function* first(): Generator<Base, Leaf | undefined, void> { yield atBase; return undefined; }
const firstIt = first();
for (let i = 0; i < 2; i++) { const v = firstIt.next().value; console.log(v instanceof Leaf ? `leaf ${v.l}` : v instanceof Base ? `base ${v.n}` : "none"); }
console.log(tag(atBase.self()), tag(new Base().self()));
function present(v: Base | Leaf | undefined): Base { return v!; }
console.log(tag(present(new Leaf())), tag(present(atBase)), present(new Leaf()).name());
function sized(b: Box<number> | Box<string>): string { return `${b.v}`; }
console.log(sized(new Box(1)), sized(new Box("s")));

// Errors are classes too.
class NotFound extends Error { constructor(readonly what: string) { super(`no ${what}`); } }
class Denied extends Error { code = 403; }
function explain(e: NotFound | Denied | TypeError | Error): string {
  if (e instanceof NotFound) return `missing ${e.what}`;
  if (e instanceof Denied) return `denied ${e.code}`;
  if (e instanceof TypeError) return `type ${e.message}`;
  return `error ${e.message}`;
}
console.log(explain(new NotFound("key")), explain(new Denied("x")), explain(new TypeError("t")), explain(new Error("e")));

// Two instantiations of one generic class: what its base declares is reached through the base.
class Held { n = 4; who(): string { return "held"; } size(): number { return 1; } }
class Crate<T> extends Held {
  constructor(readonly v: T) { super(); }
  size(): number { return 2; }
  who(): string { return "crate" + this.v; }
}
function crate(b: Crate<number> | Crate<string>): string { b.n = b.n + 1; return b.who() + b.size() + b.n; }
console.log(crate(new Crate(1)), crate(new Crate("s")));
