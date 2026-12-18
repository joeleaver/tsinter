// GH #712: a plain array method on a tuple (includes, indexOf, at, join,
// concat) reads a copy of its positions taken before its arguments run. An
// argument that may run program code (a getter, here reached through a
// class or through an interface a class implements) could write the tuple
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
