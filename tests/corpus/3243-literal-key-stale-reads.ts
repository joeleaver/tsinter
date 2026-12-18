// A key's TYPE is not its value (SEMANTICS.md S162). `stale` answers a
// string while its type says 'a' (a write through a looser alias of the
// array it reads), so every `m[k]` below must read the key it really holds:
// the field that key names, or undefined where the record has none.
const set = <T>(o: T[], v: T): void => { o[0] = v; };
const slot: "a"[] = ["a"];
const stale = (v: string): "a" => { set<string>(slot, v); return slot[0]!; };

const m = { a: 1, b: 2, c: 3 };
const kb = stale("b");
const kz = stale("zz");
const ka = stale("a");
const kc = stale("c");
console.log(m[kb], m[kz], m[stale("a")], m[stale("c")]);

// A parameter typed 'a' is only what callers promised.
const read = (r: { a: number; b: number; c: number }, k: "a"): number => r[k];
console.log(read(m, "a"), read(m, stale("c")));

// The key is evaluated once, after the receiver, as Node does.
let reads = 0;
const keys = { get k(): "a" { reads++; return stale("b"); } };
const rec = (): typeof m => { console.log("receiver"); return m; };
console.log(rec()[keys.k], reads);

// A union of literal keys: the last arm is tested too.
const pick = (k: "a" | "b"): number => m[k];
console.log(pick("a"), pick("b"), pick(stale("c")), pick(stale("q")));

// `in`, keyed calls, templates and destructuring read the real key.
const opt: { a: number; b?: number } = { a: 1 };
console.log(kb in m, kb in opt, kz in m, ka in opt);
const fns = { a: (): string => "fa", b: (): string => "fb" };
console.log(fns[kb](), fns[stale("a")]());
const pre = { "x-a": 10, "x-b": 20 };
console.log(pre[`x-${kb}`]);
const { [kb]: got, [kz]: none = -1 } = m;
console.log(got, none);
let into = 0;
({ [kc]: into } = m);
console.log(into);
for (const { [kb]: each } of [m, { a: 7, b: 8, c: 9 }]) console.log(each);

// A width copy the key never leaves stays right: the read is a plain read
// of the field the key names.
const full = { a: 1, b: 2 };
const narrow = (r: { a: number }, k: "a"): number => r[k];
console.log(narrow(full, "a"));
