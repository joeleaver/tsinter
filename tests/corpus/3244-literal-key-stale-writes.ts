// A key's TYPE is not its value (SEMANTICS.md S162): writes, computed
// property names and class member names use the key the program really
// holds. `stale` answers a string while its type says 'a'.
const set = <T>(o: T[], v: T): void => { o[0] = v; };
const slot: "a"[] = ["a"];
const stale = (v: string): "a" => { set<string>(slot, v); return slot[0]!; };

// A keyed write stores into the field the key names; the receiver, the key
// and the value evaluate once each, in that order.
const m = { a: 1, b: 2, s: "x" };
const kb = stale("b");
m[kb] = 5;
console.log(m);
const rec = (): typeof m => { console.log("receiver"); return m; };
const key = (): "a" => { console.log("key"); return stale("b"); };
const val = (): number => { console.log("value"); return 9; };
rec()[key()] = val();
console.log(m);

// A union-typed key's last arm is tested too.
const put = (k: "a" | "b", v: number): void => { m[k] = v; };
put(stale("b"), 11);
put("a", 12);
console.log(m);

// An index signature takes the key as it is.
const bag: Record<string, number> = {};
bag[kb] = 1;
bag[stale("q")] = 2;
console.log(bag);

// A computed property name: the field the key really names, where the
// literal's type has a place for it.
type O = { a?: number; b?: number; c: number };
let made = 0;
const v = (): number => { made++; return 5; };
const o: O = { [kb]: v(), c: 2 };
console.log(o, made, Object.keys(o), JSON.stringify(o));
const ka = stale("a");
const o2: O = { [ka]: v(), c: 3 };
console.log(o2, made);
const r: Record<string, number> = { [kb]: 1, x: 2 };
const ky = stale("y");
r[ky] = 3;
console.log(r);

// A class member name that holds its constant builds the class as before.
const q = stale("a");
class C { [q](): number { return 4; } }
console.log(new C().a());
