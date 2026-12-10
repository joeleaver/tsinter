// Array-extending interfaces (PR 2): Object.defineProperty onto arrays and
// tuples in strict code. Node's defaults (not writable, not enumerable, not
// configurable), redefinition rules and TypeErrors; a hidden member stays
// out of printing, keys and for-in; a read-only one refuses a write.
"use strict";
interface T extends Array<number> { k: number; h?: string; w?: number }
const a = [1, 2];
const r = Object.defineProperty(a, "k", { value: 1 });
console.log(r === a, a, Object.keys(a), JSON.stringify(a), a.hasOwnProperty("k"));
const t = a as unknown as T;
console.log(t.k);
try { t.k = 2; } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
try { Object.defineProperty(a, "k", { value: 2 }); } catch (e) { console.log((e as Error).message); }
try { Object.defineProperty(a, "k", { value: 1, enumerable: true }); } catch (e) { console.log((e as Error).message); }
Object.defineProperty(a, "k", { value: 1 });
console.log("same value redefines", t.k);
Object.defineProperty(a, "w", { value: 10, writable: true });
t.w = 11;
console.log(t.w, a, Object.keys(a));

const b: number[] = [];
Object.defineProperty(b, "h", { value: "x", enumerable: true, writable: true, configurable: true });
console.log(b, Object.keys(b));
Object.defineProperty(b, "h", { value: "y", enumerable: false });
console.log(b, Object.keys(b), (b as unknown as T).h);
for (const key in b) console.log("in", key);

const c = Object.preventExtensions([3]);
try { Object.defineProperty(c, "z", { value: 1 }); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
const d = Object.freeze(Object.defineProperty([4], "w", { value: 1, enumerable: true, writable: true }));
try { Object.defineProperty(d, "w", { value: 2 }); } catch (e) { console.log((e as Error).message); }
try { Object.defineProperty(d, "q", { value: 2 }); } catch (e) { console.log((e as Error).message); }
console.log(Object.isFrozen(d), d);

const tup: [string, number] = ["s", 1];
const deep = { deep: [1, 2] };
Object.defineProperty(tup, "tag", { enumerable: true, value: deep });
console.log(tup);
for (const key in tup) console.log(key);
const named = tup as [string, number] & { readonly tag: { deep: number[] } };
console.log(named.tag === deep, named.tag.deep.length);

// a key known only at run time
function put(o: number[], key: string, v: number): void {
  Object.defineProperty(o, key, { enumerable: true, value: v });
}
const e: number[] = [7];
put(e, "first", 1);
put(e, "second", 2);
console.log(e, Object.keys(e));
