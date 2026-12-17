// `?.` on a union of records or classes with no null or undefined arm is a
// plain access: each arm's own member, the receiver evaluated once.
type Side = { t: number };
type R1 = { k: "a"; n: number; s: Side; q?: Side; a: number };
type R2 = { k: "b"; n: number; s: Side; q?: Side; b: number };
let made = 0;
function make(i: number): R1 | R2 {
  made++;
  return i % 2 === 0 ? { k: "a", n: 1, s: { t: 5 }, q: { t: 50 }, a: 3 } : { k: "b", n: 2, s: { t: 6 }, b: 4 };
}
for (let i = 0; i < 2; i++) {
  console.log(make(i)?.n, make(i)?.k, make(i)?.s.t, make(i)?.q?.t, make(i)?.k === "a");
}
console.log("made", made);

// An index past the end: the element type has no undefined, the value is.
const list: (R1 | R2)[] = [make(0), make(1)];
for (let i = 0; i < 3; i++) console.log(i, list[i]?.n, list[i]?.s.t, list[i]?.k);

class C {
  n = 1;
  get g(): number {
    console.log("get");
    return this.n * 10;
  }
}
class D {
  z = 1;
  n = 2;
  get g(): number {
    return 9;
  }
}
const pick = (i: number): C | D => (i === 0 ? new C() : new D());
console.log(pick(0)?.n, pick(1)?.n, pick(0)?.g, pick(1)?.g);
