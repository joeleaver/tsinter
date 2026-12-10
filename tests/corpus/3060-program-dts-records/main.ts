// Declaration-file types compile like the program's own (Playweft's author
// API): records built in TypeScript, held in arrays and Maps, passed and
// returned, printed and serialized, read with optional members, an
// interface accessor satisfied by a getter, and the same values reached
// through an ambient global the program installed (member chains: a record
// result held from the global object is a separate crossing).
/// <reference path="./api.d.ts" />
import { local } from "./setup.ts";

const points = local.field("score", "points");
const position = local.vec3("transform", "position");
console.log(points);
console.log(position.width, position.kind, position.name);
console.log(JSON.stringify(points));

const all: Field[] = [points, local.field("round", "over"), local.field("round", "winner")];
console.log(all.map((f) => f.name).join(","), all.length, local.count());

const describe = (f: Field | Vec3Field): string => f.name + "/" + f.width;
console.log(describe(points), describe(position));

const blueprints = new Map<string, Blueprint>();
blueprints.set("coin", { blueprint: "Coin" });
blueprints.set("duck", { blueprint: "Duck", id: "d1" });
for (const [k, b] of blueprints) console.log(k, b.blueprint, b.id ?? "-", "id" in b);
const frozen: Readonly<Blueprint> = { blueprint: "Gem", id: "g1" };
const tagged: Blueprint & Sound = { blueprint: "Bell", sound: "Ding" };
console.log(frozen.blueprint, frozen.id, tagged.blueprint + "/" + tagged.sound, Object.keys(tagged));

let t = 0;
const clock: Clock = {
  get seconds(): number {
    t += 0.5;
    return t;
  },
  rate: 2,
};
console.log(clock.seconds, clock.seconds, clock.rate);

const a = local.sound("Coin");
const b = local.sound("Coin");
console.log(a === b, a.sound, Object.keys(a));

console.log(api.count(), api.field("x", "y").name, api.vec3("p", "q").width);
console.log(api.sound("Pickup").sound, typeof api, typeof api.field);
