// Records, arrays and class instances held from an ambient global come back
// as the very values the program shared (Playweft's `const f =
// pw.field(...)`): identity holds, writes on either side are seen on the
// other, and a member holding nothing is undefined.
/// <reference path="./api.d.ts" />
import { mine } from "./setup.ts";

const coin: Slot = registry.slot("coin");
const gem = registry.slot("gem");
console.log(coin === registry.slot("coin"), coin === registry.first, gem.name);
coin.count += 3;
console.log(mine.slots[0]!.count, registry.slot("coin").count);
mine.slots[1]!.count = 7;
console.log(gem.count);

const all: Slot[] = registry.all();
console.log(all === mine.slots, all.length, all.map((s) => s.name + ":" + s.count).join(","));
all.push({ name: "key", count: 1 });
console.log(mine.slots.length, registry.all()[2]!.count);

const missing = registry.last;
console.log(missing, missing === undefined);

const c = counter;
console.log(c.bump(), c.bump(), mine.counter.n, c === counter);
console.log(JSON.stringify(registry.first), Object.keys(gem));
