// How a value of an interface represented by its one implementing class
// (SEMANTICS.md S157) prints and reflects: console.log of the value, in
// arrays and in objects, its own toString, typeof and instanceof.
export {};

interface Point {
  readonly x: number;
  readonly y: number;
  readonly len: number;
  add(o: Point): Point;
  toString(): string;
}

class Vec implements Point {
  readonly x: number;
  readonly y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
  get len(): number {
    return Math.abs(this.x) + Math.abs(this.y);
  }
  add(o: Point): Point {
    return new Vec(this.x + o.x, this.y + o.y);
  }
  toString(): string {
    return `(${this.x}, ${this.y})`;
  }
}

const p: Point = new Vec(1, 2);
const q: Point = p.add(new Vec(3, -7));
console.log(p);
console.log(q, q.len);
console.log([p, q]);
console.log({ at: p });
console.log(p.toString(), q.toString() + "!", [p, q].map((v) => v.toString()).join(" "));
console.log(typeof p, p instanceof Vec, q instanceof Vec);
