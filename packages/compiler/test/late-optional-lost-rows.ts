/* The rows of wasm-late-optional.test.ts that a lowering with the late field
 * known would answer as Node, and that do not get it: the proof
 * (record-order/held.ts) cannot show that it adds nothing else the program can
 * tell. Each is built as without the known field and prints what develop
 * prints, the key that holds undefined lost, on both lanes (SEMANTICS.md S091
 * (b), GH #1066). The proof is not to be widened for them. */
import type { Row } from "./two-lane-rows.js";

/** `passes`: how many fields each lowering is given, if not [0, 1]. */
export type Lost = Row & { stdout: string; passes?: number[] };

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
  // The program copies a record that may be missing, which notes a missing
  // key, and stores the parameter `k` in a field: its function is a value, so
  // the proof does not know what it is given, and it could note an explicit
  // undefined. In a program that has met both, an ask whether a key is missing
  // stops it (S119 (i)), so the new asks count.
  lost("missing-dict", `${S}${SHOW}${TRY}const m: Record<string, S> = {};
const put = (id: string, k: number) => { const old = m[id]!; m[id] = { ...old, k }; };
put("a", 1); show(m["a"]!); m["a"]!.first = undefined; put("a", 2); show(m["a"]!);
${LAST}`, "{ k: 1, first: undefined } k {\"k\":1}", "{ k: 2, first: undefined } k {\"k\":2}", "{ k: 9, first: undefined } k"),
  // Here every `k` is a number, but `this.items[id] = n` writes under a
  // computed key: beside a copy of a record that may be missing such a write
  // is taken for one that can note both.
  lost("missing-class-store", `${S}${SHOW}${TRY}class Store {
  private items: Record<string, S> = {};
  set(id: string, k: number): S { const old = this.items[id]!; const n: S = { ...old, k }; this.items[id] = n; return n; }
}
const s = new Store(); show(s.set("a", 1)); show(s.set("a", 2));
${LAST}`, "{ k: 1, first: undefined } k {\"k\":1}", "{ k: 2, first: undefined } k {\"k\":2}", "{ k: 9, first: undefined } k"),
  // As missing-dict, with a parameter written to a field (`x.k = n`). The
  // lowering with the field takes a second one, for the key order.
  { ...lost("flow-switch", `${S}const xs: S[] = [{ k: 1, first: undefined }];
const f = (n: number): string => { let x: S = xs[0]!; x.k = n; switch (x.k) { case 1: x = xs[5]!; case 2: return Object.keys({ ...x, k: 1 }).join(); default: x = xs[6]!; } return 'd' + Object.keys({ ...x, k: 1 }).join(); };
console.log(f(1), f(2), f(3));
for (const n of [9]) { const o: O = { k: n }; console.log(typeof o, o.k); }`, "k k dk", "object 9"), passes: [0, 1, 1] },
  // As missing-dict, with the variable of a loop over an `as const` list, whose values
  // the proof does not look at (`{ status, z: 1 }`).
  lost("settled-copy", `async function f(): Promise<string | undefined> { return undefined; }
async function main() {
  const rs = await Promise.allSettled([f()]);
  for (const r of rs) if (r.status === "fulfilled") { const c = { ...r, z: 1 }; console.log(c, Object.keys(c).join()); }
  for (const status of ["fulfilled"] as const) { const q: { status: "fulfilled"; value?: string; z: number } = { status, z: 1 }; console.log(q); }
}
main();`, "{ status: 'fulfilled', value: undefined, z: 1 } status,z", "{ status: 'fulfilled', value: undefined, z: 1 }"),
  // `in` at the top level reads the key order in the program's own code, not
  // in a helper: an array read at a new place, which can throw.
  lost("top-level", `${DOOR}const d: Door = { id: "a", lock: undefined }; console.log(d, "lock" in d);
${LAST_DOOR}`, "{ id: 'a', lock: undefined } false", "{ id: 'z', lock: undefined } id"),
  // The write to the frozen record asks for its level and its keys at one
  // place, and the known field changes which comes first.
  lost("frozen", `${DOOR}function f(d: Door) { Object.freeze(d); console.log(Object.isFrozen(d), d); try { d.lock = "x"; } catch (e) { console.log((e as Error).message); } }
f({ id: "a", lock: undefined });
${LAST_DOOR}`, "true { id: 'a', lock: undefined }", "Cannot add property lock, object is not extensible", "{ id: 'z', lock: undefined } id"),
];
