// Freezing a class (SEMANTICS.md S156). Node's TypeError for a write to a
// frozen class's static quotes the class's type-stripped source text, so a
// static write to any class the program freezes refuses at compile time,
// through the class's name and through a class value alike. A mutator inside
// the class's own body could run before its static fields are all defined.
// A prototype has no value form. A class a loop evaluates is a new class
// each time, with its own level. A class value that could hold a subclass,
// and a plain function, keep GH #383's stop.
export {};

class Counter { static n = 0; }
Counter.n = 1;
Object.freeze(Counter);

class Leaf { static t = 1; }
const leafValue: typeof Leaf = Leaf;
leafValue.t = 2;
Object.freeze(Leaf);

class Sealed { static s = 1; }
Object.seal(Sealed);
Sealed.s = 2;

class Early {
  static a = Early.lock();
  static b = 1;
  static lock(): number {
    Object.freeze(Early);
    return 0;
  }
}

class Shape {}
const proto = Object.freeze(Shape.prototype);

for (let i = 0; i < 2; i++) {
  const Each = class { m(): number { return i; } };
  Object.seal(Each.prototype);
  console.log(Object.isSealed(Each.prototype), new Each().m());
}

class Base { static b = 1; }
class Derived extends Base {}
let either: typeof Base = Derived;
Object.freeze(either);
console.log(Object.isFrozen(either.prototype));

function plain(): void {}
Object.freeze(plain);

console.log(Counter.n, leafValue.t, Sealed.s, Early.b, proto);
