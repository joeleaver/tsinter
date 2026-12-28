/* GH #1199, #974, #1198 (SEMANTICS.md S119): the readers of a Map, Set,
 * WeakMap, WeakSet, bigint or symbol whose slot holds `undefined`, a value
 * TypeScript types as present. They used to trap past every try/catch
 * ("dereferencing a null pointer").
 *
 *  - where Node throws a TypeError the program does, with Node's text;
 *  - where Node answers, the program answers the same;
 *  - where Node's answer for a bigint operator is a number, the program
 *    stops by name (S119).
 *
 * Each program runs under Node, wasm and wasm-native. */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-missing-values-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function build(id: string, file: string, backend: "wasm" | "wasm-native"): Promise<string> {
  const dir = join(scratch, `${id}-${backend}`);
  const res = await compile(file, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${id} refused (${backend}): ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return res.binaryPath;
}

function source(id: string, text: string): string {
  const file = join(scratch, `${id}.ts`);
  writeFileSync(file, text);
  return file;
}

/** `caught(name, f)` prints what `f` throws, or what it answers. */
const HEAD = `function caught(name: string, f: () => void): void {
  try { f(); } catch (e) { console.log(name, e instanceof TypeError, e instanceof Error ? e.message : "other"); }
}
`;

/** A present value, then a missing one, through one reader each. */
const both = (type: string, present: string, rows: Record<string, string>): string =>
  `${HEAD}let u: ${type}; const miss = (): ${type} => u;
function use(x: ${type}): void {
${Object.entries(rows).map(([name, body]) => `  caught(${JSON.stringify(name)}, () => { ${body} });`).join("\n")}
}
use(${present}); use(miss()); console.log("end"); u = ${present};
`;

const MAP = `new Map<string, number>([["k", 1], ["l", 2]])`;
const SET = `new Set<string>(["k", "l"])`;

const PROGRAMS: Record<string, string> = {
  "a missing key of a Record of Maps": `const r: Record<string, Map<string, number>> = { a: new Map([["k", 1]]) };
for (const key of ["a", "b"]) {
  try { console.log(r[key]!.get("k")); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
  try { console.log(r[key]!.size); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
  try { const m = r[key]!; for (const [k, v] of m) console.log(k, v); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
}
const s: Record<string, Set<string>> = { a: new Set(["k"]) };
for (const key of ["a", "b"]) {
  try { console.log(s[key]!.has("k")); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
}
`,
  map: both("Map<string, number>", MAP, {
    get: `console.log(x.get("k"));`,
    has: `console.log(x.has("k"));`,
    set: `console.log(x.set("z", 3).size);`,
    setStatement: `x.set("z", 4);`,
    delete: `console.log(x.delete("z"));`,
    size: `console.log(x.size);`,
    forEach: `x.forEach((v, k) => console.log(k, v));`,
    keys: `for (const k of x.keys()) console.log(k);`,
    values: `for (const v of x.values()) console.log(v);`,
    entries: `for (const [k, v] of x.entries()) console.log(k, v);`,
    keysSpread: `console.log([...x.keys()]);`,
    valuesFrom: `console.log(Array.from(x.values()));`,
    of: `for (const [k, v] of x) console.log(k, v);`,
    ofPair: `for (const p of x) console.log(p);`,
    fromFn: `console.log(Array.from(x, ([k, v]) => k + v));`,
    optional: `console.log(x?.get("k"), x?.size);`,
    print: `const list: Map<string, number>[] = [x]; console.log(x, list, { x });`,
    clear: `x.clear(); console.log(x.size);`,
  }),
  set: both("Set<string>", SET, {
    has: `console.log(x.has("k"));`,
    add: `console.log(x.add("z").size);`,
    addStatement: `x.add("z");`,
    delete: `console.log(x.delete("z"));`,
    size: `console.log(x.size);`,
    forEach: `x.forEach((v) => console.log(v));`,
    values: `for (const v of x.values()) console.log(v);`,
    of: `for (const v of x) console.log(v);`,
    spread: `console.log([...x]);`,
    print: `const list: Set<string>[] = [x]; console.log(x, list, { x });`,
    pushAll: `const a: string[] = []; a.push(...x); console.log(a);`,
    clear: `x.clear(); console.log(x.size);`,
  }),
  weak: `${HEAD}const key = { a: 1 };
let um: WeakMap<object, number>; const missMap = (): WeakMap<object, number> => um;
let us: WeakSet<object>; const missSet = (): WeakSet<object> => us;
function use(m: WeakMap<object, number>, s: WeakSet<object>): void {
  caught("set", () => { m.set(key, 1); });
  caught("get", () => { console.log(m.get(key)); });
  caught("has", () => { console.log(m.has(key)); });
  caught("delete", () => { console.log(m.delete(key)); });
  caught("add", () => { s.add(key); });
  caught("has", () => { console.log(s.has(key)); });
  caught("delete", () => { console.log(s.delete(key)); });
}
use(new WeakMap(), new WeakSet()); use(missMap(), missSet()); console.log("end"); um = new WeakMap(); us = new WeakSet();
`,
  "bigint operators": both("bigint", "7n", {
    ...Object.fromEntries(["+", "-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>"].flatMap((op) => [
      [`x ${op}`, `console.log(x ${op} 2n);`],
      [`${op} x`, `console.log(2n ${op} x);`],
    ])),
    compound: `let y = x; y += 1n; console.log(y);`,
    field: `const o = { f: x }; o.f *= 2n; console.log(o.f);`,
    zero: `console.log(x / 0n);`,
    shift: `console.log(x << 2000000000n);`,
  }),
  "bigint answers": both("bigint", "7n", {
    compare: `console.log(x < 2n, x <= 2n, x > 2n, x >= 2n, 2n < x, 2n <= x, 2n > x, 2n >= x);`,
    compareNumber: `console.log(x < 2, x >= 2, 2 < x, 2 >= x);`,
    equal: `console.log(x === 7n, x !== 7n, x === x, Object.is(x, x), Object.is(x, 7n));`,
    text: `console.log("#" + x, String(x), \`<\${x}>\`, [x, x].join("-"));`,
    print: `console.log("v", x, [x], { x });`,
    number: `console.log(Number(x));`,
    json: `console.log(JSON.stringify(x));`,
    key: `const m = new Map<bigint, number>([[x, 1]]); console.log(m.get(x), m.has(x), m.has(8n), m.size);`,
    pairs: `const m = new Map<bigint, number>([[x, 1], [3n, 2], [x, 3]]); console.log(m.size, m.get(x), [...m.keys()].length, m);`,
    element: `const s = new Set<bigint>([x, x, 3n]); console.log(s.size, s.has(x), s.has(3n));`,
    convert: `console.log(BigInt(x));`,
    asUintN: `console.log(BigInt.asUintN(8, x));`,
    asIntN: `console.log(BigInt.asIntN(-1, x));`,
    toString: `console.log(x.toString(), x.toString(2));`,
    valueOf: `console.log(x.valueOf());`,
    toLocaleString: `console.log(x.toLocaleString("en-US"));`,
    dataView: `const d = new DataView(new ArrayBuffer(8)); d.setBigInt64(0, x); console.log(d.getBigInt64(0));`,
    dataViewOffset: `const d = new DataView(new ArrayBuffer(8)); d.setBigInt64(-1, x);`,
  }),
  symbol: both("symbol", `Symbol.for("s")`, {
    print: `console.log(x); console.log("v", x, [x], { x });`,
    description: `console.log(x.description);`,
    toString: `console.log(x.toString());`,
    valueOf: `console.log(x.valueOf());`,
    keyFor: `console.log(Symbol.keyFor(x));`,
    key: `const m = new Map<symbol, number>([[x, 1]]); console.log(m.get(x), m.has(Symbol.for("t")), m.size);`,
    pairs: `const m = new Map<symbol, number>([[x, 1], [Symbol.for("t"), 2], [x, 3]]); console.log(m.size, m.get(x), [...m.keys()].length, m);`,
    element: `const s = new Set<symbol>([x, x]); console.log(s.size, s.has(x), [...s].length, s);`,
    elementAdded: `const s = new Set<symbol>(); s.add(x).add(Symbol.for("t")); console.log(s.size, s.has(x), s);`,
    unknown: `const f = (p: unknown): void => console.log(typeof p, p === undefined, p); f(x);`,
  }),
  "the receiver is tested before the arguments run": `${HEAD}let um: Map<string, number>; const missMap = (): Map<string, number> => { console.log("receiver"); return um; };
let us: Set<string>; const missSet = (): Set<string> => { console.log("receiver"); return us; };
const arg = (s: string): string => { console.log("argument", s); return s; };
caught("get", () => { console.log(missMap().get(arg("k"))); });
caught("set", () => { missMap().set(arg("k"), arg("v").length); });
caught("has", () => { console.log(missSet().has(arg("k"))); });
async function later(m: Map<string, number>): Promise<void> {
  try { console.log(m.get(await Promise.resolve(arg("k")))); } catch (e) { console.log((e as Error).message); }
}
later(new Map([["k", 1]])).then(() => later(um)).then(() => { um = new Map(); us = new Set(); });
`,
  "a variable left empty on a later pass": `for (let i = 0; i < 2; i++) {
  let b: bigint | undefined = undefined; let s: symbol | undefined = undefined;
  if (i === 0) { b = 5n; s = Symbol.for("s"); }
  console.log(b!, "#" + b!, [b!].join("-")); console.log(s!);
}
let late!: bigint; const read = (): string => "" + late; console.log(read(), [late].join("-"), late); late = 1n; console.log(read());
`,
  "a missing key of a Record: map var": `const v: Record<string, Map<string, number>> = { x: new Map([["k", 1]]) }; console.log(v.x!.get("k"), v.y === undefined);
try { console.log(v.y!.get("k")); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: map get": `const r: Record<string, Map<string, number>> = { x: new Map([["k", 1]]) }; const f = (): Record<string, Map<string, number>> => r;
try { console.log(f().y!.get("k")); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: map size": `const v: Record<string, Map<string, number>> = {};
try { console.log(v.y!.size); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: map iter": `const r: Record<string, Map<string, number>> = { x: new Map([["k", 1]]) }; const f = (): Record<string, Map<string, number>> => r;
try { for (const [k] of f().y) console.log(k); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: set": `const v: Record<string, Set<number>> = {};
try { console.log(v.y!.has(1)); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: big plus": `const v: Record<string, bigint> = {};
try { console.log(v.y + 1n); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: big inc": `const v: Record<string, bigint> = {};
try { v.y += 1n; console.log(v); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: big print": `const v: Record<string, bigint> = {};
try { console.log(v.y); } catch (e) { console.log((e as Error).message); }`,
  "a missing key of a Record: big eq": `const v: Record<string, bigint> = {};
try { console.log(v.y === 1n); } catch (e) { console.log((e as Error).message); }`,
  "the starting elements of a WeakSet and a WeakMap": `${HEAD}const key = { a: 1 };
let u: { a: number }; const miss = (): { a: number } => u;
function use(x: { a: number }): void {
  caught("set", () => { console.log(new WeakSet<object>([key, x]).has(x)); });
  caught("map", () => { console.log(new WeakMap<object, number>([[key, 1], [x, 2]]).get(x)); });
}
use(key); use(miss()); console.log("end"); u = key;
`,
  "an element past the end of an array": `const bigs: bigint[] = []; const big = 10n;
console.log(bigs[0] === big, Object.is(bigs[0], big), bigs[0] === bigs[1]);
const marks: symbol[] = []; console.log(marks[0], marks[0] === Symbol.for("s"));
const maps: Map<string, number>[] = []; try { console.log(maps[0]!.size); } catch (e) { console.log((e as Error).message); }
`,
  "both operands run before a mixed operator throws": `${HEAD}let u: bigint; const miss = (): bigint => { console.log("left"); return u; };
const right = (n: bigint): bigint => { console.log("right"); return n; };
caught("add", () => { console.log(miss() + right(1n)); });
caught("divide", () => { console.log(miss() / right(0n)); });
caught("swapped", () => { console.log(right(1n) - miss()); });
caught("reassigned", () => { let x = u; console.log(x + (x = 1n)); });
caught("reassigned present", () => { let x = 5n; console.log(x + (x = 1n), x); });
u = 1n;
`,
};

describe("a missing value's readers answer as Node", () => {
  for (const [name, text] of Object.entries(PROGRAMS)) {
    test(name, async () => {
      const id = name.replace(/\W+/g, "-");
      const file = source(id, text);
      const node = (await run(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8" })).stdout;
      const wasm = await runWasm(await build(id, file, "wasm"));
      expect(String(wasm.stderr) + String(wasm.stdout)).toBe(node);
      const native = await run(await build(id, file, "wasm-native"), [], { encoding: "utf8" });
      expect(native.stderr + native.stdout).toBe(node);
    }, 240_000);
  }
});

const STOP = "a bigint operator over a value holding undefined (Node answers a number, which this bigint-typed result cannot hold — SEMANTICS.md S119)";

describe("a bigint operator that Node answers with a number stops by name", () => {
  const rows: Record<string, string> = {
    negate: "console.log(-x);",
    complement: "console.log(~x);",
    postfix: "x++; console.log(x);",
    prefix: "console.log(--x);",
    field: "const o = { f: x }; o.f++; console.log(o.f);",
    "both sides": "console.log(x + x);",
  };
  for (const [name, body] of Object.entries(rows)) {
    test(name, async () => {
      const id = `stop-${name.replace(/\W+/g, "-")}`;
      const file = source(id, `let u: bigint; const miss = (): bigint => u;
function use(x: bigint): void { try { ${body} } catch { console.log("caught"); } }
use(7n); use(miss()); console.log("not reached"); u = 1n;
`);
      const present = name === "both sides" ? "14n" : { negate: "-7n", complement: "-8n", postfix: "8n", prefix: "6n", field: "8n" }[name];
      const wasm = await runWasmToTrap(await build(id, file, "wasm"));
      expect(String(wasm.stdout)).toBe(`${present}\n`);
      expect(String(wasm.stderr)).toContain(STOP);
      const native = await run(await build(id, file, "wasm-native"), [], { encoding: "utf8" }).then(
        () => { throw new Error("the native program did not stop"); },
        (e: { stdout: string; stderr: string }) => e,
      );
      expect(native.stdout).toBe(`${present}\n`);
      expect(native.stderr).toContain(STOP);
    }, 240_000);
  }
});
