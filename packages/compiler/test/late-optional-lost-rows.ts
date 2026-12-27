/* What the rows of wasm-late-optional.test.ts print that lose a key (GH #1066,
 * SEMANTICS.md S091 (b)): the answers of develop, on both lanes. In each, code
 * that took the field for a key of every record is compiled before the type
 * that makes it optional. Knowing the field from the start would cure them,
 * but such a lowering asks new questions and can stop where this one does not
 * (S119 (i)), and nothing yet shows of a program that it is safe
 * (record-order/late-rounds.ts), so none is lowered so. Whoever closes the
 * issue takes the row's answer out here; it then has to equal Node. */
import type { Row } from "./two-lane-rows.js";

export type Lost = Row & { stdout: string };

const S = `interface S { k: number; first: string | undefined }
interface O { k: number; first?: string }
`;
const SHOW = `const show = (n: S) => console.log(n, Object.keys(n).join(), JSON.stringify(n));\n`;
/** Unused; it is in the programs these rows were taken from. */
const TRY = `const attempt = (f: () => unknown) => { try { console.log(f()); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };\n`;
/** Meets the type with the `?` last. */
const LAST = `for (const k of [9]) { const o: O = { k }; console.log(o, Object.keys(o).join()); }`;
const DOOR = `interface Door { id: string; lock: string | undefined }
interface Saved { id: string; lock?: string }
`;
const LAST_DOOR = `for (const id of ["z"]) { const s: Saved = { id }; console.log(s, Object.keys(s).join()); }`;
const lost = (id: string, src: string, ...lines: string[]): Lost => ({ id, src: `${src}\nexport {};`, stdout: lines.join("\n") + "\n" });

export const LOST: Lost[] = [
  // Each has something that a lowering with the field known could disturb.
  // The copy of a record that may be missing: a missing key.
  lost("missing-dict", `${S}${SHOW}${TRY}const m: Record<string, S> = {};
const put = (id: string, k: number) => { const old = m[id]!; m[id] = { ...old, k }; };
put("a", 1); show(m["a"]!); m["a"]!.first = undefined; put("a", 2); show(m["a"]!);
${LAST}`, "{ k: 1, first: undefined } k {\"k\":1}", "{ k: 2, first: undefined } k {\"k\":2}", "{ k: 9, first: undefined } k"),
  lost("missing-class-store", `${S}${SHOW}${TRY}class Store {
  private items: Record<string, S> = {};
  set(id: string, k: number): S { const old = this.items[id]!; const n: S = { ...old, k }; this.items[id] = n; return n; }
}
const s = new Store(); show(s.set("a", 1)); show(s.set("a", 2));
${LAST}`, "{ k: 1, first: undefined } k {\"k\":1}", "{ k: 2, first: undefined } k {\"k\":2}", "{ k: 9, first: undefined } k"),
  lost("flow-switch", `${S}const xs: S[] = [{ k: 1, first: undefined }];
const f = (n: number): string => { let x: S = xs[0]!; x.k = n; switch (x.k) { case 1: x = xs[5]!; case 2: return Object.keys({ ...x, k: 1 }).join(); default: x = xs[6]!; } return 'd' + Object.keys({ ...x, k: 1 }).join(); };
console.log(f(1), f(2), f(3));
for (const n of [9]) { const o: O = { k: n }; console.log(typeof o, o.k); }`, "k k dk", "object 9"),
  lost("settled-copy", `async function f(): Promise<string | undefined> { return undefined; }
async function main() {
  const rs = await Promise.allSettled([f()]);
  for (const r of rs) if (r.status === "fulfilled") { const c = { ...r, z: 1 }; console.log(c, Object.keys(c).join()); }
  for (const status of ["fulfilled"] as const) { const q: { status: "fulfilled"; value?: string; z: number } = { status, z: 1 }; console.log(q); }
}
main();`, "{ status: 'fulfilled', value: undefined, z: 1 } status,z", "{ status: 'fulfilled', value: undefined, z: 1 }"),
  // `in` in the program's own code, which reads the key order there.
  lost("top-level", `${DOOR}const d: Door = { id: "a", lock: undefined }; console.log(d, "lock" in d);
${LAST_DOOR}`, "{ id: 'a', lock: undefined } false", "{ id: 'z', lock: undefined } id"),
  // A write that asks for the record's level and its keys at one place.
  lost("frozen", `${DOOR}function f(d: Door) { Object.freeze(d); console.log(Object.isFrozen(d), d); try { d.lock = "x"; } catch (e) { console.log((e as Error).message); } }
f({ id: "a", lock: undefined });
${LAST_DOOR}`, "true { id: 'a', lock: undefined }", "Cannot add property lock, object is not extensible", "{ id: 'z', lock: undefined } id"),
];

/** The answers of the rows that stand elsewhere, by id. */
export const AS_DEVELOP: ReadonlyMap<string, string> = new Map([
  ["arms", "{ a: 1, b: 2 } { id: 'a', lock: undefined }\n{ a: 3 }\n{ id: 'z', lock: undefined } id\n"],
  ["array", "[ { id: 'a', lock: undefined }, { id: 'b', lock: 'x' } ]\n{ id: 'z', lock: undefined } id\n"],
  ["assign", "{ id: 'a', lock: 'x' } id,lock\n{ id: 'z', lock: undefined } id\n"],
  ["async", "{ id: 'z', lock: undefined } id\n{ id: 'a', lock: undefined } id\n"],
  ["callback", "{ id: 'a', lock: undefined } id\n{ id: 'b', lock: undefined } id\n{ id: 'z', lock: undefined } id\n"],
  ["deep-types", "true false k\n{ k: 9 }\n"],
  ["flow-alias", "kk kk\nobject 9\n"],
  ["flow-async-throws", "k k\nobject 9\nc\n"],
  ["flow-boxed", "kk\nobject 9\n"],
  ["flow-break", "{\"k\":5}k {\"k\":5}k\nobject 9\n"],
  ["flow-catch", "k ck\nobject 9\n"],
  ["flow-chain", "1k undefinedk\nobject 9\n"],
  ["flow-continue", "k;k; 0\nobject 9\n"],
  ["flow-dowhile", "k;k;\nobject 9\n"],
  ["flow-finally", "k\nk\nk r\nobject 9\n"],
  ["flow-forof", "1k;2k;\nobject 9\n"],
  ["flow-label", "k k\nobject 9\n"],
  ["flow-label-loop", "k k\nobject 9\n"],
  ["flow-param", "k k\nobject 9\n"],
  ["flow-recursion", "k k k\nobject 9\n"],
  ["flow-short", "truek falsek\nobject 9\n"],
  ["flow-short2", "yk yk\nobject 9\n"],
  ["flow-try", "k k\nobject 9\n"],
  ["literal", "{ id: 'a' } id\n"],
  ["loop", "{ id: 'a', lock: undefined } id\n{ id: 'z', lock: undefined } id\n"],
  ["map-value", "Map(1) { 'a' => { id: 'a', lock: undefined } }\n{ id: 'z', lock: undefined } id\n"],
  ["missing-array", "{ k: 7, first: undefined } k {\"k\":7}\n{ k: 7, first: undefined } k {\"k\":7}\n{ k: 9, first: undefined } k\n"],
  ["missing-assign", "{ k: 1, first: 't' } k,first {\"k\":1,\"first\":\"t\"}\n{ k: 1, first: 't' } k,first {\"k\":1,\"first\":\"t\"}\n{ k: 5, first: 't' } k,first {\"k\":5,\"first\":\"t\"}\n{ k: 5, first: 't' } k,first {\"k\":5,\"first\":\"t\"}\n{ k: 9, first: undefined } k\n"],
  ["missing-deep-equal", "false false true\ntrue false\n{ k: 9, first: undefined } k\n"],
  ["missing-find", "{ k: 7, first: undefined } k {\"k\":7}\n{ k: 7, first: undefined } k {\"k\":7}\n{ k: 9, first: undefined } k\n"],
  ["missing-map", "{ k: 7, first: undefined } k {\"k\":7}\n{ k: 7, first: undefined } k {\"k\":7}\n{ k: 9, first: undefined } k\n"],
  ["nested", "{ i: { a: 1, b: undefined }, j: undefined }\n{ i: { a: 9, b: undefined }, j: undefined }\n"],
  ["only-undefined", "{ k: 1 } k\n{ k: 9 }\n"],
  ["order", "{ id: 'a', lock: undefined } { id: 'b', lock: 'l' } {\"id\":\"b\",\"lock\":\"l\"}\n{ id: 'z', lock: undefined } id\n"],
  ["possible", "{ id: 'a', lock: undefined } { id: 'x', lock: 'x' }\n{ id: 'z', lock: undefined } id\n"],
  ["recursive", "{ v: 2, next: { v: 1, next: { v: 0, next: undefined } } } v\n{ v: 9, next: undefined }\n"],
  ["rest", "{ id: 'a' } id\n"],
  ["settled-inner", "[ { status: 'fulfilled', value: { k: 1, first: undefined } } ]\n{ k: 2, first: undefined }\n"],
  ["single-key", "{ first: undefined } 0\n{ first: undefined }\n"],
  ["spread", "{ id: 'a' } id\n"],
  ["static-field", "{ id: 'a', lock: undefined } id\n{ id: 'z', lock: undefined } id\n"],
  ["tuple-element", "[ 1, { a: 1, b: undefined } ]\n{ a: 9, b: undefined }\n"],
  ["two-types", "{ k: 1, u: undefined, v: 'x' } { k: 2, u: 'y', v: undefined }\n{ k: 1, u: undefined, v: undefined }\n{ k: 1, u: undefined, v: undefined }\n"],
  ["union-arm", "{ t: 'a', first: undefined } { t: 'b', n: 1 }\n{ t: 'a', first: undefined }\n"],
  ["write", "{ id: 'a' } id\n"],
  ["yielded", "{ k: 1, first: undefined } k\n{ k: 2, first: undefined }\n"],
]);
