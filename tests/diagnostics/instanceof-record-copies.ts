// `x instanceof C` over a record answers false for every value built as that
// record. A class instance COPIED into it would be one, so the copy refuses
// (SEMANTICS.md S125), and so does a class whose own Symbol.hasInstance
// would have to decide.
export {};
class Ship { name = "s"; }
interface Named { readonly name: string }
interface Placed { readonly at: number }

function isShip(v: Named | Placed): boolean {
  return v instanceof Ship;
}
const kept: Named = new Ship();
console.log(isShip(kept), isShip({ at: 1 }));

class Any {
  static [Symbol.hasInstance](_v: unknown): boolean {
    return true;
  }
}
console.log(kept instanceof Any);

// `in` over a class: only a subclass has the key, so a run decides.
class Tug extends Ship { pull = 1; }
const fleet: (Ship | Placed)[] = [new Ship(), new Tug(), { at: 2 }];
console.log(fleet.map((v) => "pull" in v));
