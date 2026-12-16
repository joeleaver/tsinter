// Playweft's body.ts layer-name lists: a frozen array carries the bit set
// it was read from as a hidden symbol-keyed member (`HELD`), defined with
// Object.defineProperty and read back with `names[HELD]` and Reflect.get.
// The member travels with the array through unknown, any, a getter, an
// object literal and a record field; a copy (spread, slice, filter) and
// JSON drop it, as in Node.
const HELD = Symbol("held layers");
type HeldNames = readonly string[] & { readonly [HELD]: number };
const LAYERS: readonly string[] = ["world", "player", "pickup", "trigger"];

const isHeld = (names: unknown): names is HeldNames =>
  Array.isArray(names) && Object.isFrozen(names) && typeof Reflect.get(names, HELD) === "number";
const namesOf = (bits: number): readonly string[] => {
  const names = LAYERS.filter((n: string, slot: number): boolean => ((bits >>> slot) & 1) === 1);
  Object.defineProperty(names, HELD, { value: bits >>> 0 });
  return Object.freeze(names);
};
const bitsOf = (names: unknown, what: string): number => {
  if (isHeld(names)) return names[HELD];
  if (!Array.isArray(names)) throw new TypeError(what + " is a list of layer names");
  let bits = 0;
  for (const n of names) {
    const slot = LAYERS.indexOf(String(n));
    if (slot < 0) throw new TypeError(what + ": \"" + String(n) + "\" is not a layer");
    bits |= 1 << slot;
  }
  return bits >>> 0;
};

const mask = namesOf(0b1101);
console.log(mask, mask.length, String(mask));
console.log(JSON.stringify(mask), Object.keys(mask), Object.isFrozen(mask));
console.log(bitsOf(mask, "mask"), bitsOf(["world"], "plain"), bitsOf([...mask], "spread"));
console.log(bitsOf(mask.slice(), "slice"), bitsOf(mask.filter(() => true), "filter"));
console.log(bitsOf(Object.freeze(["player"]), "frozen plain"));

// through a record field, an object literal and a getter
const collider = { mask, get layers(): readonly string[] { return namesOf(2); } };
const query = { mask: collider.mask };
console.log(bitsOf(query.mask, "query"), bitsOf(collider.layers, "layers"), query);
const seen: unknown = collider.mask;
const asAny: any = collider.mask;
console.log(bitsOf(seen, "unknown"), asAny[HELD], Reflect.get(asAny, HELD), typeof asAny[HELD]);

// the hidden member keeps its descriptor: no redefinition, no new member
try { Object.defineProperty(mask, HELD, { value: 1 }); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const open: string[] = ["world"];
Object.defineProperty(open, HELD, { value: 1, configurable: true });
Object.defineProperty(open, HELD, { value: 7 });
console.log(bitsOf(Object.freeze(open), "redefined"));
const shut = Object.freeze(["x"]);
try { Object.defineProperty(shut, HELD, { value: 1 }); } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { bitsOf(7, "seven"); } catch (e) { console.log((e as Error).message); }
try { bitsOf(["moon"], "moon"); } catch (e) { console.log((e as Error).message); }
