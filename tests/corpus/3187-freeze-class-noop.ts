// Freezing a class and its prototype with nothing observing either
// (SEMANTICS.md S156): the shape of Playweft's stdlib cards (body.ts,
// vehicle.ts). Instances, #private state, accessors and methods work as
// before; static reads, instanceof and a subclass declared afterwards too.
export {};

class Card {
  static readonly kind = "card";
  readonly #at: number;
  #log: string[] = [];
  constructor(at: number) {
    this.#at = at;
    Object.freeze(this);
  }
  get at(): number { return this.#at; }
  get speed(): number { return this.#at * 2; }
  set speed(v: number) { this.#log.push("speed=" + v); }
  push(name: string): void { this.#log.push(name); }
  log(): string { return this.#log.join(","); }
  static describe(): string { return "a " + Card.kind; }
}
Object.freeze(Card.prototype);
Object.freeze(Card);

const c = new Card(3);
c.speed = 4;
c.push("teleport");
console.log(c.at, c.speed, c.log(), c instanceof Card, Card.kind, Card.describe());

class Wheel {
  #r = 0.5;
  radius(): number { return this.#r; }
}
Object.seal(Wheel.prototype);
Object.preventExtensions(Wheel);
const frozenWheel = Object.freeze(Wheel);
console.log(new frozenWheel().radius(), new Wheel().radius());

class Big extends Card {
  static extra = 1;
  more(): string { return this.log() + "+"; }
}
const b = new Big(5);
b.push("x");
console.log(b.more(), Big.extra, Big.kind, b instanceof Card);
