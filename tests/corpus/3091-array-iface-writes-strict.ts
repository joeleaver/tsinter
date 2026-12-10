// Array-extending interfaces: [[Set]] of named members in strict code, and
// Node's TypeErrors once the core is frozen or not extensible.
interface Tagged extends Array<number> { tag: string; count?: number }
const t = Object.assign([1, 2], { tag: "x" }) as Tagged;
console.log(t.tag, t.count, t.length);
t.tag = "y";
t.count = 3;
console.log(t.tag, t.count, t[0] + t[1]);
const u: [number, string] & { label: string } = Object.assign([4, "four"] as [number, string], { label: "L" });
console.log(u[0], u[1], u.label);
Object.freeze(t);
try { t.tag = "z"; } catch (e) { console.log((e as Error).message); }
try { Object.assign(t, { other: 1 }); } catch (e) { console.log((e as Error).message); }
const v = Object.assign([7], { k: 1 });
Object.preventExtensions(v);
v.k = 2;
console.log(v.k);
try { Object.assign(v, { k2: 1 }); } catch (e) { console.log((e as Error).message); }
const w: number[] = [9];
Object.freeze(w);
try { Object.assign(w, { k: 1 }); } catch (e) { console.log((e as Error).message); }
console.log(Object.isFrozen(t), Object.isExtensible(v));
const s = t.filter((x) => x > 1);
console.log(s.length, s[0]);
