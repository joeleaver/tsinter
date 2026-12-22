/* The programs of wasm-gh937-loop-lets.test.ts (GH #937): a `let` without a
 * value in a loop body. */

/** One use of such a variable. `kept` is the output where it differs from
 * Node's: the variable keeps the previous turn's value (SEMANTICS.md S167). */
export interface Use {
  id: string;
  body: string;
  kept?: string;
}

export const DECLARATIONS = `type Item = { a: number; s?: string };
type R = { a: number };
class C { v: number; constructor(v: number) { this.v = v; } }
const two = [0, 1];
function count(list: (string | number)[]): number { return list === undefined ? -1 : list.length; }
function known(r: Record<string, unknown>): string { return r === undefined ? "none" : Object.keys(r).join(); }
function give(): number { console.log("given"); return 3; }
function length(s: string): number { return s === undefined ? -1 : s.length; }
function one(list: (string | number)[]): number { return 1; }
function same(s: string): string { return s; }
function caught(e: unknown): void { if (e instanceof Error) console.log(e.name + ": " + e.message); }`;

/** Uses off the safe list: the variable keeps today's behavior. */
export const OTHER_USES: readonly Use[] = [
  { id: "spread", body: `for (const i of two) { let prev!: Item; if (i === 0) prev = { a: 5 }; const next = { ...prev, b: i }; console.log(next.a, next.b); }`, kept: "5 0\n5 1\n" },
  { id: "union array", body: `for (const i of two) { let xs!: string[]; if (i === 0) xs = ["q"]; console.log(count(xs)); }`, kept: "1\n1\n" },
  { id: "record widening", body: `for (const i of two) { let r!: Record<string, number>; if (i === 0) r = { k: 1 }; console.log(known(r)); }`, kept: "k\nk\n" },
  { id: "lastIndexOf", body: `for (const i of two) { let s!: string; if (i === 0) s = "b"; console.log("abc".lastIndexOf(s)); }`, kept: "1\n1\n" },
  { id: "split", body: `for (const i of two) { let s!: string; if (i === 0) s = "b"; console.log("abc".split(s)); }`, kept: "[ 'a', 'c' ]\n[ 'a', 'c' ]\n" },
  { id: "split by a regex", body: `for (const i of two) { let re!: RegExp; if (i === 0) re = /b/; console.log("abc".split(re, 5)); }`, kept: "[ 'a', 'c' ]\n[ 'a', 'c' ]\n" },
  { id: "replace", body: `for (const i of two) { let s!: string; if (i === 0) s = "b"; console.log("abc".replace(s, "-"), "abc".replace("b", s)); }`, kept: "a-c abc\na-c abc\n" },
  { id: "sort in a try", body: `for (const i of two) { let xs!: number[]; if (i === 0) xs = [2, 1]; try { xs.sort(); console.log("sorted", i); } catch (e) { caught(e); } }`, kept: "sorted 0\nsorted 1\n" },
  { id: "Buffer.alloc", body: `for (const i of two) { let s!: string; if (i === 0) s = "q"; console.log(Buffer.alloc(2, s).toString("hex")); }`, kept: "7171\n7171\n" },
  { id: "URLSearchParams", body: `for (const i of two) { let s!: string; if (i === 0) s = "q=1"; console.log(new URLSearchParams(s).toString()); }`, kept: "q=1\nq=1\n" },
  { id: "Date", body: `for (const i of two) { let s!: string; if (i === 0) s = "2020-01-02T00:00:00Z"; console.log(new Date(s).getTime()); }`, kept: "1577923200000\n1577923200000\n" },
  { id: "push of a call", body: `for (const i of two) { let xs!: number[]; if (i === 0) xs = [1]; try { xs.push(give()); console.log("pushed", i); } catch (e) { caught(e); } }`, kept: "given\npushed 0\ngiven\npushed 1\n" },
  { id: "splice", body: `for (const i of two) { let xs!: number[]; if (i === 0) xs = [1, 2]; try { console.log(xs.splice(0, 1)); } catch (e) { caught(e); } }`, kept: "[ 1 ]\n[ 2 ]\n" },
  { id: "length write", body: `for (const i of two) { let xs!: number[]; if (i === 0) xs = [1]; try { xs.length = 0; console.log("emptied", i); } catch (e) { caught(e); } }`, kept: "emptied 0\nemptied 1\n" },
  { id: "argument", body: `for (const i of two) { let s!: string; if (i === 0) s = "abc"; console.log(length(s)); }`, kept: "3\n3\n" },
  { id: "?? null on a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; const y = x ?? null; console.log(y === null); }`, kept: "false\nfalse\n" },
  { id: "?? null on a Map", body: `for (const i of two) { let m!: Map<string, number>; if (i === 0) m = new Map(); const k = m ?? null; console.log(k === null); }`, kept: "false\nfalse\n" },
  { id: "then", body: `for (const i of two) { let p!: Promise<number>; if (i === 0) p = Promise.resolve(1); try { p.then(() => {}); console.log("then", i); } catch (e) { caught(e); } }`, kept: "then 0\nthen 1\n" },
  { id: "bigint arithmetic", body: `for (const i of two) { let n!: bigint; if (i === 0) n = 1n; try { console.log(n + 1n); } catch (e) { caught(e); } }`, kept: "2n\n2n\n" },
  { id: "copy", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; const t = s; console.log(t); }`, kept: "a\na\n" },
  { id: "result", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(same(s)); }`, kept: "a\na\n" },
  { id: "element", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log([s]); }`, kept: "[ 'a' ]\n[ 'a' ]\n" },
  { id: "field", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log({ s }); }`, kept: "{ s: 'a' }\n{ s: 'a' }\n" },
  { id: "string method", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; try { console.log(s.toUpperCase()); } catch (e) { caught(e); } }`, kept: "A\nA\n" },
  { id: "a safe use beside another", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(s, s === undefined); if (i === 0) console.log(s.length); }`, kept: "a false\n1\na false\n" },
  { id: "concatenated bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; console.log("x" + x); }`, kept: "x5\nx5\n" },
  { id: "symbol", body: `for (const i of two) { let y!: symbol; if (i === 0) y = Symbol("q"); console.log(y); }`, kept: "Symbol(q)\nSymbol(q)\n" },
  { id: "operand of && and ||", body: `for (const i of two) { let u!: R | string[]; if (i === 0) u = ["a"]; if (u && i < 5) console.log("and"); if (u || i > 5) console.log("or"); }`, kept: "and\nor\nand\nor\n" },
  { id: "class value, URL and ArrayBuffer", body: `for (const i of two) { let c!: typeof C; let u!: URL; let b!: ArrayBuffer; if (i === 0) { c = C; u = new URL("http://a/"); b = new ArrayBuffer(1); } console.log(c === undefined, u === undefined, b === undefined); }`, kept: "false false false\nfalse false false\n" },
  { id: "forEach callback", body: `two.forEach((i) => { let s!: string; if (i === 0) s = "a"; console.log(s); });`, kept: "a\na\n" },
  { id: "a branch the types rule out", body: `for (const i of two) { let o!: R; if (i === 0) o = { a: 1 }; if (!o) console.log("empty", typeof o); else console.log("full"); }`, kept: "full\nfull\n" },
  { id: "across the clauses of a switch", body: `for (const i of two) { switch (0 as number) { case 0: let s!: string; if (i === 0) s = "a"; console.log(s); case 1: console.log([s]); } }`, kept: "a\n[ 'a' ]\na\n[ 'a' ]\n" },
  { id: "formats of a string", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log("%j|%s|%d|%o", s, s, s, s); }`, kept: "\"a\"|a|NaN|'a'\n\"a\"|a|NaN|'a'\n" },
  { id: "%j of a union", body: `for (const i of two) { let u!: string | number; if (i === 0) u = "a"; console.log("%j", u); }`, kept: "\"a\"\n\"a\"\n" },
  { id: "%s of a union", body: `for (const i of two) { let u!: string | number; if (i === 0) u = "a"; console.log("%s", u); }`, kept: "a\na\n" },
  { id: "%d of a union", body: `for (const i of two) { let u!: string | number; if (i === 0) u = 4; console.log("%d", u); }`, kept: "4\n4\n" },
  { id: "%o of a union", body: `for (const i of two) { let u!: string | number; if (i === 0) u = "a"; console.log("%o", u); }`, kept: "'a'\n'a'\n" },
  { id: "%j of a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; try { console.log("%j", x); } catch (e) { caught(e); } }`, kept: "TypeError: Do not know how to serialize a BigInt\nTypeError: Do not know how to serialize a BigInt\n" },
  { id: "%s of a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; console.log("%s", x); }`, kept: "5n\n5n\n" },
  { id: "%d of a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; console.log("%d", x); }`, kept: "5n\n5n\n" },
  { id: "%o of a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; console.log("%o", x); }`, kept: "5n\n5n\n" },
  { id: "after a string variable", body: `const f = "%j"; for (const i of two) { let u!: string | number; if (i === 0) u = "a"; console.log(f, u); }`, kept: "\"a\"\n\"a\"\n" },
  { id: "after another such string", body: `for (let i = 0; i < 3; i++) { let s!: string; let t!: string; if (i === 0) t = "t"; if (i === 1) s = "%j"; console.log(s, t); }`, kept: "undefined t\n\"t\"\nundefined t\n" },
  { id: "a bigint after another such string", body: `for (const i of two) { let s!: string; let big!: bigint; if (i === 0) big = 5n; if (i === 1) s = "%j"; try { console.log(s, big); } catch (e) { caught(e); } }`, kept: "undefined 5n\nTypeError: Do not know how to serialize a BigInt\n" },
  { id: "after a number from an any", body: `const v: any = JSON.parse('"%j"'); for (const i of two) { let u!: string | number; if (i === 0) u = "a"; try { const n: number = v; console.log(n, u); } catch { console.log("stopped", i); } }`, kept: "stopped 0\nstopped 1\n" },
  { id: "after a cast, a narrowed union, an element and a call", body: `const w: string | number = JSON.parse("4") as string | number; for (const i of two) { let s!: string; let t!: string; let u!: string; let v!: string; if (i === 0) { s = "a"; t = "b"; u = "c"; v = "d"; } console.log(i as number, s); if (typeof w === "number") console.log(w, t); console.log(two[0], u); console.log(give(), v); }`, kept: "0 a\n4 b\n0 c\ngiven\n3 d\n1 a\n4 b\n0 c\ngiven\n3 d\n" },
  { id: "around an await", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(i, s); await null; console.log([s]); }`, kept: "0 a\n[ 'a' ]\n1 a\n[ 'a' ]\n" },
  { id: "around a yield", body: `function* g(): Generator<number> { for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(i, s); yield i; console.log([s]); } } for (const k of g()) console.log("got", k);`, kept: "0 a\ngot 0\n[ 'a' ]\n1 a\ngot 1\n[ 'a' ]\n" },
  { id: "compared with a string", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(s == "a", s != "a", s === "a", s !== "a"); }`, kept: "true false true false\ntrue false true false\n" },
  { id: "compared with a member of its union", body: `for (const i of two) { let u!: string | number; if (i === 0) u = "a"; console.log(u == "a", u != "a", u === "a", u !== "a"); }`, kept: "true false true false\ntrue false true false\n" },
  { id: "compared with a bigint", body: `for (const i of two) { let x!: bigint; if (i === 0) x = 5n; console.log(x == 5n, x != 5n, x === 5n, x !== 5n); }`, kept: "true false true false\ntrue false true false\n" },
  { id: "compared with an object", body: `const p: R = { a: 1 }; for (const i of two) { let o!: R; if (i === 0) o = p; console.log(o == p, o != p, o === p, o !== p); }`, kept: "true false true false\ntrue false true false\n" },
  { id: "a Generator", body: `function* g(): Generator<number> { yield 1; } for (const i of two) { let x!: Generator<number>; if (i === 0) x = g(); console.log(x === undefined); }`, kept: "false\nfalse\n" },
];

/** Uses on the safe list, and the shapes a declaration and a loop take: as
 * Node. A string unless the row says otherwise. */
export const SAFE_USES: readonly Use[] = [
  { id: "issue: string", body: `for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "a"; console.log(i, s); }` },
  { id: "issue: object", body: `for (let i = 0; i < 2; i++) { let o!: { a: number }; if (i === 0) o = { a: 1 }; console.log(i, o); }` },
  { id: "issue: union", body: `for (let i = 0; i < 2; i++) { let u: string | number; if (i === 0) u = "a"; console.log(i, u!); }` },
  { id: "issue: ??=", body: `for (let i = 0; i < 2; i++) { let s!: string; s ??= "n" + i; console.log(s); }` },
  { id: "every safe use together", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; console.log(s, s === undefined, undefined !== s, s == null, s === null, typeof s, !s, s ? 1 : 2, \`<\${s}>\`, String(s), "x" + s, s + "x", s ?? "d"); }` },
  { id: "filled later in the turn", body: `for (let i = 0; i < 3; i++) { let s!: string; if (i === 0) s = "a"; if (s === undefined) { s = "made" + i; console.log("made"); } console.log(s); }` },
  { id: "print formats", body: `for (const i of two) { let s!: string; if (i === 0) s = "%s!"; console.log(s, "z"); console.log("a", s, 1); console.log(\`b\`, s); }` },
  { id: "after a number or a boolean", body: `const r: R = { a: 7 }; for (const i of two) { const flag = i === 0; let s!: string; let u!: string | number; if (i === 0) { s = "a"; u = 3; } console.log(i, s); console.log(flag, s, u); console.log(r.a, u); console.log(-1, s); console.log(!flag, s); console.log(i + 1, s); console.log(i === 0, s); }` },
  { id: "first and again, full of formats", body: `for (const i of two) { let s!: string; let t!: string; if (i === 0) { s = "%s!"; t = "%j|%%|%d"; } console.log(s, s); console.log(t, t, t, "z"); }` },
  { id: "across the clauses of a switch", body: `for (const i of two) { switch (0 as number) { case 0: let s!: string; if (i === 0) s = "a"; case 1: console.log(i, s, typeof s); default: console.log(s === undefined); } }` },
  { id: "a clause after a nested switch", body: `for (const i of two) { switch (0 as number) { case 0: let s!: string; if (i === 0) s = "a"; switch (i) { case 0: let t!: string; case 1: console.log("inner", s); } default: console.log(s); } }` },
  { id: "around awaits", body: `for (const i of two) { let s!: string; let u!: R | string[]; if (i === 0) { s = "a"; u = ["x"]; } console.log(i, s, u); await null; console.log(s === undefined, u, \`<\${s}>\`); if (i === 0) s = "b"; await null; console.log(i, s, typeof u); }` },
  { id: "around yields", body: `function* g(): Generator<number> { for (const i of two) { let s!: string; let u!: string | number; if (i === 0) { s = "a"; u = 1; } console.log(i, s, u); yield i; console.log(s === undefined, u); if (i === 0) s = "b"; yield 5; console.log(i, s, typeof u); } } for (const k of g()) console.log("got", k);` },
  { id: "each comparison with null and undefined", body: `for (const i of two) { let s!: string; let u!: string | number; let n!: bigint; if (i === 0) { s = "a"; u = 1; n = 5n; } console.log(s == null, s != null, s === null, s !== null, s == undefined, s != undefined, s === undefined, s !== undefined); console.log(u == null, u != null, u === null, u !== null, u == undefined, u != undefined, u === undefined, u !== undefined); console.log(n == null, n != null, n === null, n !== null, n == undefined, n != undefined, n === undefined, n !== undefined); }` },
  { id: "while, do and for-in", body: `let k = 0; while (k < 2) { let s!: string; if (k === 0) s = "a"; console.log("while", s); k++; } k = 0; do { let s!: string; if (k === 0) s = "a"; console.log("do", s); k++; } while (k < 2); for (const x in { p: 1, q: 2 }) { let s!: string; if (x === "p") s = "a"; console.log("in", s); }` },
  { id: "switch, block and try", body: `for (const i of two) { switch (i) { default: let s!: string; if (i === 0) s = "a"; console.log("switch", s); } { let s!: string; if (i === 0) s = "b"; console.log("block", s); } try { let s!: string; if (i === 0) s = "c"; console.log("try", s); } finally { console.log("finally"); } }` },
  { id: "a jump to an outer loop", body: `outer: for (let i = 0; i < 3; i++) { let s!: string; for (;;) { if (i === 0) { s = "a"; continue outer; } break; } console.log(i, s); }` },
  { id: "a for initializer", body: `for (const j of two) for (let i = 0, p: string; i < 2; i++) { if (i === 0 && j === 0) p = "kept"; console.log(j, i, p!); }` },
  { id: "two variables of a name", body: `for (const i of two) { let s!: string; if (i === 0) s = "a"; { const s = "inner"; console.log(s.length); } console.log(s); }` },
  { id: "captured", body: `for (const i of two) { let s!: string; const f = (): string => s; if (i === 0) s = "a"; console.log(f(), s === undefined); }` },
  { id: "var and outer let keep theirs", body: `let o!: string; for (const i of two) { var v!: string; if (i === 0) { v = "v"; o = "o"; } console.log(v, o); }` },
  { id: "across an await", body: `for (const i of two) { let s!: string; await null; if (i === 0) s = "a"; await null; console.log(i, s); }` },
  { id: "assigned by a pattern", body: `for (const i of two) { let s!: string; if (i === 0) [s = "d"] = ["a"]; console.log(s); }` },
  { id: "in a generator", body: `function* g(): Generator<number> { for (const i of two) { let s!: string; if (i === 0) s = "a"; yield i; console.log(s); } } for (const k of g()) console.log(k);` },
];

/** Uses off the list whose answer is Node's with the previous turn's value
 * too, and which stop on an empty slot: the variable has to keep it. */
export const KEPT_USES: readonly Use[] = [
  { id: "spread", body: `for (const i of two) { switch (0 as number) { case 0: let prev!: Item; if (i === 0) prev = { a: 5 }; case 1: const next = { ...prev, b: i }; console.log(next.b); } }` },
  { id: "lastIndexOf", body: `for (const i of two) { switch (0 as number) { case 0: let s!: string; if (i === 0) s = "z"; case 1: console.log("abc".lastIndexOf(s)); } }` },
  { id: "sort in a try", body: `for (const i of two) { switch (0 as number) { case 0: let xs!: number[]; if (i === 0) xs = [2, 1]; case 1: try { xs.sort(); } catch {} console.log("sorted", i); } }` },
  { id: "a string array as a union array", body: `for (const i of two) { switch (0 as number) { case 0: let xs!: string[]; if (i === 0) xs = ["q"]; case 1: console.log(one(xs)); } }` },
  { id: "?? null on a bigint", body: `for (const i of two) { switch (0 as number) { case 0: let x!: bigint; if (i === 0) x = 5n; case 1: const y = x ?? null; console.log(i, typeof y === "string"); } }` },
  { id: "in a clause above, by a closure", body: `for (const i of two) { switch (i + 5) { case 1: const f = (): string => s.toUpperCase(); console.log(f()); default: let s!: string; if (i === 0) s = "a"; console.log(i, s); } }` },
  { id: "two clauses down, in a nested switch", body: `for (const i of two) { switch (0 as number) { case 0: let prev!: Item; if (i === 0) prev = { a: 5 }; case 1: console.log("between"); default: switch (i) { case 0: case 1: const next = { ...prev, b: i }; console.log(next.b); } } }` },
  { id: "in a for head", body: `for (const i of two) { for (let s!: string, j = 0; j < 1; j += 1 + 0 * "abc".lastIndexOf(s)) { if (i === 0) s = "z"; console.log(i, j); } }` },
  { id: "across an await", body: `for (const i of two) { switch (0 as number) { case 0: let prev!: Item; if (i === 0) prev = { a: 5 }; await null; case 1: const next = { ...prev, b: i }; console.log(next.b); } }` },
];

const SLOTS: readonly (readonly [string, string])[] = [
  ["string", `"a"`], [`"a" | "b"`, `"a"`], ["R", "{ a: 1 }"], ["Record<string, number>", "{ k: 1 }"], ["[string, number]", `["a", 1]`],
  ["C", "new C(1)"], ["Error", `new Error("m")`], ["number[]", "[1]"], ["readonly string[]", `["x"]`], ["Map<string, number>", `new Map([["k", 1]])`],
  ["Set<number>", "new Set([1])"], ["() => string", `() => "f"`], ["Promise<number>", "Promise.resolve(1)"], ["bigint", "5n"], ["RegExp", "/a/g"],
  ["Buffer", "Buffer.from([1, 2])"], ["Uint8Array", "new Uint8Array(2)"], ["string | number", `"a"`], ["string | null", "null"], ["R | string[]", `["x"]`],
  ["boolean | number", "false"], ["string | bigint", "5n"], ["string | (() => string)", `() => "g"`], ["string | number | null", "null"],
];
/** Uses a slot type has no lowering for, empty or not. */
const UNLOWERED: Readonly<Record<string, readonly string[]>> = {
  typeof: ["RegExp"],
  condition: ["() => string", "Promise<number>"],
  text: ["[string, number]", "C", "Map<string, number>", "Set<number>", "() => string", "Promise<number>", "RegExp", "Buffer", "Uint8Array", "string | (() => string)"],
  print: ["C", "Error", "() => string", "Promise<number>", "Uint8Array", "string | (() => string)"],
};

/** The safe uses on every slot type of the list. */
export const SLOT_USES: readonly Use[] = SLOTS.map(([type, value]) => {
  const has = (use: string): boolean => !(UNLOWERED[use] ?? []).includes(type);
  const turn = [
    `console.log(x === undefined, x !== undefined, x == null, x != null, x === null);`,
    has("typeof") ? `console.log(typeof x);` : "",
    has("condition") ? `if (!x) console.log("none"); console.log(x ? 1 : 2);` : "",
    has("text") ? `console.log(\`<\${x}>\`, String(x));` : "",
    has("text") && type !== "bigint" ? `console.log("x" + x);` : "",
    has("print") ? `console.log(x, i, x);` : "",
    `if (i === 2) x = ${value}; console.log(x === undefined);`,
  ];
  return { id: type, body: `for (let i = 0; i < 4; i++) { let x!: ${type}; if (i === 0) x = ${value}; ${turn.join(" ")} }` };
});

/** Programs of their own: the earlier reviews' (each matched Node before
 * GH #937 and has to go on doing so). */
export const WHOLE_PROGRAMS: readonly Use[] = [
  { id: "a1 a field read before its initializer", body: `class Base { constructor() { try { this.show(); } catch (e) { console.log("caught", (e as Error).name, (e as Error).message); } } show(): void {} }
class Settings extends Base { values: Record<string, number> = { a: 1 }; show(): void { console.log(Object.keys(this.values).join()); } }
new Settings().show();` },
  { id: "a2 a spread", body: `for (let i = 0; i < 2; i++) { let prev!: { a: number; s?: string }; if (i === 0) prev = { a: 5 }; const next = { ...prev, b: i }; console.log(next.b); }` },
  { id: "a3 a string array as a union array", body: `function n(xs: (string | number)[]): number { return 1; }
for (let i = 0; i < 2; i++) { let xs!: string[]; if (i === 0) xs = ["q"]; console.log(n(xs)); }` },
  { id: "a4 lastIndexOf", body: `for (let i = 0; i < 2; i++) { let s!: string; if (i === 0) s = "z"; console.log("abc".lastIndexOf(s)); }` },
  { id: "a5 sort in a try", body: `for (let i = 0; i < 2; i++) { let xs!: number[]; if (i === 0) xs = [2, 1]; try { xs.sort(); } catch {} console.log(i); }` },
  { id: "a6 ?? null on a bigint", body: `for (let i = 0; i < 2; i++) { let x!: bigint; if (i === 0) x = 5n; const y = x ?? null; console.log(i); }` },
  { id: "b1 types that hold undefined", body: `type P = { a: number };
for (let i = 0; i < 2; i++) { let u: string | undefined; if (i === 0) u = "z"; console.log("u", u); }
for (let i = 0; i < 2; i++) { let u: any; if (i === 0) u = "z"; console.log("any", u); }
for (let i = 0; i < 2; i++) { let u: P | undefined; if (i === 0) u = { a: 1 }; console.log("obj", u?.a); }
for (let i = 0; i < 2; i++) { let u: P | null | undefined; if (i === 0) u = { a: 1 }; console.log("nul", u); }
for (let i = 0; i < 2; i++) { let u: number | undefined; if (i === 0) u = 3; console.log("num", u); }
for (let i = 0; i < 2; i++) { let u: boolean | undefined; if (i === 0) u = true; console.log("bool", u); }
for (let i = 0; i < 2; i++) { let u: unknown; if (i === 0) u = 4; console.log("unk", u); }
for (let i = 0; i < 2; i++) { let u; if (i === 0) u = 4; console.log("infer", u); }
for (let i = 0; i < 2; i++) { let u: string | undefined; const f = () => u; if (i === 0) u = "c"; console.log("clo", f()); }
for (const k of ["a", "b"]) { var v: string | undefined; if (k === "a") v = k; console.log("var", v); }` },
];
