// GH #712: a plain array method on a tuple (includes, indexOf, at, join,
// concat) reads a copy of its positions taken before its arguments run. An
// argument that may run program code (a getter, here reached through a
// class, through an interface a class implements, or through a record member
// an object literal meets with a getter) could write the tuple
// through a mutable alias first, and Node's method would see that write.
// Such a call stays out, for readonly and mutable tuples alike, rather than
// read a stale copy.
const m: [number, number] = [1, 2];
const r: readonly [number, number] = m;
interface Holder { v: number }
class Writes implements Holder {
  get v(): number { m[0] = 7; return 7; }
}
const viaInterface: Holder = new Writes();
console.log(r.includes(viaInterface.v));
const viaClass = new Writes();
console.log(m.indexOf(viaClass.v));
// A record whose member some object literal meets with a getter: every
// read of that member may call it.
type Lazy = { v: number };
const lazy: Lazy = { get v() { m[1] = 8; return 8; } };
console.log(r.includes(lazy.v));
