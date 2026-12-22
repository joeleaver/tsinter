/* GH #900: the methods of a Uint8Array or Buffer held in a dynamic value,
 * called by name and by a literal key, from JavaScript and TypeScript. They
 * stopped (SC1090), or refused to build. Rows 14 to 17 are statically typed:
 * an undefined optional number is one that was not given, there too.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes, but the stops: a value with no Buffer mark may still be a Buffer
 * (SEMANTICS.md S037), so a call the two classes answer differently stops
 * by name. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh900-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Row {
  id: string;
  src: string;
  ext: "js" | "ts";
}

const ROWS: Row[] = [
  {
    id: "GH900-01 every method both classes share, on each, from JavaScript",
    ext: "js",
    src: `function t(n, f) { try { const r = f(); console.log(n, r); } catch (e) { console.log(n, "!", String(e)); } }
function all(l, v, w) {
  t(l + " forEach", () => { const o = []; v().forEach(function (x, i, a) { o.push(x, i, a.length, 1); }); return o.join(); });
  t(l + " thisArg", () => { const o = []; v().forEach(function (x) { o.push(this.k + x); }, { k: 10 }); return o.join(); });
  t(l + " same", () => { const a = v(); let s = true; a.forEach((x, i, b) => { if (b !== a) s = false; }); return s; });
  t(l + " live", () => { const a = v(), o = []; a.forEach((x, i, b) => { b[2] = 77; o.push(x); }); return o.join(); });
  t(l + " throw", () => v().forEach(() => { throw new Error("boom"); }));
  t(l + " map", () => { const r = v().map((x) => x * 100.7); return [r.join()].join("/"); });
  t(l + " mapconv", () => v().map((x, i) => (i === 0 ? NaN : i === 1 ? "7" : -1)).join());
  t(l + " filter", () => { const r = v().filter((x) => x > 1); return [r.join(), r.length].join("/"); });
  t(l + " tests", () => [v().some((x) => x > 2), v().every((x) => x > 2), v().find((x) => x < 3), v().findIndex((x) => x < 3), v().findLast((x) => x < 3), v().findLastIndex((x) => x > 9), v().find(() => false)].join());
  t(l + " reduce", () => [v().reduce((a, x, i) => \`\${a},\${x}\${i}\`), v().reduceRight((a, x) => \`\${a}\${x}\`, "s")].join());
  t(l + " nofn", () => v().forEach());
  t(l + " nofn3", () => v().reduce(5));
  t(l + " emptyred", () => w().reduce((a) => a));
  t(l + " emptyred2", () => w().reduce((a) => a, 4));
  t(l + " at", () => [v().at(), v().at(-1), v().at(1.9), v().at(-9), v().at("1"), v().at(NaN), v().at(Infinity)].join("|"));
  t(l + " idx", () => [v().indexOf(1), v().indexOf(1, 2), v().indexOf(1, -2), v().indexOf(9), v().lastIndexOf(1), v().lastIndexOf(2, -2), v().lastIndexOf(3, 0), v().includes(2), v().includes(2, 5), v().indexOf(3, 0.9), v().indexOf(2, -Infinity)].join());
  t(l + " join", () => [v().join(), v().join("-"), v().join(undefined), v().join(null), v().join(1), w().join()].join("|"));
  t(l + " subarray", () => { const a = v(), s = a.subarray(1); s[0] = 99; return [a.join(), a.subarray(-2, -1).join(), a.subarray(2, 1).length, a.subarray(NaN, "2").join()].join("/"); });
  t(l + " set", () => { const a = v(); const r = a.set([300, "5"], 1); return [a.join(), r].join("/"); });
  t(l + " set2", () => { const a = v(); a.set(a.subarray(0, 2), 1); return a.join(); });
  t(l + " set3", () => v().set([1, 2, 3, 4]));
  t(l + " set4", () => v().set([1], -1));
  t(l + " set5", () => v().set(null));
  t(l + " set6", () => v().set(5));
  t(l + " fill", () => { const a = v(); return [a.fill(258) === a, a.join(), v().fill(1, 1).join(), v().fill(1, 1, 2).join(), v().fill().join()].join("/"); });
  t(l + " copyWithin", () => { const a = v(); return [a.copyWithin(0, 1) === a, a.join(), v().copyWithin(1).join(), v().copyWithin(-1, 0, 2).join(), v().copyWithin(0, 2, 1).join()].join("/"); });
  t(l + " reverse", () => { const a = v(); return [a.reverse() === a, a.join()].join("/"); });
  t(l + " sort", () => { const a = v(); return [a.sort() === a, a.join(), v().sort((x, y) => y - x).join(), v().sort(() => NaN).join(), v().sort(undefined).join()].join("/"); });
  t(l + " sortbad", () => v().sort(1));
  t(l + " sortbad2", () => v().toSorted(null));
  t(l + " sortthrow", () => v().sort(() => { throw new TypeError("cmp"); }));
  t(l + " with", () => { const a = v(), r = a.with(-1, 511); return [r.join(), a.join()].join("/"); });
  t(l + " withbad", () => v().with(3, 1));
  t(l + " toRev", () => { const r = v().toReversed(); return [r.join()].join("/"); });
  t(l + " toSort", () => { const a = v(), r = a.toSorted(); return [r.join(), a.join()].join("/"); });
  t(l + " own", () => [v().hasOwnProperty("0"), v().hasOwnProperty(5), v().hasOwnProperty("length"), v().propertyIsEnumerable(1), v().isPrototypeOf({})].join());
}
all("U", () => new Uint8Array([3, 1, 2]), () => new Uint8Array(0));
all("B", () => Buffer.from([3, 1, 2]), () => Buffer.alloc(0));`,
  },
  {
    id: "GH900-02 the same from TypeScript",
    ext: "ts",
    src: `function t(n: string, f: () => any) { try { const r = f(); console.log(n, String(r)); } catch (e) { console.log(n, "!", String(e)); } }
function all(l: string, v: () => any, w: () => any) {
  t(l + " forEach", () => { const o: any[] = []; v().forEach(function (x: any, i: any, a: any) { o.push(x, i, a.length, 1); }); return o.join(); });
  t(l + " same", () => { const a = v(); let s = true; a.forEach((x: any, i: any, b: any) => { if (b !== a) s = false; }); return s; });
  t(l + " live", () => { const a = v(), o: any[] = []; a.forEach((x: any, i: any, b: any) => { b[2] = 77; o.push(x); }); return o.join(); });
  t(l + " throw", () => v().forEach(() => { throw new Error("boom"); }));
  t(l + " map", () => { const r = v().map((x: any) => Number(x) * 100.7); return [r.join()].join("/"); });
  t(l + " mapconv", () => v().map((x: any, i: any) => (i === 0 ? NaN : i === 1 ? "7" : -1)).join());
  t(l + " filter", () => { const r = v().filter((x: any) => x > 1); return [r.join(), r.length].join("/"); });
  t(l + " tests", () => [v().some((x: any) => x > 2), v().every((x: any) => x > 2), v().find((x: any) => x < 3), v().findIndex((x: any) => x < 3), v().findLast((x: any) => x < 3), v().findLastIndex((x: any) => x > 9), v().find(() => false)].join());
  t(l + " reduce", () => [v().reduce((a: any, x: any, i: any) => \`\${a},\${x}\${i}\`), v().reduceRight((a: any, x: any) => \`\${a}\${x}\`, "s")].join());
  t(l + " nofn", () => v().forEach());
  t(l + " nofn3", () => v().reduce(5));
  t(l + " emptyred", () => w().reduce((a: any) => a));
  t(l + " emptyred2", () => w().reduce((a: any) => a, 4));
  t(l + " at", () => [v().at(), v().at(-1), v().at(1.9), v().at(-9), v().at("1"), v().at(NaN), v().at(Infinity)].join("|"));
  t(l + " idx", () => [v().indexOf(1), v().indexOf(1, 2), v().indexOf(1, -2), v().indexOf(9), v().lastIndexOf(1), v().lastIndexOf(2, -2), v().lastIndexOf(3, 0), v().includes(2), v().includes(2, 5), v().indexOf(3, 0.9), v().indexOf(2, -Infinity)].join());
  t(l + " join", () => [v().join(), v().join("-"), v().join(undefined), v().join(null), v().join(1), w().join()].join("|"));
  t(l + " subarray", () => { const a = v(), s = a.subarray(1); s[0] = 99; return [a.join(), a.subarray(-2, -1).join(), a.subarray(2, 1).length, a.subarray(NaN, "2").join()].join("/"); });
  t(l + " set", () => { const a = v(); const r = a.set([300, "5"], 1); return [a.join(), r].join("/"); });
  t(l + " set2", () => { const a = v(); a.set(a.subarray(0, 2), 1); return a.join(); });
  t(l + " set3", () => v().set([1, 2, 3, 4]));
  t(l + " set4", () => v().set([1], -1));
  t(l + " set5", () => v().set(null));
  t(l + " set6", () => v().set(5));
  t(l + " fill", () => { const a = v(); return [a.fill(258) === a, a.join(), v().fill(1, 1).join(), v().fill(1, 1, 2).join(), v().fill().join()].join("/"); });
  t(l + " copyWithin", () => { const a = v(); return [a.copyWithin(0, 1) === a, a.join(), v().copyWithin(1).join(), v().copyWithin(-1, 0, 2).join(), v().copyWithin(0, 2, 1).join()].join("/"); });
  t(l + " reverse", () => { const a = v(); return [a.reverse() === a, a.join()].join("/"); });
  t(l + " sort", () => { const a = v(); return [a.sort() === a, a.join(), v().sort((x: any, y: any) => Number(y) - Number(x)).join(), v().sort(() => NaN).join(), v().sort(undefined).join()].join("/"); });
  t(l + " sortbad", () => v().sort(1));
  t(l + " sortbad2", () => v().toSorted(null));
  t(l + " sortthrow", () => v().sort(() => { throw new TypeError("cmp"); }));
  t(l + " with", () => { const a = v(), r = a.with(-1, 511); return [r.join(), a.join()].join("/"); });
  t(l + " withbad", () => v().with(3, 1));
  t(l + " toRev", () => { const r = v().toReversed(); return [r.join()].join("/"); });
  t(l + " toSort", () => { const a = v(), r = a.toSorted(); return [r.join(), a.join()].join("/"); });
  t(l + " own", () => [v().hasOwnProperty("0"), v().hasOwnProperty(5), v().hasOwnProperty("length"), v().propertyIsEnumerable(1), v().isPrototypeOf({})].join());
}
all("U", () => new Uint8Array([3, 1, 2]), () => new Uint8Array(0));
all("B", () => Buffer.from([3, 1, 2]), () => Buffer.alloc(0));`,
  },
  {
    id: "GH900-03 the class of each result",
    ext: "js",
    src: `function kinds(v) {
  const n = (r) => r.constructor.name;
  console.log(n(v.map((x) => x)), n(v.filter(() => true)), n(v.subarray(1)), n(v.fill(1)), n(v.sort()), n(v.reverse()), n(v.copyWithin(0, 1)), n(v.with(0, 1)), n(v.toReversed()), n(v.toSorted()));
}
kinds(new Uint8Array([3, 1, 2]));
kinds(Buffer.from([3, 1, 2]));`,
  },
  {
    id: "GH900-04 what Buffer redefines, and the pairs a comparator is handed",
    ext: "js",
    src: `function t(n, f) { try { const r = f(); console.log(n, r); } catch (e) { console.log(n, "!", String(e), e.code); } }
function b(v) {
  t("slice", () => { const s = v.slice(1, 3); s[0] = 98; return [v[1], s.constructor.name, s.length, v.slice(-2).length, v.slice().length].join("/"); });
  t("search", () => [v.indexOf("c"), v.indexOf("bc"), v.indexOf("zz"), v.indexOf(""), v.lastIndexOf("a"), v.lastIndexOf("a", 2), v.lastIndexOf(97, undefined), v.lastIndexOf(97, -2), v.includes("cd"), v.includes("cd", 3), v.indexOf(97 + 256), v.indexOf(97.9), v.indexOf(97, NaN), v.indexOf(v.subarray(2, 4)), v.includes(97, 1), v.lastIndexOf(98, null === 1 ? 0 : 1)].join());
  t("tos", () => [v["toString"](), v.toString("hex"), v.toString()].join("/"));
  t("fill", () => [v.fill("xyz").toString(), v.fill("ab", 1, 3).toString(), v.fill(v.subarray(0, 1), 2).toString(), v.fill(65, undefined, 1).toString(), v.fill(66, 2).toString()].join("/"));
  t("fillbad", () => v.fill(1, -1));
  t("fillbad2", () => v.fill(1, 0, 99));
  t("fillempty", () => v.fill("").toString("hex"));
}
b(Buffer.from("abcda"));
function log(v) { const o = []; v.sort((x, y) => { o.push(x + ":" + y); return x - y; }); console.log(o.join(" "), v.join()); }
log(new Uint8Array([5, 3, 9, 1, 5, 7, 2, 0, 8]));
function st(v) { console.log(v.sort((x, y) => Math.floor(x / 16) - Math.floor(y / 16)).join()); }
st(new Uint8Array(Array.from({ length: 40 }, (_, i) => (i * 73) % 256)));`,
  },
  {
    id: "GH900-05 literal keys, conversions in order, and callbacks that write or throw",
    ext: "ts",
    src: `function t(n: string, f: () => any): void { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e)); } }
let log: any[] = [];
const mk = (k: any, r: any): any => { const o: any = {}; o.valueOf = () => { log.push(k); return r; }; return o; };
const say = (): any => { const s = log.join(); log = []; return s; };
function lit(a: any): void {
  t("lit", () => \`\${a["map"]((x: any) => 9).join()}|\${a["indexOf"](1)}|\${a["reduce"]((p: any, x: any) => x)}|\${a["fill"](9).join()}\`);
  t("set", () => { a.set([mk("v", 1), mk("x", 2)], mk("o", 1)); return say(); });
  t("cw", () => { a.copyWithin(mk("t", 0), mk("s", 1), mk("e", 2)); return say(); });
  t("with", () => { a.with(mk("i", 0), mk("w", 5)); return say(); });
  t("sub", () => { a.subarray(mk("b", 0), mk("c", 1)); return say(); });
  t("sort", () => { a.sort((x: any, y: any) => mk(x, Number(y) - Number(x))); return \`\${say()}/\${a.join()}\`; });
  t("mapv", () => { const r = a.map((x: any, i: any) => mk(i, 300)); return \`\${say()}/\${r.join()}\`; });
  t("throw", () => a.at({ valueOf: () => { throw new Error("vo"); } }));
  t("throw2", () => { const o: any = {}; o.valueOf = () => { throw new Error("vm"); }; return a.map((x: any) => o); });
  t("filt", () => { const r = a.filter((x: any, i: any, b: any) => { b.fill(1); return true; }); return r.join(); });
  t("frac", () => \`\${a.at(-0.5)},\${a.subarray(0.9, 1.9).length},\${a.subarray(-Infinity, Infinity).length}\`);
}
lit(new Uint8Array([3, 1, 2]));
lit(Buffer.from([3, 1, 2]));`,
  },
  {
    id: "GH900-06 a Buffer that lost its mark, on the calls both classes answer alike",
    ext: "js",
    src: `const { randomBytes } = require("crypto");
function t(n, f) { try { console.log(n, f()); } catch (e) { console.log(n, "!", String(e)); } }
function go(v) {
  t("each", () => { let s = 0; v.forEach((x) => { s = s + x; }); return s; });
  t("map", () => v.map((x) => x + 1).join());
  t("idx", () => [v.indexOf(97), v.lastIndexOf(97), v.includes(99, 1), v.indexOf(97, -1)].join());
  t("fill", () => v.fill(66, 1, 2).join());
  t("sort", () => v.sort().join());
  t("sub", () => v.subarray(1).join());
}
const lost = randomBytes(4);
lost.set([97, 98, 99, 97]);
go(lost);`,
  },
  {
    id: "GH900-07 a DataView, a Symbol and a BigInt have none of these methods",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }

t("dv subarray", () => { const v = hold(new DataView(new ArrayBuffer(4))); return v.subarray(0); });
t("dv set", () => { const v = hold(new DataView(new ArrayBuffer(4))); return v.set([1]); });
t("dv sort", () => { const v = hold(new DataView(new ArrayBuffer(4))); return v.sort(); });
t("dv push", () => { const v = hold(new DataView(new ArrayBuffer(4))); return v.push(1); });
t("sym subarray", () => { const v = hold(Symbol("s")); return v.subarray(0); });
t("sym map", () => { const v = hold(Symbol("s")); return v.map((x) => x); });
t("big subarray", () => { const v = hold(5n); return v.subarray(0); });
t("big fill", () => { const v = hold(5n); return v.fill(0); });
t("others", () => { const o = []; for (const x of [() => hold(1), () => hold("s"), () => hold(true), () => hold({}), () => hold([1]), () => hold(() => 1)]) { const v = x(); try { v.subarray(0); } catch (e) { o.push(String(e)); } } return o.join("|"); });
const u = hold(new Uint8Array([1, 2]));
t("u8", () => u.subarray(1).join());`,
  },
  {
    id: "GH900-08 a DataView is no array of bytes to set or a search, but is to fill",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }

const B = () => hold(Buffer.from([5, 1, 200, 5]));
const dv = (n) => new DataView(new ArrayBuffer(n));
t("set", () => { const b = B(); b.set(dv(2)); return b.join(); });
t("set long", () => { const b = B(); b.set(dv(8), 1); return b.join(); });
t("set u8", () => { const b = hold(new Uint8Array([5, 1])); b.set(dv(8)); return b.join(); });
t("set off", () => B().set(dv(2), 5));
for (const get of [() => hold(dv(2)), () => hold(dv(0)), () => hold(undefined), () => hold(null), () => hold(true), () => hold([5]), () => hold(2n), () => hold(Symbol("q")), () => hold(() => 1)]) {
  const x = get();
  t("indexOf", () => B().indexOf(x));
  t("lastIndexOf", () => B().lastIndexOf(x));
  t("includes", () => B().includes(x));
}
t("fill", () => B().fill(dv(2), 1).join());`,
  },
  {
    id: "GH900-09 fill: the offsets, then the range, then the value",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }

const B = () => hold(Buffer.from([5, 1, 200, 5]));
const ran = [];
function vo(r) { return { valueOf() { ran.push(r); return r; } }; }
const values = [() => hold(7), () => hold(2n), () => hold(Symbol("q")), () => hold("a"), () => hold(""), () => hold(vo(3)), () => hold(Buffer.alloc(0)), () => hold(new Uint8Array(0)), () => hold(Buffer.from("xy"))];
values.forEach((x, i) => {
  const v = x();
  t(i + " bad offset", () => B().fill(v, -1));
  t(i + " frac offset", () => B().fill(v, 1.5));
  t(i + " bad end", () => B().fill(v, 2, 9));
  t(i + " null offset", () => B().fill(v, null));
  t(i + " null end", () => B().fill(v, 1, null));
  t(i + " past", () => B().fill(v, 9).join());
  t(i + " none", () => B().fill(v, 3, 1).join());
  t(i + " one", () => B().fill(v, 1, 2).join());
  t(i + " all", () => B().fill(v, undefined, 99, 5).join());
  t(i + " empty", () => hold(Buffer.alloc(0)).fill(v).length);
});
t("ran", () => ran.join());
t("number, encodings", () => [B().fill(1, 1, 2, "x").join(), B().fill(1, undefined, "x").join()].join("/"));
t("number, string offset", () => B().fill(1, "x"));`,
  },
  {
    id: "GH900-10 fill from its own bytes, and an empty needle",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }
const B = () => hold(Buffer.from([5, 1, 200, 5, 9, 7]));
t("ahead", () => { const b = B(); b.fill(b.subarray(1, 3)); return b.join(); });
t("behind", () => { const b = B(); b.fill(b.subarray(0, 2), 1); return b.join(); });
t("partial", () => { const b = B(); b.fill(b.subarray(1, 4), 0, 5); return b.join(); });
t("itself", () => { const b = B(); b.fill(b, 1); return b.join(); });
t("longer", () => { const b = B(); b.fill(Buffer.from("abcdefgh"), 1); return b.join(); });
t("repeat", () => Buffer.alloc(11).fill("abc", 1, 10).join());
t("empty needle", () => [B().lastIndexOf("", -9), B().lastIndexOf("", -6), B().lastIndexOf("", -1), B().lastIndexOf("", 0), B().lastIndexOf("", 9), B().lastIndexOf(""), B().indexOf("", -9), B().indexOf("", 9)].join());
t("empty buffer needle", () => [B().lastIndexOf(Buffer.alloc(0), -9), B().lastIndexOf(Buffer.alloc(0), 2), B().indexOf(Buffer.alloc(0), -9)].join());
t("before the start", () => [B().lastIndexOf("a", -9), B().lastIndexOf(5, -9), B().indexOf(5, -9)].join());`,
  },
  {
    id: "GH900-11 the same on a value typed Buffer",
    ext: "ts",
    src: `function t(n: string, f: () => any): void { try { console.log(n, String(f())); } catch (e: any) { console.log(n, "!", String(e), e.code); } }
const B = (): Buffer => Buffer.from([5, 1, 200, 5, 9, 7]);
t("ahead", () => { const b = B(); b.fill(b.subarray(1, 3)); return b.join(); });
t("behind", () => { const b = B(); b.fill(b.subarray(0, 2), 1); return b.join(); });
t("partial", () => { const b = B(); b.fill(b.subarray(1, 4), 0, 5); return b.join(); });
t("itself", () => { const b = B(); b.fill(b, 1); return b.join(); });
t("longer", () => { const b = B(); b.fill(Buffer.from("abcdefgh"), 1); return b.join(); });
t("repeat", () => Buffer.alloc(11).fill("abc", 1, 10).join());
t("empty needle", () => [B().lastIndexOf("", -9), B().lastIndexOf("", -6), B().lastIndexOf("", -1), B().lastIndexOf("", 0), B().lastIndexOf("", 9), B().lastIndexOf(""), B().indexOf("", -9), B().indexOf("", 9)].join());
t("empty buffer needle", () => [B().lastIndexOf(Buffer.alloc(0), -9), B().lastIndexOf(Buffer.alloc(0), 2), B().indexOf(Buffer.alloc(0), -9)].join());
t("before the start", () => [B().lastIndexOf("a", -9), B().lastIndexOf(5, -9), B().indexOf(5, -9)].join());

t("empty value, no range", () => [B().fill(Buffer.alloc(0), 9).join(), B().fill(Buffer.alloc(0), 3, 1).join(), Buffer.alloc(0).fill(Buffer.alloc(0)).length].join("/"));
t("empty value", () => B().fill(Buffer.alloc(0)).length);
t("empty value, bad offset", () => B().fill(Buffer.alloc(0), -1).length);
t("empty text", () => B().fill("", 1, 3).join());
t("no bytes in hex", () => B().fill("zz", "hex").length);
t("no bytes in hex, quoted", () => B().fill("it's", "hex").length);
t("no bytes in hex, long", () => B().fill("z".repeat(200), "hex").length);
t("no bytes in hex, no range", () => B().fill("zz", 3, 3, "hex").join());
t("no bytes in base64", () => B().fill("!", "base64").length);
t("empty hex", () => B().fill("", "hex").join());`,
  },
  {
    id: "GH900-12 a value that is no function: map of a byte array names it by its short text, every other method by its type",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }

class K { constructor() { this.z = 1; } }
class S { toString() { return "s"; } }
class E extends Error {}
function Old() { this.q = 1; }
const bare = Object.create(null);
bare.a = 1;
const values = [
  () => hold(5), () => hold(-0), () => hold("s"), () => hold(true), () => hold(null), () => hold(undefined), () => hold(2n), () => hold(Symbol("q")),
  () => hold({}), () => hold([1]), () => hold(/x/), () => hold(new K()), () => hold(new S()), () => hold(new Old()), () => hold(bare), () => hold({ constructor: 5 }), () => hold({ toString: 1 }),
  () => hold(new Error("e")), () => hold(new E("e")), () => hold(Promise.resolve(1)), () => hold(new URL("http://a/b")),
  () => hold(new Uint8Array(1)), () => hold(Buffer.from("a")), () => hold(new DataView(new ArrayBuffer(1))), () => hold(new Uint32Array(1)), () => hold(new Float64Array(1)),
];

values.forEach((x, i) => {
  t(i + " B map", () => hold(Buffer.from([1])).map(x()));
  t(i + " U map", () => hold(new Uint8Array(1)).map(x()));
  t(i + " A map", () => hold([1]).map(x()));
  t(i + " B filter", () => hold(Buffer.from([1])).filter(x()));
  t(i + " U reduce", () => hold(new Uint8Array(1)).reduce(x()));
});
t("none", () => hold(new Uint8Array(1)).map());`,
  },
  {
    id: "GH900-13 a comparator that is no function, on a byte array and an array",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }

const box = {};
function hold(x) { box.v = x; return box.v; }

class K { constructor() { this.z = 1; } }
class S { toString() { return "s"; } }
class E extends Error {}
function Old() { this.q = 1; }
const bare = Object.create(null);
bare.a = 1;
const values = [
  () => hold(5), () => hold(-0), () => hold("s"), () => hold(true), () => hold(null), () => hold(undefined), () => hold(2n), () => hold(Symbol("q")),
  () => hold({}), () => hold([1]), () => hold(/x/), () => hold(new K()), () => hold(new S()), () => hold(new Old()), () => hold(bare), () => hold({ constructor: 5 }), () => hold({ toString: 1 }),
  () => hold(new Error("e")), () => hold(new E("e")), () => hold(Promise.resolve(1)), () => hold(new URL("http://a/b")),
  () => hold(new Uint8Array(1)), () => hold(Buffer.from("a")), () => hold(new DataView(new ArrayBuffer(1))), () => hold(new Uint32Array(1)), () => hold(new Float64Array(1)),
];

values.forEach((x, i) => {
  if (i === 5) return;
  t(i + " B sort", () => hold(Buffer.from([1])).sort(x()));
  t(i + " U toSorted", () => hold(new Uint8Array(1)).toSorted(x()));
  t(i + " A sort", () => hold([2, 1]).sort(x()));
  t(i + " A toSorted", () => hold([2, 1]).toSorted(x()));
});`,
  },
  {
    id: "GH900-14 fill of a value typed Buffer: an undefined offset or end is missing",
    ext: "ts",
    src: `function t(n: string, f: () => Buffer): void { try { console.log(n, f().toString("hex")); } catch (e) { console.log(n, "!", String(e)); } }
const B = (): Buffer => Buffer.from([1, 2, 3, 4, 5]);
const ns: number[] = [0];
const at: (number | undefined)[] = [undefined, 0, 2, 5, 6, -1, 1.5, NaN];
function each(l: string, f: (o?: number, e?: number) => Buffer): void {
  t(l + " missing", () => f());
  for (const o of at) {
    t([l, o].join(" "), () => f(o));
    for (const e of at) t([l, o, e].join(" "), () => f(o, e));
  }
  t(l + " slots", () => f(ns[5]!, ns[6]!));
  t(l + " slot end", () => f(1, ns[5]!));
}
each("number", (o, e) => B().fill(7, o, e));
each("bytes", (o, e) => B().fill(Buffer.from([8, 9]), o, e));
each("empty bytes", (o, e) => B().fill(Buffer.alloc(0), o, e));
each("offset only", (o) => B().fill(Buffer.alloc(0), o));
each("text", (o, e) => B().fill("ab", o, e));
each("empty text", (o, e) => B().fill("", o, e));
each("hex", (o, e) => B().fill("6162", o, e, "hex"));
each("bad hex", (o, e) => B().fill("zz", o, e, "hex"));
each("latin1", (o, e) => B().fill("é", o, e, "latin1"));
t("literal", () => B().fill(7, undefined));
t("literals", () => B().fill(7, undefined, undefined));
t("literal offset", () => B().fill(7, undefined, 2));
t("literal end", () => B().fill(7, 1, undefined));
t("slot, encoding", () => B().fill("6162", ns[5]!, "hex"));
t("offset, encoding", () => B().fill("6162", 1, "hex"));
t("encoding", () => B().fill("6162", "hex"));`,
  },
  {
    id: "GH900-15 the same for the other optional numbers of a value typed Buffer",
    ext: "ts",
    src: `function t(n: string, f: () => unknown): void { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", (e as Error).name, (e as Error).message, String(e)); } }
const ns: number[] = [0];
const B = (): Buffer => Buffer.from([1, 2, 3, 1, 2]);
const T = (): Buffer => Buffer.from("abcab");
function go(l: string, u: number | undefined): void {
  t(l + " indexOf n", () => B().indexOf(2, u)); t(l + " lastIndexOf n", () => B().lastIndexOf(2, u)); t(l + " includes n", () => B().includes(1, u));
  t(l + " indexOf s", () => T().indexOf("b", u)); t(l + " lastIndexOf s", () => T().lastIndexOf("b", u)); t(l + " includes s", () => T().includes("a", u));
  t(l + " indexOf s enc", () => T().indexOf("62", u, "hex")); t(l + " lastIndexOf s enc", () => T().lastIndexOf("62", u, "hex")); t(l + " includes s enc", () => T().includes("61", u, "hex"));
  t(l + " indexOf b", () => T().indexOf(Buffer.from("ab"), u)); t(l + " lastIndexOf b", () => T().lastIndexOf(Buffer.from("ab"), u)); t(l + " includes b", () => T().includes(Buffer.from("ab"), u));
  t(l + " lastIndexOf empty", () => T().lastIndexOf("", u)); t(l + " indexOf empty", () => T().indexOf("", u));
  t(l + " copy1", () => { const d = Buffer.alloc(6); return [B().copy(d, u), d.join()].join("/"); });
  t(l + " copy2", () => { const d = Buffer.alloc(6); return [B().copy(d, 1, u), d.join()].join("/"); });
  t(l + " copy3", () => { const d = Buffer.alloc(6); return [B().copy(d, 1, 1, u), d.join()].join("/"); });
  t(l + " copy4", () => { const d = Buffer.alloc(6); return [B().copy(d, u, u, u), d.join()].join("/"); });
  t(l + " copy5", () => { const d = Buffer.alloc(6); return [B().copy(d, u, 2, 4), d.join()].join("/"); });
  t(l + " toString1", () => T().toString("utf8", u)); t(l + " toString2", () => T().toString("utf8", 1, u)); t(l + " toString3", () => T().toString("hex", u, u)); t(l + " toString4", () => T().toString("latin1", u, 2));
  t(l + " write1", () => { const d = Buffer.alloc(4); return [d.write("xyz", u), d.join()].join("/"); });
  t(l + " write2", () => { const d = Buffer.alloc(4); return [d.write("xyz", 1, u), d.join()].join("/"); });
  t(l + " write3", () => { const d = Buffer.alloc(4); return [d.write("xyz", u, u), d.join()].join("/"); });
  t(l + " write4", () => { const d = Buffer.alloc(4); return [d.write("xyz", u, 2), d.join()].join("/"); });
  t(l + " write5", () => { const d = Buffer.alloc(4); return [d.write("6162", 1, u, "hex"), d.join()].join("/"); });
  t(l + " write6", () => { const d = Buffer.alloc(4); return [d.write("6162", u, u, "hex"), d.join()].join("/"); });
  t(l + " write7", () => { const d = Buffer.alloc(4); return [d.write("é", u, 9, "latin1"), d.join()].join("/"); });
  t(l + " slice1", () => B().slice(u).join()); t(l + " slice2", () => B().slice(1, u).join()); t(l + " slice3", () => B().slice(u, u).join()); t(l + " slice4", () => B().slice(u, 2).join());
  t(l + " subarray1", () => B().subarray(u).join()); t(l + " subarray2", () => B().subarray(1, u).join()); t(l + " subarray3", () => B().subarray(u, u).join()); t(l + " subarray4", () => B().subarray(u, 2).join());
  t(l + " readUInt8", () => B().readUInt8(u)); t(l + " readInt16LE", () => B().readInt16LE(u)); t(l + " readFloatBE", () => B().readFloatBE(u)); t(l + " readUInt32BE", () => B().readUInt32BE(u));
  t(l + " writeUInt8", () => { const d = B(); return [d.writeUInt8(9, u), d.join()].join("/"); });
  t(l + " writeUInt16BE", () => { const d = B(); return [d.writeUInt16BE(9, u), d.join()].join("/"); });
  t(l + " writeFloatLE", () => { const d = B(); return [d.writeFloatLE(1.5, u), d.join()].join("/"); });
  t(l + " compare1", () => B().compare(T(), u)); t(l + " compare2", () => B().compare(B(), 1, u)); t(l + " compare3", () => B().compare(B(), 0, 2, u)); t(l + " compare4", () => B().compare(B(), 0, 2, 3, u)); t(l + " compare5", () => B().compare(B(), u, u, u, u));
}
function slots(l: string, i: number): void {
  const u = (): number => ns[i]!;
  t(l + " s compare1", () => B().compare(T(), u())); t(l + " s compare2", () => B().compare(B(), 1, u())); t(l + " s compare3", () => B().compare(B(), 0, 2, u())); t(l + " s compare4", () => B().compare(B(), 0, 2, 3, u())); t(l + " s compare5", () => B().compare(B(), u(), u(), u(), u()));
  t(l + " s write", () => { const d = Buffer.alloc(4); return [d.write("6162", u(), "hex"), d.join()].join("/"); });
  t(l + " s concat", () => Buffer.concat([B()], u()).join());
  t(l + " bigread", () => Buffer.alloc(8).readBigInt64LE(u())); t(l + " bigwrite", () => Buffer.alloc(8).writeBigInt64LE(3n, u()));
}
go("undef", undefined); go("slot", ns[5]!); go("one", 1); go("nan", NaN); slots("slot", 5); slots("zero", 0);
t("lit indexOf", () => B().indexOf(2, undefined)); t("lit lastIndexOf", () => B().lastIndexOf(2, undefined)); t("lit includes", () => T().includes("b", undefined, "utf8"));
t("lit copy", () => { const d = Buffer.alloc(6); return [B().copy(d, undefined, undefined, undefined), d.join()].join("/"); });
t("lit toString", () => T().toString("utf8", undefined, undefined));
t("lit write", () => { const d = Buffer.alloc(4); return [d.write("xyz", undefined), d.write("6162", undefined, undefined, "hex"), d.join()].join("/"); });
t("lit slice", () => B().slice(undefined, undefined).join()); t("lit subarray", () => B().subarray(undefined, undefined).join());
t("lit read", () => B().readUInt8(undefined)); t("lit writeU", () => B().writeUInt8(5, undefined)); t("lit compare", () => B().compare(B(), undefined, undefined, undefined, undefined));`,
  },
  {
    id: "GH900-16 the same for typed arrays, and for a NaN that is no undefined",
    ext: "ts",
    src: `function t(n: string, f: () => unknown): void { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e)); } }
const ns: number[] = [0];
function go(l: string, u?: number): void {
  t(l + " u8", () => { const a = new Uint8Array([1, 2, 3]); return [a.slice(1, u).join(), a.slice(u, 2).join(), a.subarray(1, u).join(), a.subarray(u, u).join()].join("/"); });
  t(l + " f64", () => { const a = new Float64Array([1, 2, 3]); const f = a.fill(9, 1, u)[2]; const s = a.slice(1, u); const v = a.subarray(1, u); return [f, a[0], a[1], s.length, v.length, a.slice(u, 2).length, a.subarray(u, u).length].join("/"); });
  t(l + " i32", () => { const a = new Int32Array([1, 2, 3]); a.set(new Int32Array([8]), u); a.fill(9, u, 2); const x = [a[0], a[1], a[2]].join(); a.fill(7, u, u); return x + [a[0], a[1], a[2]].join(); });
  t(l + " ab", () => { const a = new Uint8Array([1, 2, 3]); return new Uint8Array(a.buffer.slice(1, u)).join(); });
}
go("missing"); go("undef", undefined); go("slot", ns[3]!); go("nan", NaN); go("nan2", ns[3]! + 1); go("two", 2);
function anyArg(b: Buffer, o: any, e: any): string { return Array.from(b.fill(7, o, e)).join(); }
t("any1", () => anyArg(Buffer.alloc(4), 1, 2));
t("any2", () => anyArg(Buffer.alloc(4), undefined, undefined));
t("any3", () => anyArg(Buffer.alloc(4), 1, undefined));`,
  },
  {
    id: "GH900-17 literal undefined from JavaScript, an encoding after it, and the order of the checks",
    ext: "js",
    src: `function t(n, f) { try { console.log(n, String(f())); } catch (e) { console.log(n, "!", String(e), e.code); } }
const B = () => Buffer.from([1, 2, 3, 4, 5]);
t("1", () => B().fill("a", undefined, "hex").toString("hex"));
t("2", () => B().fill("a", undefined, undefined, "hex").toString("hex"));
t("3", () => B().fill("é", 1, undefined, "latin1").toString("hex"));
t("4", () => B().fill("é", 1, "latin1").toString("hex"));
t("5", () => B().fill("6162", undefined, 2, "hex").toString("hex"));
t("6", () => B().fill("zz", undefined, "hex").toString("hex"));
t("7", () => B().fill("zz", 0, undefined, "hex").toString("hex"));
t("8", () => B().fill("zz", 9, undefined, "hex").toString("hex"));
t("9", () => B().fill("zz", -1, 99, "hex").toString("hex"));
t("10", () => B().fill("zz", 1, 99, "hex").toString("hex"));
t("11", () => B().fill("", undefined, "hex").toString("hex"));
t("12", () => B().fill("a", undefined, undefined).toString("hex"));
t("13", () => B().fill(Buffer.alloc(0), -1, undefined).toString("hex"));
t("14", () => B().fill(Buffer.alloc(0), 5, undefined).toString("hex"));
t("15", () => { const d = B(); return "" + [d.write("é", undefined, "latin1"), d.toString("hex"), d.write("é", undefined, undefined, "latin1"), d.write("é", 4, undefined, "latin1"), d.toString("hex")].join("/"); });
t("16", () => B().slice(1, undefined).length + B().toString("hex", 2, undefined));
let log = []; const s = (n, v) => { log.push(n); return v; };
t("18", () => B().fill(7, void 0, void 0).toString("hex"));
t("17", () => { const h = s("r", B()).fill(s("v", 7), s("o", undefined), s("e", 2)).toString("hex"); return h + String(log); });
t("19", () => Buffer.alloc(3, "é", "latin1").toString("hex") + Buffer.alloc(0, "zz", "hex").toString("hex"));
t("20", () => Buffer.alloc(0).fill(Buffer.alloc(0)).toString("hex") + Buffer.alloc(0).fill(Buffer.alloc(0), undefined).toString("hex") + Buffer.alloc(0).fill("zz", "hex").toString("hex"));`,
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

async function build(row: Row, backend: "wasm" | "wasm-native"): Promise<{ entry: string; run: (stops?: boolean) => Promise<Out> }> {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, `main.${row.ext}`);
  writeFileSync(entry, row.src + "\n");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return {
    entry,
    run: async (stops = false) => {
      if (backend === "wasm-native") return spawned(res.binaryPath!, []);
      const r = await (stops ? runWasmToTrap : runWasm)(res.binaryPath!);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    },
  };
}

/** A call on an unmarked byte array the two classes answer differently, and
 * a name with no body yet. */
const STOPS: [id: string, call: string, says: string][] = [
  ["GH900-20 slice", "v.slice(1)", "it may be a Buffer or a Uint8Array"],
  ["GH900-21 a string search", 'v.indexOf("b")', "it may be a Buffer or a Uint8Array"],
  ["GH900-22 a value past 255", "v.includes(300)", "it may be a Buffer or a Uint8Array"],
  ["GH900-23 a string fill", 'v.fill("b")', "it may be a Buffer or a Uint8Array"],
  ["GH900-24 a negative fill offset", "v.fill(1, -1)", "it may be a Buffer or a Uint8Array"],
  ["GH900-25 toLocaleString", "v.toLocaleString()", "it may be a Buffer or a Uint8Array"],
  ["GH900-26 keys", "v.keys()", "calling 'keys' on a typed array"],
  ["GH900-27 a method a DataView does have", "box(new DataView(new ArrayBuffer(4))).hasOwnProperty(0)", "this operation on a typed array"],
  ["GH900-28 a search for an object", "box(Buffer.from('a')).indexOf({ a: 1 })", "'Buffer.prototype.indexOf' with an object of this kind as an argument"],
];

describe.for(["wasm", "wasm-native"] as const)("GH #900: methods of an untyped byte array (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const { entry, run } = await build(row, backend);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode, node.stderr).toBe(0);
    expect(await run()).toEqual(node);
  }, 600_000);

  test.for(STOPS)("%s: stops by name", async ([id, call, says]) => {
    const src = `function box(x) { return x; }\nfunction f(v) { return ${call}; }\nconsole.log("before");\ntry { f(new Uint8Array([3, 1, 2])); } catch { console.log("caught"); }`;
    const { run } = await build({ id, src, ext: "js" }, backend);
    const got = await run(true);
    expect(got.stdout).toBe("before\n");
    expect(got.stderr).toContain(says);
    if (backend === "wasm-native") expect(got.exitCode).toBe(1);
  }, 600_000);
});
