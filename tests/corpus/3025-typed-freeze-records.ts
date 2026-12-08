// Integrity levels of typed records in strict code (SEMANTICS.md S156):
// freeze, seal and preventExtensions return their argument, the queries
// follow the level, and each refused write throws Node's TypeError.
export {};

interface Point { x: number; y: number }
interface Opt { a: number; b?: string }
type Bag = Record<string, number>;

const err = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, e instanceof TypeError, (e as Error).message);
  }
};
const q = (label: string, frozen: boolean, sealed: boolean, extensible: boolean): void => {
  console.log(label, frozen, sealed, extensible);
};

const p: Point = { x: 1, y: 2 };
q("fresh", Object.isFrozen(p), Object.isSealed(p), Object.isExtensible(p));
const same = Object.freeze(p);
console.log("same", same === p);
q("frozen", Object.isFrozen(p), Object.isSealed(p), Object.isExtensible(p));
err("write x", () => { (p as Point).x = 5; });
err("write same value", () => { (p as Point).y = 2; });
console.log("still", p.x, p.y);

const s: Point = { x: 3, y: 4 };
Object.seal(s);
q("sealed", Object.isFrozen(s), Object.isSealed(s), Object.isExtensible(s));
s.x = 30;
console.log("sealed write", s.x);
Object.freeze(s);
q("sealed then frozen", Object.isFrozen(s), Object.isSealed(s), Object.isExtensible(s));
Object.freeze(s);
q("frozen twice", Object.isFrozen(s), Object.isSealed(s), Object.isExtensible(s));

const n: Opt = { a: 1, b: "hi" };
Object.preventExtensions(n);
q("non-extensible", Object.isFrozen(n), Object.isSealed(n), Object.isExtensible(n));
n.a = 2;
n.b = "there";
console.log("pe writes", n.a, n.b);
delete n.b;
console.log("pe delete", JSON.stringify(n), "b" in n);
err("pe re-add", () => { n.b = "again"; });

const sealedOpt: Opt = { a: 1, b: "x" };
Object.seal(sealedOpt);
err("sealed delete", () => { delete sealedOpt.b; });

const bag: Bag = { one: 1 };
Object.preventExtensions(bag);
bag.one = 11;
err("bag add", () => { bag["two"] = 2; });
console.log("bag", JSON.stringify(bag));
const fb: Bag = { k: 1 };
Object.freeze(fb);
err("bag write", () => { fb["k"] = 2; });
err("bag delete", () => { delete fb["k"]; });
err("bag delete absent", () => { delete fb["zz"]; });

const empty: Bag = {};
Object.preventExtensions(empty);
q("empty pe", Object.isFrozen(empty), Object.isSealed(empty), Object.isExtensible(empty));

// Shallow: an inner record keeps its own level.
interface Deep { inner: Point }
const d: Deep = { inner: { x: 1, y: 1 } };
Object.freeze(d);
d.inner.x = 9;
console.log("deep", d.inner.x, Object.isFrozen(d.inner));

// A copy is extensible again.
const copy: Point = { ...p };
copy.x = 100;
q("copy", Object.isFrozen(copy), Object.isSealed(copy), Object.isExtensible(copy));
console.log("copy", copy.x, p.x);

// Primitives answer as ES2015 has them.
console.log("prim", Object.freeze(5), Object.isFrozen("s"), Object.isSealed(1), Object.isExtensible(true));

// Aliases, parameters and fields: the level belongs to the object.
const alias: Point = { x: 5, y: 6 };
const other = alias;
Object.freeze(other);
err("through alias", () => { alias.x = 7; });
function lock(o: Point): Point {
  return Object.freeze(o);
}
const locked = lock({ x: 1, y: 1 });
err("frozen in a callee", () => { locked.y = 3; });
console.log("callee query", Object.isFrozen(locked));
interface Holder { at: Point; label: string }
const holder: Holder = { at: { x: 0, y: 0 }, label: "h" };
Object.seal(holder.at);
holder.at.x = 4;
holder.label = "k";
console.log("field", holder.at.x, holder.label, Object.isSealed(holder.at), Object.isSealed(holder));
// A cast of the frozen result to a mutable type meets the level too.
const viaCast = Object.freeze({ x: 1, y: 2 });
err("through cast", () => { (viaCast as unknown as Point).x = 3; });

// An accessor property's setter stays callable; only data slots refuse.
let ticks = 0;
const clock = {
  get now(): number { return ticks; },
  set now(v: number) { ticks = v; },
  rate: 2,
};
Object.freeze(clock);
clock.now = 5;
console.log("accessor", clock.now, ticks, Object.isFrozen(clock), Object.isSealed(clock));
err("accessor's data slot", () => { clock.rate = 3; });
const getterOnly = { get v(): number { return 1; } };
Object.preventExtensions(getterOnly);
console.log("getter only pe", Object.isFrozen(getterOnly), Object.isSealed(getterOnly));
Object.seal(getterOnly);
console.log("getter only sealed", Object.isFrozen(getterOnly));
