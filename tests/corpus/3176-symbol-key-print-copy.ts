// An enumerable symbol-keyed member of an array prints after the elements
// and the string-keyed members, as `Symbol(desc): value` (Node 24 puts no
// brackets around it in a list), through the typed printer and the
// dynamic one. Object.keys and JSON leave it out; an object spread copies
// it, as CopyDataProperties does.
"use strict";
const HELD = Symbol("held layers");
const TAG = Symbol();
const b: string[] = ["world"];
Object.defineProperty(b, HELD, { value: 3, enumerable: true });
console.log(b);
const c: number[] = [1, 2];
Object.defineProperty(c, "k", { value: 2, enumerable: true });
Object.defineProperty(c, HELD, { value: 3, enumerable: true });
Object.defineProperty(c, TAG, { value: "t", enumerable: true });
Object.defineProperty(c, "hidden", { value: 0 });
console.log(c);
const empty: number[] = [];
Object.defineProperty(empty, HELD, { value: [1, 2], enumerable: true });
console.log(empty, empty.length);
const u: unknown = c;
const d: any = c;
console.log(u, d, { list: c }, [c, [empty]]);
console.log(Object.keys(c), JSON.stringify(c), [...c], c.slice());
console.log({ ...c }, { ...d });
// Node's structuredClone drops symbol keys: a value whose only member is
// symbol-keyed clones to its elements
const so: number[] = [7];
Object.defineProperty(so, HELD, { value: 1, enumerable: true });
const dso: any = so;
console.log(structuredClone(dso));
const quiet: string[] = ["q"];
Object.defineProperty(quiet, HELD, { value: 5 });
console.log(quiet, { ...quiet }, { quiet });
// a strict write or delete through a dynamic view of the read-only,
// non-configurable member throws Node's TypeError, which names the symbol
const dq: any = quiet;
try { dq[HELD] = 6; } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { delete dq[HELD]; } catch (e) { console.log((e as Error).name, (e as Error).message); }
console.log(dq[HELD]);
// a configurable named member deletes through the view; a frozen value's
// member refuses with the array as the receiver
Object.defineProperty(quiet, "cf", { value: 7, configurable: true, enumerable: true });
console.log(delete dq.cf, dq.cf, quiet, Object.keys(dq), delete dq.none);
const f: string[] = ["a"];
Object.defineProperty(f, HELD, { value: 1, configurable: true, enumerable: true, writable: true });
Object.freeze(f);
const df: any = f;
try { delete df[HELD]; } catch (e) { console.log((e as Error).name, (e as Error).message); }
console.log(f);
