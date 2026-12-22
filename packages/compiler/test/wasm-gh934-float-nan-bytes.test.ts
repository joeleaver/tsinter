/* GH #934: a number slot holding undefined (an array read past the end)
 * stored the slot's own NaN bits in a Float64Array, a Float32Array or a
 * DataView, where Node writes the ordinary NaN. GH #939: so did arithmetic
 * on it that reached the store as an any value or through one.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh934-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
}

const ROWS: Row[] = [
  {
    id: "GH934-01 every store of an empty slot in a float array, a DataView or a Buffer",
    src: `const ns: number[] = [0];
function show(label: string, a: Float64Array | Float32Array): void {
  console.log(label, Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).join("."));
}
const f = new Float64Array(1); f[0] = ns[5]!; show("set64", f);
const g = new Float32Array(1); g[0] = ns[5]!; show("set32", g);
const c = new Float64Array(1); c[0] += ns[5]!; show("compound", c);
const c2 = new Float64Array(1); c2[0] ||= ns[5]!; show("oreq", c2);
let h = 0; const a1 = new Float64Array(1); const r = (a1[0] = ns[5]!); show("assignExpr", a1); console.log(r, typeof r);
show("lit64", new Float64Array([ns[5]!]));
show("lit32", new Float32Array([ns[5]!]));
const holes: number[] = [ns[5]!, 1];
show("arr64", new Float64Array(holes));
show("arr32", new Float32Array(holes));
show("from64", Float64Array.from([ns[5]!]));
show("from32", Float32Array.from(holes));
show("fromMap64", Float64Array.from([1], (x) => ns[5]!));
show("fromMap32", Float32Array.from([1], () => ns[5]!));
show("fill64", new Float64Array(1).fill(ns[5]!));
show("fill32", new Float32Array(1).fill(ns[5]!));
const s = new Float64Array(2); s.set(holes); show("setArr64", s);
const s3 = new Float32Array(2); s3.set([ns[5]!]); show("setArr32", s3);
const d = new Uint8Array(8); const dv = new DataView(d.buffer);
dv.setFloat64(0, ns[5]!); console.log("dv64", Array.from(d).join("."));
dv.setFloat64(0, ns[5]!, true); console.log("dv64le", Array.from(d).join("."));
d.set([0,0,0,0,0,0,0,0]); dv.setFloat32(0, ns[5]!, true); console.log("dv32", Array.from(d).join("."));
const b = Buffer.alloc(12); b.writeDoubleLE(ns[5]!, 0); b.writeFloatLE(ns[5]!, 8); console.log("buf", Array.from(b).join("."));
b.writeDoubleBE(ns[5]!, 0); b.writeFloatBE(ns[5]!, 8); console.log("bufbe", Array.from(b).join("."));`,
  },
  {
    id: "GH934-02 through arithmetic, a local, a field, a copy and a sort",
    src: `const ns: number[] = [0];
const src: number[] = [1, 2];
function hex(a: Float64Array | Float32Array): string { return Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).join("."); }
const f = new Float64Array(1);
function p(x: number): void { f[0] = x; console.log("param", hex(f)); }
p(ns[5]!);
f[0] = ns[5]! + 1; console.log("add", hex(f));
f[0] = ns[5]!; f[0] *= src[0]!; console.log("mul", hex(f));
f[0] = 2; f[0] -= ns[5]!; console.log("sub", hex(f));
f[0] = Math.abs(ns[5]!); console.log("abs", hex(f));
f[0] = Math.sin(ns[5]!); console.log("sin", hex(f));
f[0] = src.length > 1 ? ns[5]! : 1; console.log("tern", hex(f));
let v = ns[5]!; f[0] = v; console.log("local", hex(f));
v += 1; f[0] = v; console.log("localadd", hex(f));
let k = 0; k = ns[5]!; f[0] = k++; console.log("incdec", hex(f));
class C { n: number = ns[5]!; }
f[0] = new C().n; console.log("field", hex(f));
console.log("litmix", hex(new Float64Array([1, ns[5]! + 1])));
const q: number[] = [ns[5]! + 1];
console.log("arradd", hex(new Float32Array(q)));
const t = new Float64Array(1); t.set(q); console.log("setadd", hex(t));
console.log("sort", hex(new Float64Array([3, ns[5]!, 1]).sort()));
console.log("sortc", hex(new Float64Array([3, 1, 2]).sort((a, b) => a - b)));
console.log("cross", hex(new Float32Array(new Float64Array([ns[5]!]))));
let s = 0; for (let i = 0; i < 3; i++) s += i; f[0] = s; console.log("sum", hex(f), f[0]);`,
  },
  {
    id: "GH934-05 arithmetic on a value that may be empty, wherever it was read from",
    src: `const ns: number[] = [0];
const h = ns[5]!;
const mp = new Map<string, number>();
const os: { v: number }[] = [{ v: ns[5]! }];
class S { static s: number = ns[5]!; n: number = ns[5]!; }
const o: { q?: number } = {};
function id(): number { return ns[5]!; }
const hex = (a: Float64Array | Float32Array): string => Array.from(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).join(".");
const c = ns.length > 0;
function put(label: string, v: number): void { const f = new Float64Array(1); f[0] = v * 2; console.log(label, hex(f)); }
put("param", ns[5]!);
const f = new Float64Array(1);
function p(label: string): void { console.log(label, hex(f)); f[0] = 0; }
f[0] = h * 2; p("mul");
f[0] = h % 2; p("mod");
f[0] = 2 - h; p("rsub");
f[0] = h ** 2; p("pow");
f[0] = h / 3; p("div");
f[0] = new S().n + 1; p("field");
f[0] = o.q! * 2; p("optfield");
f[0] = os[0]!.v * 2; p("elemfield");
f[0] = S.s * 2; p("static");
f[0] = id() + 1; p("call");
f[0] = mp.get("x")! * 2; p("mapget");
const [d] = [ns[5]!] as [number]; f[0] = d * 2; p("destr");
for (const x of [ns[5]!]) { f[0] = x + 1; p("forof"); }
const st: number[] = []; f[0] = st.pop()! * 2; p("pop");
f[0] = (h ?? 3) * 2; p("nullish");
f[0] = (c ? ns[5]! : 1) * 2; p("ternmul");
f[0] = (ns[0]! || ns[5]!) * 2; p("ormul");
f[0] += h; p("upd");
f[0] += h * 2; p("updmul");
f[0] += new S().n; p("updfield");
f[0] += id(); p("updcall");
f[0] += mp.get("x")!; p("updmap");
f[0] += c ? ns[5]! : 1; p("updtern");
const r = (f[0] += h); p("updvalue"); console.log(String(r));
f[0] = ns[5]!; f[0]++; p("inc");
f[0] = Math.abs(h); p("abs");
f[0] = Math.pow(h, 2); p("mpow");
f[0] = Math.max(h, 1); p("max");
f[0] = Math.fround(h); p("fround");
f[0] = Math.floor(h); p("floor");
console.log("lit", hex(new Float64Array([h * 2])));
console.log("fill", hex(new Float64Array(1).fill(h * 2)));
const s = new Float64Array(1); s.set([h * 2]); console.log("set", hex(s));
console.log("lit32", hex(new Float32Array([h * 2])));
const u = new Uint8Array(8); const dv = new DataView(u.buffer);
dv.setFloat64(0, h * 2); console.log("dv", Array.from(u).join("."));
const b = Buffer.alloc(8); b.writeDoubleLE(h * 2, 0); console.log("buf", Array.from(b).join("."));
let acc = 0; for (let i = 0; i < 3; i++) acc += ns[i]!; f[0] = acc; p("accum");
let ok = 0; for (let i = 0; i < 3; i++) ok += i * 0.5; f[0] = ok; p("sureaccum");`,
  },
  {
    id: "GH934-06 a binding written from a closure, or declared without a value",
    src: `const ns: number[] = [0];
const f = new Float64Array(1);
function show(label: string): void { console.log(label, Array.from(new Uint8Array(f.buffer)).join(".")); }
let x = 1;
const set = (): void => { x = ns[5]!; };
set();
f[0] = x * 2; show("closure");
function local(): void {
  let y = 1;
  const put = (): void => { y = ns[5]!; };
  put();
  f[0] = y + 1; show("closurelocal");
}
local();
let u: number;
if (ns.length > 0) u = ns[5]!; else u = 1;
f[0] = u * 2; show("novalue");
function late(): void {
  let w: number;
  w = 3;
  f[0] = w; show("novaluesure");
  w = ns[5]!;
  f[0] = w - 1; show("novaluelater");
}
late();`,
  },
  // 03 and 04 held before the fix: they guard the untyped stores and the
  // read back, which must stay as Node.
  {
    id: "GH934-03 through untyped code",
    src: `const ns: number[] = [0];
function show(label: string, a: Float64Array | Float32Array): void {
  console.log(label, Array.from(new Uint8Array(a.buffer)).join("."));
}
const v: any = ns[5];
const w: any = undefined;
const f: any = new Float64Array(1); f[0] = v; show("set64", f);
const g: any = new Float32Array(1); g[0] = w; show("set32", g);
const c: any = new Float64Array(1); c[0] += v; show("compound", c);
show("lit64", new Float64Array([v]));
show("lit32", new Float32Array([w]));
const arr: any = [v, w];
show("arr64", new Float64Array(arr));`,
  },
  {
    id: "GH934-04 an element read back is a number",
    src: `const ns: number[] = [0];
function d(x: number = 7): string { return String(x); }
for (const f of [new Float64Array(1)]) {
  f[0] = ns[5]!;
  console.log(typeof f[0], f[0] === undefined, f[0] ?? 1, String(f[0]), [f[0]], d(f[0]));
  const x: number = f[0]; console.log(typeof x, x === undefined, x ?? 1);
}
const g = new Float32Array(1);
g[0] = ns[5]!;
console.log(typeof g[0], g[0] === undefined, g[0] ?? 1, String(g[0]), [g[0]], d(g[0]));
const m = new Float64Array(1);
const u = new Uint8Array(m.buffer);
u.set([0, 0x66, 0x65, 0x64, 0x6e, 0x75, 0xf4, 0xff]);
console.log(typeof m[0], m[0] === undefined, m[0] ?? 1, String(m[0]), [m[0]], d(m[0]), Array.from(u).join("."));
const w = new Float32Array(1);
new Uint8Array(w.buffer).set([0x73, 0xab, 0xe3, 0xff]);
console.log(typeof w[0], w[0] === undefined, w[0] ?? 1, [w[0]], d(w[0]));
const dv = new DataView(u.buffer);
const y: number = dv.getFloat64(0, true); console.log(typeof y, y === undefined, [y], d(y));`,
  },
  {
    id: "GH939-07 a computed NaN stored through any, in a float array, a DataView or a Buffer",
    src: `const ns: number[] = [0];
function show(l: string, a: Float64Array | Float32Array): void { console.log(l, Array.from(new Uint8Array(a.buffer)).join(".")); }
const f = new Float64Array(1); const a: any = f;
const g = new Float32Array(1); const ag: any = g;
const u: any = ns[9]! * 2;
a[0] = ns[9]! * 2; show("recv64", f);
ag[0] = ns[9]! + 1; show("recv32", g);
f[0] = 0; f[0] = u; show("val64", f);
a[0] = 0; a[0] = u; show("both", f);
a[0] = -ns[9]!; show("neg", f);
a[0] = Math.sin(ns[9]!); show("math", f);
a[0] = 1; a[0] += ns[9]!; show("compound", f);
a[0] = ns[9]!; a[0]++; show("inc", f);
let k = 0; k = ns[9]!; k++; a[0] = k; show("localinc", f);
f.fill(u); show("fill", f);
const anys: any[] = [ns[9]! * 2];
show("ctor64", new Float64Array(anys)); show("ctor32", new Float32Array(anys));
const av: any = [ns[9]! * 2]; show("ctorAny", new Float64Array(av));
const d = new Uint8Array(8); const dv = new DataView(d.buffer);
dv.setFloat64(0, u); console.log("dv64", Array.from(d).join("."));
d.set([0, 0, 0, 0, 0, 0, 0, 0]); dv.setFloat32(0, u, true); console.log("dv32", Array.from(d).join("."));
const b = Buffer.alloc(8); const ab: any = b;
ab.writeDoubleLE(ns[9]! * 2, 0); console.log("wdle", Array.from(b).join("."));
b.writeDoubleBE(u, 0); console.log("wdbe", Array.from(b).join("."));
b.set([0, 0, 0, 0, 0, 0, 0, 0]); ab.writeFloatLE(u, 0); console.log("wfle", Array.from(b).join("."));
ab.writeFloatBE(ns[9]! * 2); console.log("wfbe", Array.from(b).join("."));`,
  },
  {
    id: "GH939-08 a computed NaN that reaches any from a field, an array, a Map, a call or a throw",
    src: `const ns: number[] = [0];
const f = new Float64Array(1); const a: any = f;
function st(l: string, v: any): void { a[0] = 0; a[0] = v; console.log(l, new Uint8Array(f.buffer).join("."), typeof v, String(v)); }
const o: any = { v: ns[9]! * 2 }; st("literal", o.v);
o.v = ns[9]! * 3; st("write", o.v);
o.v = 1; o.v += ns[9]!; st("dynCompound", o.v);
const arr: number[] = [ns[9]! * 2]; const aa: any = arr; st("arrayView", aa[0]);
const rec: { q: number } = { q: ns[9]! * 2 }; const ar: any = rec; st("recordView", ar.q);
const s: any = { ...rec }; st("spread", s.q);
st("values", Object.values(rec)[0]);
const mp = new Map<string, number>(); mp.set("k", ns[9]! * 2); st("map", mp.get("k"));
const ret = (): number => ns[9]! * 2; const aret: any = ret; st("dynReturn", aret()); st("return", ret());
function par(x: any): void { st("param", x); }
par(ns[9]! * 2);
const q = ns[9]! * 2; const clo = (): number => q; st("closure", clo());
class K { n: number = ns[9]! * 2; m(): number { return this.n; } }
const ak: any = new K(); st("field", ak.n); st("method", ak.m());
const l: any[] = []; l.push(ns[9]! * 2); st("push", l[0]); l.fill(ns[9]! * 3); st("arrayFill", l[0]);
for (const x of aa) st("forOf", x);
try { throw ns[9]! * 2; } catch (e) { st("thrown", e); }
Promise.resolve(ns[9]! * 2).then((x: number) => st("then", x));`,
  },
  {
    id: "GH939-09 an empty slot held as any stays undefined, and a NaN read from bytes with another payload keeps it",
    src: `const ns: number[] = [0];
const bare: any = ns[9]!;
console.log(typeof bare, bare === undefined, String(bare), JSON.stringify([bare]), bare);
const o: any = { v: ns[9]! };
console.log(typeof o.v, o.v === undefined, JSON.stringify(o), o);
const arr: number[] = [ns[9]!]; const aa: any = arr;
console.log(typeof aa[0], aa[0] === undefined, String(aa[0]));
const rec: { q: number } = { q: ns[9]! }; const ar: any = rec;
console.log(typeof ar.q, ar.q === undefined, String(ar.q));
try { throw ns[9]!; } catch (e) { console.log(typeof e, String(e), e); }
const f = new Float64Array(1); const a: any = f;
for (const top of [127, 255]) {
  const z = new Float64Array(new Uint8Array([1, 2, 3, 4, 5, 6, 248, top]).buffer)[0]!;
  const za: any = z;
  f[0] = za; console.log(new Uint8Array(f.buffer).join("."));
  f[0] = 0; a[0] = z; console.log(new Uint8Array(f.buffer).join("."));
}`,
  },
  {
    id: "GH939-10 a NaN read from bytes that looks like a computed one keeps its bytes through any",
    src: `const dst = new Float64Array(1); const a: any = dst;
const show = (l: string): void => { console.log(l, new Uint8Array(dst.buffer).join(".")); dst[0] = 0; };
for (const top of [127, 255]) {
  const raw = new Uint8Array([0, 102, 101, 100, 110, 117, 252, top]);
  const src = new Float64Array(raw.buffer); const as: any = src;
  a[0] = src[0]!; show("read"); a[0] = as[0]; show("any read"); a[0] = src[0]! * 2; show("computed");
  const c = src[0]!; a[0] = c; show("const"); const u: any = src[0]!; a[0] = u; show("any const");
  a[0] = as[0] * 2; show("any times"); a[0] = 2 + as[0]; show("any plus"); a[0] = -as[0]; show("any minus"); a[0] = Number(as[0]); show("Number");
  const o: any = { v: src[0]! }; a[0] = o.v; show("field"); o.w = src[0]!; a[0] = o.w; show("written field");
  const l: any[] = []; l.push(src[0]!); a[0] = l[0]; show("push");
  a[0] = new DataView(raw.buffer).getFloat64(0, true); show("DataView");
  const b = Buffer.from(raw); const ab: any = b; a[0] = b.readDoubleLE(0); show("Buffer"); a[0] = ab.readDoubleLE(0); show("any Buffer");
}`,
  },
  {
    id: "GH939-11 a NaN read from bytes that looks like a computed one keeps its bytes in typed copies",
    src: `const dst = new Float64Array(1);
const show = (l: string): void => { console.log(l, new Uint8Array(dst.buffer).join(".")); dst[0] = 0; };
const src = new Float64Array(new Uint8Array([0, 102, 101, 100, 110, 117, 252, 255]).buffer); const as: any = src;
dst[0] = src[0]!; show("read"); const c = src[0]!; dst[0] = c; show("const"); dst[0] = src[0]! * 2; show("computed");
dst[0] = as[0]; show("from any"); const u: any = src[0]!; dst[0] = u; show("from any const"); dst.fill(as[0]); show("fill");
dst.set(src); show("set"); console.log(new Uint8Array(src.slice().buffer).join("."), new Uint8Array(new Float64Array(src).buffer).join("."));`,
  },
  {
    id: "GH939-12 Math.fround and Math.f16round of an empty slot or a NaN computed from it",
    src: `const ns: number[] = [0];
const f = new Float64Array(1); const a: any = f; const g = new Float32Array(1); const ag: any = g;
const show = (l: string): void => { console.log(l, new Uint8Array(f.buffer).join("."), new Uint8Array(g.buffer).join(".")); f[0] = 0; g[0] = 0; };
const u: any = ns[9]! * 2; const e: any = ns[9]!;
f[0] = Math.fround(ns[9]! * 2); g[0] = Math.fround(ns[9]! * 2); show("fround");
a[0] = Math.fround(ns[9]! * 2); ag[0] = Math.fround(ns[9]! * 2); show("fround to any");
f[0] = Math.fround(ns[9]!); a[0] = Math.fround(ns[9]!); g[0] = Math.fround(e); show("fround of empty");
f[0] = Math.fround(u); g[0] = Math.fround(u); show("fround of any");
f[0] = Math.fround(Math.fround(ns[9]! * 2) + 1); show("nested");
f[0] = Math.f16round(ns[9]! * 2); g[0] = Math.f16round(u); show("f16round");
a[0] = Math.f16round(ns[9]! * 2); ag[0] = Math.f16round(ns[9]!); show("f16round to any");
g[0] = ns[9]! * 2; show("f32"); g[0] = u; show("f32 from any");
const src = new Float64Array(new Uint8Array([0, 102, 101, 100, 110, 117, 252, 255]).buffer); const as: any = src;
f[0] = Math.fround(src[0]!); g[0] = src[0]!; show("bytes"); a[0] = Math.fround(as[0]); ag[0] = as[0]; show("bytes from any");
f[0] = Math.fround(1.1); g[0] = Math.f16round(1.1); show("numbers"); f[0] = Math.fround(-0); show("-0");
console.log(Math.fround(1e40), Math.f16round(1e9), Math.fround(NaN), Math.f16round(NaN));`,
  },
  {
    id: "GH939-13 arithmetic on any with an empty slot, and what a dynamic value holds of one",
    src: `const ns: number[] = [0];
const f = new Float64Array(1); const a: any = f;
function st(l: string, v: any): void { a[0] = 0; a[0] = v; console.log(l, new Uint8Array(f.buffer).join("."), typeof v, String(v)); }
const s: any = "5"; const n: any = 5; const o: any = { valueOf() { return ns[9]!; } };
st("str-", s - ns[9]!); st("str+", s + ns[9]!); st("num-", n - ns[9]!); st("-num", ns[9]! - n); st("num+", n + ns[9]!); st("mod", n % ns[9]!);
st("num*computed", n * (ns[9]! * 2)); st("str*computed", s * (ns[9]! * 2)); st("lt", s < ns[9]!); st("pow", n ** ns[9]!);
st("valueOf*", o * 2); st("valueOf+", o + 1); st("unary+", +o);
try { throw ns[9]!; } catch (e) { const c: any = e; st("thrown", c); st("thrown*", c * 2); }
const re = /a/g; const ar: any = re; re.lastIndex = ns[9]!; st("lastIndex", ar.lastIndex); st("lastIndex*", ar.lastIndex * 2);
re.lastIndex = ns[9]! * 2; st("lastIndex computed", ar.lastIndex);
async function t(): Promise<number> { throw ns[9]!; }
t().catch((e: any) => { st("rejected", e); st("rejected*", e * 2); });`,
  },
];

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: () => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async () => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await runWasm(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

describe.for(["wasm", "wasm-native"] as const)("GH #934, #939: an empty number slot stored in float bytes (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);
});
