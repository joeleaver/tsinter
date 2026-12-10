// SEMANTICS.md S157: subclasses of the one implementing class share the
// interface's slots. Calls dispatch on the run-time class (overrides,
// super calls), and each value keeps its own class and identity.
export {};

interface Shape {
  name(): string;
  area(): number;
  readonly sides: number;
  scaled(k: number): Shape;
}

class Poly implements Shape {
  #sides: number;
  protected size: number;
  constructor(sides: number, size: number) {
    this.#sides = sides;
    this.size = size;
  }
  get sides(): number {
    return this.#sides;
  }
  name(): string {
    return "poly" + this.#sides;
  }
  area(): number {
    return this.size * this.size;
  }
  scaled(k: number): Shape {
    return new Poly(this.#sides, this.size * k);
  }
}

class Square extends Poly {
  constructor(size: number) {
    super(4, size);
  }
  override name(): string {
    return "square(" + super.name() + ")";
  }
  override scaled(k: number): Shape {
    return new Square(this.size * k);
  }
}

class Tri extends Poly {
  constructor(size: number) {
    super(3, size);
  }
  override area(): number {
    return Math.round(super.area() * Math.sqrt(3) / 4 * 100) / 100;
  }
}

const shapes: Shape[] = [new Poly(5, 2), new Square(3), new Tri(2)];
for (const s of shapes) {
  console.log(s.name(), s.sides, s.area(), s instanceof Square, s instanceof Tri);
}
const bigger: Shape[] = shapes.map((s) => s.scaled(2));
for (const s of bigger) console.log(s.name(), s.area(), s instanceof Poly);

const sq = new Square(1);
const asShape: Shape = sq;
console.log(asShape === sq, shapes.indexOf(asShape), [...shapes, asShape].indexOf(asShape));

function total(xs: readonly Shape[]): number {
  return xs.reduce((acc, s) => acc + s.area(), 0);
}
console.log(total(shapes), total(bigger));
const byArea = [...shapes].sort((x, y) => x.area() - y.area());
console.log(byArea.map((s) => s.name()).join(" < "));
