// GH #307: an object rest of a class instance is the static class's fields.
// An instance that owns no more is exact, and so is one of a wider subclass
// whose rest only gives up the fields it has, or is taken at its own class.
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
