// Integrity levels of class instances (SEMANTICS.md S156): Object.freeze(this)
// in a constructor, the messages naming the run-time class, a subclass field
// defined after the base froze `this`, setters that stay callable, #private
// fields that are not properties, and the queries.
export {};

const err = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, e instanceof TypeError, (e as Error).message);
  }
};

class Vec {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
    Object.freeze(this);
  }
  len(): number { return Math.hypot(this.x, this.y); }
}

const v = new Vec(3, 4);
console.log("vec", v.len(), Object.isFrozen(v), Object.isSealed(v), Object.isExtensible(v));
err("vec write", () => { v.x = 1; });
err("vec inc", () => { v.y++; });
console.log("vec kept", v.x, v.y);

class Named extends Vec {
  label = "n";
}
err("subclass field", () => { new Named(1, 2); });

class Box {
  #secret = 1;
  private hidden = 2;
  value = 0;
  get doubled(): number { return this.value * 2 + this.#secret; }
  set px(n: number) { console.log("setter ran", n, this.hidden); }
}
class Crate extends Box {
  extra = "e";
}

const b = new Box();
Object.seal(b);
b.value = 5;
console.log("sealed box", b.value, b.doubled, Object.isFrozen(b), Object.isSealed(b));
Object.freeze(b);
b.px = 9;
err("frozen box", () => { b.value = 6; });
const c = new Crate();
Object.freeze(c);
err("frozen crate", () => { c.extra = "f"; });
err("crate via base", () => { const asBox: Box = c; asBox.value = 1; });

class OnlyPrivate {
  #n = 1;
  read(): number { return this.#n; }
}
const op = new OnlyPrivate();
Object.preventExtensions(op);
console.log("only private", op.read(), Object.isFrozen(op), Object.isSealed(op), Object.isExtensible(op));

class Counter {
  n = 0;
}
const k = new Counter();
Object.preventExtensions(k);
k.n++;
console.log("pe counter", k.n, Object.isFrozen(k), Object.isSealed(k), Object.isExtensible(k));
const unfrozen = new Counter();
unfrozen.n = 7;
console.log("other instance", unfrozen.n, Object.isExtensible(unfrozen));
