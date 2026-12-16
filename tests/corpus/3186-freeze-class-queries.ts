// Integrity levels of a class itself and of its prototype (SEMANTICS.md
// S156): the queries before and after preventExtensions, seal and freeze;
// a sealed class is frozen exactly when it has no writable data property
// (static fields and methods are; accessors, `declare` fields and #private
// members are not); a prototype is never frozen by seal (its constructor
// stays writable); levels only rise; a const holding a class expression;
// freeze as a value is the class; statics stay writable after seal.
"use strict";
export {};

class A { static s = 1; }
class B { static s = 1; static m(): number { return 2; } }
class E {}
class G { static get g(): number { return 1; } }
class O { static x?: number; }
class D { declare static d: number; }
class Pv { static #p = 1; static q(): number { return Pv.#p; } }
class Pv2 { static #p = 1; static get p(): number { return Pv2.#p; } }
class Er extends Error {}
const K = class { m(): number { return 1; } };

console.log("before", Object.isExtensible(A), Object.isSealed(A), Object.isFrozen(A), Object.isFrozen(E.prototype));
Object.seal(A); Object.seal(B); Object.seal(E); Object.seal(G); Object.seal(O); Object.seal(D);
console.log("sealed frozen?", Object.isFrozen(A), Object.isFrozen(B), Object.isFrozen(E), Object.isFrozen(G), Object.isFrozen(O), Object.isFrozen(D));
console.log("sealed", Object.isSealed(A), Object.isExtensible(A));
Object.preventExtensions(Pv); Object.preventExtensions(Pv2); Object.preventExtensions(Er);
console.log("not extensible", Object.isExtensible(Pv), Object.isSealed(Pv), Object.isFrozen(Pv), Object.isSealed(Pv2), Object.isFrozen(Er));
Object.seal(Pv2); Object.seal(Pv);
console.log("private statics", Object.isFrozen(Pv2), Object.isFrozen(Pv), Pv.q());

// Levels only rise.
Object.freeze(Er); Object.preventExtensions(Er); Object.seal(Er);
console.log("rise", Object.isFrozen(Er), Object.isSealed(Er));

// The prototype side.
class P { m(): void {} get g(): number { return 1; } }
console.log("proto", Object.isExtensible(P.prototype), Object.isSealed(P.prototype), Object.isFrozen(P.prototype));
Object.preventExtensions(P.prototype);
console.log("proto pE", Object.isExtensible(P.prototype), Object.isSealed(P.prototype), Object.isFrozen(P.prototype));
Object.seal(P.prototype);
console.log("proto seal", Object.isSealed(P.prototype), Object.isFrozen(P.prototype));
Object.freeze(P.prototype);
console.log("proto freeze", Object.isSealed(P.prototype), Object.isFrozen(P.prototype), Object.isFrozen(P), Object.isExtensible(P));

// A const holding a class expression; freeze answers the class.
const F = Object.freeze(K);
console.log("value", new F().m(), Object.isFrozen(K), Object.isFrozen(K.prototype));

// Seal and preventExtensions leave statics writable.
B.s = 5; A.s = 6;
console.log("writes", B.s, A.s, B.m());

// A freeze that may or may not run.
function maybe(flag: boolean): void { if (flag) Object.freeze(E.prototype); }
maybe(false); console.log("maybe", Object.isFrozen(E.prototype));
maybe(true); console.log("maybe", Object.isFrozen(E.prototype));

// A class nothing changes answers as Node's fresh class.
class Untouched { static u = 1; }
console.log("untouched", Object.isExtensible(Untouched), Object.isSealed(Untouched.prototype), Object.isFrozen(Untouched));
