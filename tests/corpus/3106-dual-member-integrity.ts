// Integrity levels over dual members: an accessor is a property like any
// other for isFrozen/isSealed/isExtensible, and freezing, sealing and
// preventExtensions answer as in Node whichever way a member is satisfied.
interface Knob { scale: number; label: string }
let backing = 1;
const k: Knob = { get scale() { return backing; }, set scale(v: number) { backing = v; }, label: "a" };
const g: Knob = { get scale() { return 2; }, get label() { return "g"; } };
const p: Knob = { scale: 1, label: "p" };
console.log(Object.isFrozen(k), Object.isSealed(k), Object.isExtensible(k));
Object.preventExtensions(g);
console.log(Object.isFrozen(g), Object.isSealed(g), Object.isExtensible(g));
Object.preventExtensions(p);
console.log(Object.isFrozen(p), Object.isSealed(p));
Object.seal(k);
console.log(Object.isFrozen(k), Object.isSealed(k));
k.scale = 6;
console.log(k.scale, backing);
Object.freeze(g);
console.log(Object.isFrozen(g), g.scale, g.label);
