// GH #307: an object rest of a class instance is every field the pattern
// leaves, the ones a subclass adds included, in the instance's key order.
class Shape {
  id = 1;
  name = "shape";
}
class Plain extends Shape {
  area(): number {
    return 0;
  }
}
class Sized extends Shape {
  size = 2;
}

function show(s: Shape): void {
  const { id, ...rest } = s;
  console.log(id, rest, Object.keys(rest), JSON.stringify(rest));
}
show(new Shape());
show(new Plain());

function label(s: Shape): string {
  const { name, ...rest } = s;
  rest.id += 1;
  return `${name} ${rest.id}`;
}
console.log(label(new Shape()), label(new Plain()), label(new Sized()));

function narrowed(s: Shape): void {
  if (s instanceof Sized) {
    const { id, ...rest } = s;
    console.log(id, rest);
  } else {
    const { id, ...rest } = s;
    console.log(id, rest);
  }
}
for (const s of [new Shape(), new Plain(), new Sized()]) narrowed(s);

const loose: any = new Sized();
const { id, ...left } = loose;
console.log(id, left);

class Named extends Shape {
  label = "L";
  size = "big";
  #secret = 1;
  get secret(): number {
    return this.#secret;
  }
}
class Deep extends Sized {
  tags: string[];
  constructor(tags: string[]) {
    super();
    this.tags = tags;
  }
}
const all: Shape[] = [new Shape(), new Sized(), new Named(), new Deep(["t"])];
all.forEach(show);

const without = ({ id, ...rest }: Shape): { name: string } => rest;
for (const s of all) {
  const rest = without(s);
  const copy = { ...rest, last: 0 };
  const { name: n, ...others } = rest;
  console.log(copy, n, others, "size" in copy);
}
let target: { id: number };
let name: string;
for ({ name, ...target } of all) console.log(name, target);
