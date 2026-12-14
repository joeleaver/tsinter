// Prototype-literal methods (SEMANTICS.md S161): Object.assign's copy is a
// plain object, so the prototype's methods are not on it; an unfrozen
// record takes its prototype later, and a plain literal (not frozen) is a
// prototype literal too.
interface Point { x: number; y: number }
interface Vec {
  readonly x: number;
  readonly y: number;
  length(): number;
  plus(o: Vec): string;
}

const VEC = {
  length(this: Vec): number {
    return Math.hypot(this.x, this.y);
  },
  plus(this: Vec, o: Vec): string {
    return `(${this.x + o.x}, ${this.y + o.y})`;
  },
};

const p: Point = { x: 3, y: 4 };
const v = p as Vec;
console.log("length" in v);
try {
  v.length();
} catch (e) {
  console.log(String(e));
}
Object.setPrototypeOf(p, VEC);
console.log("length" in v, v.length(), v.plus(v));
// Setting the same prototype again is allowed on an extensible record.
Object.setPrototypeOf(p, VEC);
console.log(v.length());
p.x = 6;
p.y = 8;
console.log(v.length(), p, Object.isFrozen(p));

const c = Object.assign({}, v) as Vec;
console.log(c, "plus" in c);
try {
  c.plus(v);
} catch (e) {
  console.log(String(e));
}
