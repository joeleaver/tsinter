/* GH #937: every use of an empty slot (a `let x!: T` without a value, a
 * read past an array's end) as a receiver, operand, iterable, constructor,
 * callee or library argument throws Node's error with Node's message, and
 * the program goes on; optional chains answer undefined. */
import { type Row, rowsAsNode } from "./gh937-rows.js";

const PRELUDE = `import { EventEmitter } from "node:events";
class C { v = 1; constructor(n?: number) { if (n !== undefined) this.v = n; } m(n?: number): number { return this.v + (n ?? 0); } get g(): number { return this.v; } static st = 4; static sm(): number { return 5; } }
class MyErr extends Error { code = 1; hi(): string { return "hi"; } }
const ok = {}; const two = [0, 1]; function* gen(): Generator<number> { yield 1; yield 2; }
const log = (s: string): string => { console.log("arg", s); return s; };
const f3 = (...a: string[]): number => a.length; const f3n = (...a: number[]): number => a.length;
const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name + ": " + e.message); else console.log("threw", e); };`;

/** Each kind: its type, a value, and its uses of `x` ("FOR" marks a
 * statement; the rest are expressions, printed). */
const KINDS: readonly (readonly [string, string, string, readonly string[]])[] = [
  ['regexp', 'RegExp', '/a/', [
    'x.test("zz")', 'x.exec("zz")', 'x.source', 'x.flags', 'x.global', 'x.lastIndex', 'x.lastIndex=1', 'x.test(log("a"))', '"sa".replace(x,"-")',
    '"sa".replace(x,()=>"-")', '"sa".replaceAll(x,"-")', '"sa".match(x)', '[..."sa".matchAll(x)].length', '"sa".search(x)', '"sa".split(x)',
    'x?.test("a")', 'x?.source',
  ]],
  ['map', 'Map<string, number>', 'new Map([["a", 1]])', [
    'x.get("a")', 'x.get(log("a"))', 'x.has("a")', 'x.set("a",2)', 'x.set(log("a"),2)', 'x.delete("a")', 'x.clear()', 'x.size',
    'x.forEach((v,k)=>console.log(k,v))', '[...x.keys()]', '[...x.values()]', '[...x.entries()].length', 'Array.from(x.keys())', 'x?.get("a")',
    'x?.size', 'new Set(x.keys()).size', 'x.get("a")!+1', 'FOR for (const e of x) console.log(e[0])', 'FOR for (const [k,v] of x) console.log(k,v)',
    'FOR for (const k of x.keys()) console.log(k)', 'FOR for (const v of x.values()) console.log(v)',
    'FOR for (const [k,v] of x.entries()) console.log(k,v)',
  ]],
  ['set', 'Set<number>', 'new Set([1])', [
    'x.has(1)', 'x.has(+log("1"))', 'x.add(2)', 'x.add(2).size', 'x.delete(1)', 'x.clear()', 'x.size', 'x.forEach((v)=>console.log(v))', '[...x]',
    'new Set(x).size', 'new Set([...x, 3]).size', 'Array.from(x)', 'f3n(...x)', 'x?.has(1)', 'x?.size', 'x.union(new Set([2])).size',
    'new Set([2]).union(x).size', 'x.isSubsetOf(new Set([2]))', 'new Set([2]).isSubsetOf(x)', 'FOR for (const e of x) console.log(e)',
    'FOR for (const e of x.values()) console.log(e)', 'FOR const y = [0]; y.push(...x); console.log(y)',
  ]],
  ['weakmap', 'WeakMap<object, number>', 'new WeakMap()', [
    'x.get(ok)', 'x.has(ok)', 'x.set(ok,2)', 'x.delete(ok)', 'x?.has(ok)',
  ]],
  ['weakset', 'WeakSet<object>', 'new WeakSet()', [
    'x.has(ok)', 'x.add(ok)', 'x.delete(ok)', 'x?.has(ok)',
  ]],
  ['error', 'Error', 'new Error("m")', [
    'x.message', 'x.name', 'x.toString()', 'x.message="q"', 'x.name="q"', 'x?.message', 'x instanceof Error', 'x.message.length',
    'FOR const { message } = x; console.log(message)', 'FOR const { message, name } = x; console.log(message, name)', 'FOR throw x',
  ]],
  ['error class', 'MyErr', 'new MyErr("m")', [
    'x.message', 'x.code', 'x.code=3', 'x.hi()', 'x?.code', 'x instanceof MyErr',
  ]],
  ['generator', 'Generator<number>', 'gen()', [
    'x.next().value', 'x.next().done', 'x.throw(new Error("q"))', '[...x]', 'x?.next().value', 'FOR for (const e of x) console.log(e)',
    'FOR for (const q of (function*(){ yield* x })()) console.log(q)',
  ]],
  ['buffer', 'Buffer', 'Buffer.from("ab")', [
    'x.length', 'x.toString()', 'x.toString("hex")', 'x[0]', 'x[0]=1', 'x.subarray(1).length', 'x.slice(1).length', 'x.equals(Buffer.from("ab"))',
    'Buffer.from("ab").equals(x)', 'Buffer.concat([x]).length', 'Buffer.concat([Buffer.from("a"), x]).length', 'Buffer.compare(x, Buffer.from("a"))',
    'Buffer.compare(Buffer.from("a"), x)', 'x.compare(Buffer.from("a"))', 'x.indexOf("b")', 'x.includes("b")', 'x.readUInt8(0)', 'x.writeUInt8(1,0)',
    'x.fill(0).length', 'x.copy(Buffer.alloc(2))', 'Buffer.from("ab").copy(x)', 'Buffer.from(x).length', 'new Uint8Array(x).length', '[...x]',
    'Array.from(x)', 'Buffer.byteLength(x)', 'x?.length', 'x.byteLength', 'new TextDecoder().decode(x)', 'x.write("a")',
    'x.swap16().length', 'x instanceof Uint8Array', 'FOR for (const e of x) console.log(e)', 'FOR const [p] = x; console.log(p)', 'x[0]++', 'x[0]+=2',
    'x.join("-")', 'x.set([1])', 'Buffer.alloc(2).set(x)',
  ]],
  ['bytes', 'Uint8Array', 'new Uint8Array([1,2])', [
    'x.length', 'x[0]', 'x[0]=1', 'x[+log("0")]', 'x[0]=+log("1")', 'x.subarray(1).length', 'x.slice(1).length', 'x.set([1])',
    'new Uint8Array(3).set(x)', 'x.join("-")', 'x.sort().length', '[...x]', 'Array.from(x)', 'new Uint8Array(x).length', 'x?.length', 'x.byteLength',
    'x.buffer.byteLength', 'FOR for (const e of x) console.log(e)', 'FOR for (let j=0;j<x.length;j++) console.log(x[j])', 'x[0]++', 'x[0]+=2',
    'Buffer.from(x).length', 'new TextDecoder().decode(x).length',
  ]],
  ['floats', 'Float64Array', 'new Float64Array([1,2])', [
    'x.length', 'x[0]', 'x[0]=1', 'x[0]+=1', 'x.subarray(1).length', 'x.slice(1).length', 'x.fill(0).length', 'x.set([1])', '[...x]', 'Array.from(x)',
    'new Float64Array(x).length', 'x.byteLength', 'x?.length', 'FOR for (const e of x) console.log(e)',
  ]],
  ['arraybuffer', 'ArrayBuffer', 'new ArrayBuffer(2)', [
    'x.byteLength', 'x.slice(1).byteLength', 'new Uint8Array(x).length', 'new DataView(x).byteLength', 'Buffer.from(x).length', 'x?.byteLength',
    'x instanceof ArrayBuffer', 'new Uint8Array(x,0,1).length', 'new Float64Array(x).length',
  ]],
  ['dataview', 'DataView', 'new DataView(new ArrayBuffer(2))', [
    'x.byteLength', 'x.getUint8(0)', 'x.setUint8(0,1)', 'x.getInt16(0)', 'x.byteOffset', 'x?.byteLength',
  ]],
  ['url', 'URL', 'new URL("http://h/p?q=1")', [
    'x.href', 'x.pathname', 'x.host', 'x.search', 'x.searchParams.get("q")', 'x.toString()', 'x?.href', 'new URL("/a", x).href',
  ]],
  ['searchparams', 'URLSearchParams', 'new URLSearchParams("a=1")', [
    'x.get("a")', 'x.has("a")', 'x.set("a","2")', 'x.append("a","2")', 'x.toString()', 'FOR for (const [k,v] of x) console.log(k,v)',
  ]],
  ['dictionary', 'Record<string, number>', '{ a: 1 }', [
    'x.a', 'x["a"]', 'x[log("a")]', 'x.a=2', 'x[log("a")]=2', 'x[log("a")]++', 'Object.keys(x)', 'Object.values(x)', 'Object.entries(x).length',
    '{...x}', 'x?.a', 'Object.assign({}, x)', 'FOR for (const k in x) console.log(k)', 'x.hasOwnProperty("a")', 'Object.hasOwn(x,"a")',
  ]],
  ['symbol', 'symbol', 'Symbol("q")', [
    'x.description', 'x.toString()', 'x?.description',
  ]],
  ['class value', 'typeof C', 'C', [
    'new x().v', 'new x(+log("1")).v', 'x.name',
  ]],
  ['constructor', 'new (n?: number) => C', 'C', [
    'new x().v', 'new x(+log("1")).v',
  ]],
  ['instance', 'C', 'new C()', [
    'x.v', 'x.m()', 'x.m(+log("1"))', 'x.v=2', 'x.v++', 'x?.v', 'x.g', 'x instanceof C', 'FOR const { v } = x; console.log(v)',
  ]],
  ['bigint', 'bigint', '5n', [
    'x+1n', '1n+x', 'x-1n', 'x*2n', 'x/2n', 'x%2n', 'x**2n', 'x&1n', 'x|1n', 'x^1n', 'x<<1n', 'x>>1n', 'x+BigInt(log("1"))', 'x.toString()',
    'x.toString(16)', 'Number(x)', 'BigInt(x)', 'BigInt.asIntN(8,x)', 'BigInt.asUintN(8,x)', 'x===5n', 'x>1n', 'FOR x+=1n; console.log(x)',
    'FOR x*=2n; console.log(x)', 'parseInt(String(x))', 'Number(x)+1', 'BigInt(String(x))',
  ]],
  ['function', '(n: number) => number', '(n: number): number => n', [
    'x(1)', 'x(+log("1"))', 'x?.(1)', '[1].map(x)',
  ]],
  ['array', 'number[]', '[1]', [
    'x.length', 'x[0]', 'x.push(1)', 'x[0]=1', '[...x]', 'Math.max(...x)', 'new Set(x).size', 'Array.from(x)', 'x.map((v)=>v)',
    'new Uint8Array(x).length', 'Buffer.from(x).length', 'x.concat([1])', '[1].concat(x)', 'new Map(x.map((v):[number,number]=>[v,v])).size',
    'FOR const [p]=x; console.log(p)', 'FOR for (const e of x) console.log(e)', 'FOR for (const [i,e] of x.entries()) console.log(i,e)',
  ]],
  ['pairs', '[string, number][]', '[["a",1]]', [
    'new Map(x).size', 'Object.fromEntries(x)', 'x[0]![1]',
  ]],
  ['buffer list', 'Buffer[]', '[Buffer.from("a")]', [
    'Buffer.concat(x).length',
  ]],
  ['string', 'string', '"ab"', [
    'x.length', 'x.toUpperCase()', '[...x]', 'new Set(x).size', 'Array.from(x)', 'x.replace(/a/,"b")', 'x.split("")',
    'FOR for (const c of x) console.log(c)', 'Buffer.from(x).length',
  ]],
  ['emitter', 'EventEmitter', 'new EventEmitter()', [
    'x.emit("a")', 'x.listenerCount("a")', 'x?.emit("a")',
  ]],
];

/** Kinds arrays cannot hold yet. */
const NO_ARRAY = new Set(["map", "set", "weakmap", "weakset", "generator", "url", "searchparams"]);

/** A use with a value in turn 0 and none in turn 1, once with none, and of
 * an array's missing element. */
function useOf(kind: string, type: string, value: string, use: string, n: number): string {
  const run = (x: string): string => {
    const stmt = use.startsWith("FOR ") ? `${use.slice(4)};` : `const r = ${use}; console.log("ok", r);`;
    return `try { ${stmt.replace(/\bx\b(?=[^"]*(?:"[^"]*"[^"]*)*$)/g, x)} } catch (e) { bad(e); }`;
  };
  const writes = /^FOR (\+\+|--)?x(\+\+|--|[^\w=]*=)/.test(use);
  return `function u${n}(): void { for (const i of two) { let x!: ${type}; if (i === 0) x = (${value}); ${run("x")} } }
function v${n}(): void { let x!: ${type}; if (two.length > 5) x = (${value}); ${run("x")} }
function w${n}(): void { ${NO_ARRAY.has(kind) || writes ? "" : `const a: (${type})[] = [(${value})]; ${run("a[9]! ")}`} }
console.log(${n}); u${n}(); v${n}(); w${n}();`;
}

const PROGRAMS: readonly (readonly [string, string])[] = [
  ["global: file-scope `let` and `var`", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
let m!: Map<string, number>; let s!: Set<number>; let re!: RegExp; let b!: Buffer; let g!: bigint; let u!: URL; let er!: Error; let rec!: Record<string, number>;
var vm: Map<string, number>; var vb: bigint;
const t = (f: () => unknown): void => { try { console.log("ok", f()); } catch (e) { bad(e); } };
const all = (): void => { t(() => m.size); t(() => m.get("a")); t(() => s.has(1)); t(() => re.test("a")); t(() => b.length); t(() => b[0]); t(() => g + 1n); t(() => u.href); t(() => er.message); t(() => rec.a); t(() => rec["b"]); t(() => vm.size); t(() => vb * 2n); t(() => [...s].length); t(() => "abundefined".replace(re, "-")); };
all();
m = new Map([["a", 1]]); s = new Set([1]); re = /a/; b = Buffer.from("ab"); g = 5n; u = new URL("http://a/b"); er = new Error("m"); rec = { a: 1, b: 2 }; vm = new Map(); vb = 3n;
all();
export {};`],
  ["async: held across an `await`", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 1));
async function f(n: number): Promise<void> {
  for (let i = 0; i < 3; i++) {
    let m!: Map<string, number>; let g!: bigint; let re!: RegExp; let b!: Buffer;
    if (i === n) { m = new Map([["k", i]]); g = 7n; re = /q/g; b = Buffer.from("zz"); }
    await tick();
    try { console.log(i, m.size); } catch (e) { bad(e); }
    try { console.log(i, g + BigInt(await Promise.resolve(2))); } catch (e) { bad(e); }
    try { console.log(i, re.test(await Promise.resolve("q"))); } catch (e) { bad(e); }
    try { console.log(i, b[await Promise.resolve(1)]); } catch (e) { bad(e); }
    try { b[0] = await Promise.resolve(3); console.log(b[0]); } catch (e) { bad(e); }
    try { for (const [k, v] of m) { await tick(); console.log(k, v); } } catch (e) { bad(e); }
  }
}
await f(0); await f(1);
export {};`],
  ["closure: read by closures and a generator", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
const fs: (() => void)[] = [];
for (let i = 0; i < 3; i++) {
  let m!: Map<string, number>; let g!: bigint; let s!: Set<number>;
  if (i === 1) { m = new Map([["k", i]]); g = 7n; s = new Set([4]); }
  fs.push(() => { try { console.log(m.get("k")); } catch (e) { bad(e); } try { console.log(g * 2n); } catch (e) { bad(e); } try { console.log([...s]); } catch (e) { bad(e); } });
  if (i === 2) fs.push(() => { m = new Map(); g = 1n; s = new Set(); });
}
for (const f of fs) f();
fs[2]!();
[1, 2].forEach((n) => { let m!: Set<number>; if (n === 1) m = new Set([n]); try { console.log(m.has(1)); } catch (e) { bad(e); } });
function* gen(): Generator<number> { for (const i of [0, 1]) { let s!: Set<number>; if (i === 0) s = new Set([5]); yield i; try { yield s.size; } catch (e) { bad(e); } } }
for (const v of gen()) console.log(v);
export {};`],
  ["chain: optional chains, truth and defaults", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
interface Box { m: Map<string, Set<number>>; b?: Buffer }
for (const i of [0, 1]) {
  let m!: Map<string, Set<number>>; let bx!: Box; let g!: bigint; let re!: RegExp;
  if (i === 0) { m = new Map([["a", new Set([1])]]); bx = { m, b: Buffer.from("x") }; g = 3n; re = /b/; }
  console.log(m?.get("a")?.size, m?.get("zz")?.size, bx?.m.get("a")?.has(1), bx?.b?.length, re?.source.length, m?.size);
  console.log(m ? "has" : "empty", g ? "g" : "no g", re === undefined, m == null);
  const mm = m ?? new Map<string, Set<number>>(); console.log(mm.size);
  if (m && m.size > 0) console.log("nonempty");
  m ??= new Map(); console.log(m.size);
  try { console.log(m.get("a")!.has(1)); } catch (e) { bad(e); }
}
export {};`],
  ["swallow: swallowed errors: Node goes on", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
class C { static st = 4; v = 1; }
for (const i of [0, 1]) {
  let re!: RegExp; let m!: Map<string, number>; let s!: Set<number>; let w!: WeakMap<C, number>; let er!: Error; let g!: Generator<number>; let b!: Buffer; let u8!: Uint8Array; let ab!: ArrayBuffer; let u!: URL; let rec!: Record<string, number>; let sy!: symbol; let K!: typeof C; let n!: bigint;
  const k = new C();
  if (i === 0) { re = /a/; m = new Map([["a", 1]]); s = new Set([1]); w = new WeakMap(); er = new Error("q"); g = (function* () { yield 1; })(); b = Buffer.from("ab"); u8 = new Uint8Array(3); ab = new ArrayBuffer(4); u = new URL("http://h/p"); rec = { a: 1 }; sy = Symbol("d"); K = C; n = 4n; }
  let hit = false; let c = 0;
  try { hit = re.test("zzz"); } catch {} try { c += m.size; } catch {} try { m.set("b", 1); } catch {} try { hit = s.has(4); } catch {} try { s.add(3); } catch {} try { w.set(k, 1); } catch {} try { c += er.message.length > 50 ? 1 : 0; } catch {} try { g.next(); } catch {}
  try { b[0] = 1; } catch {} try { u8.set([1]); } catch {} try { c += ab.byteLength > 50 ? 1 : 0; } catch {}  try { rec.b = 1; } catch {} try { rec["c"] = 2; } catch {} try { delete rec.a; } catch {} try { hit = sy.description === "q"; } catch {} try { new K(); } catch {} try { hit = n + 1n > 100n; } catch {} try { const q = [...s]; hit = q.length > 10; } catch {} try { for (const e of m) hit = e.length > 9; } catch {}
  try { m.size; } catch { console.log("stmt"); } try { void s.size; } catch { console.log("void"); } try { m.clear(); } catch {} try { re.lastIndex = 0; } catch {}
  console.log(hit, i === 0 ? c : -1);
}
console.log("end");
export {};`],
  ["records: records, tuples and dictionaries", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
interface P { a: number; b: string }
for (const i of [0, 1]) {
  let p!: P; let xs!: number[]; let t!: [number, string]; let d!: Record<string, number>; let ms!: Map<string, P>;
  if (i === 0) { p = { a: 1, b: "x" }; xs = [1, 2]; t = [1, "q"]; d = { z: 1 }; ms = new Map([["k", p]]); }
  try { console.log(JSON.stringify({ ...d })); } catch (e) { bad(e); }
  try { const { a, b } = p; console.log(a, b); } catch (e) { bad(e); }
  try { const [x, y] = t; console.log(x, y); } catch (e) { bad(e); }
  try { const [x] = xs; console.log(x); } catch (e) { bad(e); }
  try { console.log(Object.keys(d)); } catch (e) { bad(e); }
  try { d.q = 4; d["w"] = 5; console.log(d); } catch (e) { bad(e); }
  try { d.q++; d.q += 3; console.log(d.q); } catch (e) { bad(e); }
  try { for (const k in d) console.log(k); } catch (e) { bad(e); }
  try { console.log(ms.get("k")!.a); } catch (e) { bad(e); }
  try { console.log(JSON.stringify(d)); } catch (e) { bad(e); }
}
export {};`],
  ["holes: holes, missing keys and class fields", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
const b: bigint[] = [1n]; b[2] = 5n; for (const q of b) { try { console.log(q + 1n); } catch (e) { bad(e); } }
const d: Record<string, RegExp> = { a: /x/ }; try { console.log(d.a!.test("x"), d.b!.test("x")); } catch (e) { bad(e); }
const mm = new Map<string, Set<number>>([["a", new Set([1])]]); try { console.log(mm.get("a")!.size, mm.get("b")!.size); } catch (e) { bad(e); }
const bufs = [Buffer.from("a")]; try { console.log(Buffer.concat([bufs[0]!, bufs[4]!])); } catch (e) { bad(e); } try { console.log(Buffer.concat(bufs).toString()); } catch (e) { bad(e); }
class Base { constructor() { this.show(); } show(): void { console.log("base"); } }
class D extends Base { m = new Map<string, number>([["a", 1]]); override show(): void { try { console.log(this.m.size); } catch (e) { bad(e); } } }
const late = (): number => zz.size; try { console.log(late()); } catch (e) { console.log((e as Error).name, (e as Error).message); } const zz = new Set([1, 2]); console.log(late());
export {};`],
  ["promise: promises", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
const mk = (n: number): Promise<number> => new Promise((r) => setTimeout(() => r(n), 1));
async function ret(i: number): Promise<number> { let p!: Promise<number>; if (i === 0) p = mk(4); return p; }
for (const i of [0, 1, 2]) {
  let p!: Promise<number>; if (i === 0) p = mk(i + 10);
  await mk(0);
  console.log(i, await p, p === undefined);
  try { console.log(await p.then((v) => v + 1)); } catch (e) { bad(e); }
  try { console.log(await p.catch(() => 1)); } catch (e) { bad(e); }
  try { console.log(await p.finally(() => {})); } catch (e) { bad(e); }
  console.log(await Promise.all([p, mk(3)]), await Promise.race([p, mk(3)]));
  console.log(await ret(i));
  let q: Promise<number> | undefined; if (i === 1) q = mk(8); console.log(await q);
}
const fs: (() => Promise<number>)[] = [];
for (const i of [0, 1]) { let p!: Promise<number>; if (i === 0) p = mk(i); fs.push(() => p); fs.push(async () => p); fs.push(async () => await p); fs.push(() => p.then((x) => x)); }
for (const f of fs) { try { console.log(await f()); } catch (e) { bad(e); } }
let first!: Promise<number>; const early = async (): Promise<unknown> => { const v = await first; return v === undefined ? "undef" : v; };
console.log(await early()); first = mk(6); console.log(await early());
const once = async (): Promise<void> => { let z!: Promise<number>; const rd = (): Promise<number> => z; console.log(rd() === undefined, await rd()); z = mk(2); console.log(rd() === undefined, await rd()); };
await once();
export {};`],
  ["bytes: byte loops", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
const zero = [1].length - 1;
let sum = 0;
for (let r = 0; r < 3; r++) { let b!: Uint8Array; let f!: Float64Array; if (r < 2) { b = new Uint8Array(8); f = new Float64Array(8); } try { for (let i = 0; i < 8; i++) { b[i] = i * r; f[i] = b[i]! / 2; sum += b[i]! + f[i]!; } } catch (e) { bad(e); } try { for (let i = 7; i >= 0; i--) sum += f[i]!; } catch (e) { bad(e); } try { b[zero] += 2; b[zero]++; } catch (e) { bad(e); } }
console.log(sum);
export {};`],
  ["order: library arguments, and arguments before the test", `const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
import { createHash } from "node:crypto"; import { writeFileSync } from "node:fs";
class Q { static make(): Q { return new Q(); } v = 2; }
for (const i of [0, 1]) {
  let b!: Buffer; let re!: RegExp; let K!: typeof Q; let ee!: { f: () => number };
  if (i === 0) { b = Buffer.from("ab"); re = /a/; K = Q; ee = { f: () => 1 }; }
  try { console.log(createHash("sha256").update(b).digest("hex")); } catch (e) { bad(e); }
  try { if (i === 1) writeFileSync("w.tmp", b); console.log("wrote"); } catch (e) { bad(e); }
  try { console.log("abc".replace(re, (m) => m + m)); } catch (e) { bad(e); }
  try { console.log(K.make().v); } catch (e) { bad(e); }
  try { console.log(ee.f()); } catch (e) { bad(e); }
}
const log = (s: string): string => { console.log("arg", s); return s; };
const p = (re: RegExp, m: Map<string, number>, f: (s: string) => string, b: Buffer): void => {
  try { console.log(re.test(log("a"))); } catch (e) { bad(e); }
  try { console.log(m.get(log("b"))); } catch (e) { bad(e); }
  try { console.log(f(log("c"))); } catch (e) { bad(e); }
  try { console.log(Buffer.compare(b, Buffer.from(log("d")))); } catch (e) { bad(e); }
};
let re!: RegExp; let m!: Map<string, number>; let f!: (s: string) => string; let b!: Buffer;
if (log("q") === "z") { re = /a/; m = new Map(); f = log; b = Buffer.from("d"); }
p(re, m, f, b); p(/a/, new Map([["b", 1]]), log, Buffer.from("d"));`],
  ["library: writers of bytes", `import { StringDecoder } from "node:string_decoder"; import { writeFileSync } from "node:fs"; import { createHash } from "node:crypto";
const bad = (e: unknown): void => { if (e instanceof Error) console.log(e.name, e.message); };
for (const i of [0, 1]) {
  let b!: Buffer; let u!: Uint8Array;
  if (i === 0) { b = Buffer.from("ab"); u = b; }
  try { process.stdout.write(b); console.log("w"); } catch (e) { bad(e); }
  try { console.log(new StringDecoder("utf8").write(b)); } catch (e) { bad(e); }
  try { if (i === 1) writeFileSync("lib.tmp", u); console.log("wrote"); } catch (e) { bad(e); }
  try { console.log(createHash("sha256").update(u).digest("hex").length); } catch (e) { bad(e); }
}`],
];

const ROWS: readonly Row[] = [
  ...KINDS.map(([kind, type, value, uses], n) => ({
    id: `GH937-U${String(n + 1).padStart(2, "0")} ${kind}`,
    src: [PRELUDE, ...uses.map((use, i) => useOf(kind, type, value, use, i))].join("\n"),
  })),
  ...PROGRAMS.map(([title, src], n) => ({ id: `GH937-V${String(n + 1).padStart(2, "0")} ${title}`, src })),
];

rowsAsNode("GH #937: a use of an empty slot throws as Node does", ROWS);
