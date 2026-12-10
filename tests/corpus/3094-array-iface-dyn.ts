// Array-extending interfaces seen from dynamic code: a value held in an
// `any` is a live view whose named members read, write, list and test
// like the static ones (Node's one object), and sealing reaches them.
interface Tagged extends ReadonlyArray<number> { tag: string }
const t: Tagged = Object.assign([1, 2], { tag: "a" });
const d: any = t;
console.log(d.tag, Object.keys(d), JSON.stringify(d));
d.tag = "b";
console.log(t.tag, d.length);
console.log(Object.isSealed(t), Object.isExtensible(t));
Object.seal(t);
console.log(Object.isSealed(t), Object.isFrozen(t), Object.isExtensible(t));
console.log("tag" in d, Object.hasOwn(d, "tag"), Object.entries(d));
const big = Object.assign(Array.from({ length: 100 }, (_, i) => i), { tail: "z" });
const held: any[] = [big, t];
console.log(held);

interface T7 extends Array<number> { a?: number; b?: string }
const t7: T7 = [1, 2];
const d7: any = t7;
d7.a = 5;
console.log(t7.a, t7, Object.keys(t7));
const f: T7 = [3];
Object.freeze(f);
const df: any = f;
try { df.b = "x"; } catch (e) { console.log((e as Error).message); }
console.log(f.b, f);
const s: T7 = [4];
Object.preventExtensions(s);
try { (s as any).a = 1; } catch (e) { console.log((e as Error).message); }
console.log(s, Object.isExtensible(s));
