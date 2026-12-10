// Array-extending interfaces (PR 2) in sloppy code: a write to a member
// Object.defineProperty made read-only is skipped silently, as Node skips
// it; Object.defineProperty itself still throws (it always does). CommonJS
// (package.json here), so the code is sloppy.
interface T extends Array<number> { k: number; w?: number }
const a = [1, 2];
Object.defineProperty(a, "k", { value: 1, enumerable: true });
const t = a as unknown as T;
t.k = 5;
console.log(t.k, t);
Object.defineProperty(a, "w", { value: 2, writable: true });
t.w = 3;
console.log(t.w, t);
Object.freeze(a);
t.w = 4;
console.log(t.w);
try { Object.defineProperty(a, "z", { value: 1 }); } catch (e) { console.log((e as Error).message); }
