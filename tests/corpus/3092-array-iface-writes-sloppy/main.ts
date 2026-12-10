// Array-extending interfaces in sloppy code: a write a frozen or
// non-extensible core refuses is skipped silently (Object.assign still
// throws: it is strict by definition). CommonJS (package.json here), so
// the code is sloppy.
interface Tagged extends Array<number> { tag: string; count?: number }
var t = Object.assign([1, 2], { tag: "x" }) as Tagged;
Object.freeze(t);
t.tag = "z";
t.count = 4;
console.log(t.tag, t.count, Object.isFrozen(t));
var v = Object.assign([7], { k: 1 }) as number[] & { k: number; k2?: number };
Object.seal(v);
v.k = 2;
v.k2 = 3;
console.log(v.k, v.k2, Object.isSealed(v), Object.isFrozen(v));
try { Object.assign(v, { k2: 1 }); } catch (e) { console.log((e as Error).message); }
