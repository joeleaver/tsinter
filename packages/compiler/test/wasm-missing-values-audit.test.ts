/* The tables' "answers" against the emitted code (GH #1199, SEMANTICS.md
 * S119): where a table says an operation answers for a missing operand, no
 * path may use the operand's null before a test for it. null-trap-audit.ts
 * reads the wasm; the programs below are only compiled, never run. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { compile } from "../src/index.js";
import { auditNullTraps, type Audit } from "./null-trap-audit.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-null-traps-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const use = (type: string, body: string): string => `export {}; let u: ${type}; const miss = (): ${type} => u;
function use(x: ${type}, y: ${type}): void { ${body} }
use(miss(), miss()); u = miss();`;

const PROGRAMS: Record<string, string> = {
  "bigint compared": use("bigint", `console.log(x < y, x <= y, x > y, x >= y, x === y, x !== y, x < 2, 2 >= x);`),
  "bigint added": use("bigint", `console.log(x + y, x * y, x / y, x % y, x ** y);`),
  "bigint bits": use("bigint", `console.log(x & y, x | y, x ^ y, x << y, x >> y);`),
  "bigint stepped": use("bigint", `let a = x; a++; a += y; console.log(-a, ~a);`),
  "bigint as text": use("bigint", `console.log("#" + x, String(x), \`<\${x}>\`, [x, y].join("-"), x.toString(), x.toString(2));`),
  "bigint printed": use("bigint", `console.log("v", x, [x], { x });`),
  "bigint converted": use("bigint", `console.log(Number(x), BigInt(x), BigInt.asIntN(8, x), BigInt.asUintN(8, x));`),
  "bigint as condition": use("bigint", `if (x) console.log(1); console.log(!x, x ? 1 : 2);`),
  "bigint key": use("bigint", `const m = new Map<bigint, number>([[x, 1]]); m.set(y, 2); console.log(m.get(x), m.has(y), m.delete(x));`),
  "bigint element": use("bigint", `const s = new Set<bigint>([x]); s.add(y); console.log(s.has(x), s.delete(y));`),
  "bigint in an array": use("bigint", `const a = [x, y]; console.log(a.includes(x), a.indexOf(y), Object.is(x, y));`),
  "symbol key": use("symbol", `const m = new Map<symbol, number>([[x, 1]]); m.set(y, 2); console.log(m.get(x), m.has(y), m.delete(x));`),
  "symbol element": use("symbol", `const s = new Set<symbol>([x]); s.add(y); console.log(s.has(x), x === y);`),
  "symbol read": use("symbol", `console.log(x, x.description, x.toString(), Symbol.keyFor(x));`),
  "weak symbol key": use("symbol", `const m = new WeakMap<symbol, number>(); m.set(x, 1); console.log(m.get(x), m.has(y), m.delete(x));`),
  "weak symbol element": use("symbol", `const s = new WeakSet<symbol>(); s.add(x); console.log(s.has(x), s.delete(y));`),
  "Map read": use("Map<string, number>", `console.log(x.get("k"), x.has("k"), x.size, x.set("k", 1).size, x.delete("k")); x.clear();`),
  "Map iterated": use("Map<string, number>", `for (const [k, v] of x) console.log(k, v); for (const k of y.keys()) console.log(k); x.forEach((v) => console.log(v));`),
  "Set read": use("Set<string>", `console.log(x.has("k"), x.size, x.add("k").size, x.delete("k")); x.clear();`),
  "Set iterated": use("Set<string>", `for (const v of x) console.log(v); console.log([...y]); x.forEach((v) => console.log(v));`),
  "string key": use("string", `const m = new Map<string, number>([[x, 1]]); console.log(m.get(y), m.has(x), x === y, x + y, x < y);`),
  "object element": use("{ a: number }", `const s = new Set<{ a: number }>([x]); console.log(s.has(y), x === y, x);`),
  "promise awaited": use("Promise<number>", `void (async () => { console.log(await x); })();`),
  "bigint as unknown": use("bigint", `const f = (p: unknown): void => console.log(typeof p, p); f(x);`),
};

async function auditOf(name: string): Promise<Audit> {
  const file = join(scratch, `${name.replace(/\W+/g, "-")}.ts`);
  writeFileSync(file, PROGRAMS[name]!);
  return auditNullTraps(async () => {
    const res = await compile(file, { outPath: `${file}.wasm`, outDir: scratch, backend: "wasm" });
    if (!res.ok) throw new Error(`${name} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  });
}

for (const name of Object.keys(PROGRAMS)) {
  test(name, async () => {
    const { followed, findings } = await auditOf(name);
    expect(findings).toEqual([]);
    expect(followed).toBeGreaterThan(0);
  }, 60_000);
}

test("the audit sees a check that is gone", async () => {
  const proto = Assembler.prototype;
  const real = proto.emitPresent;
  proto.emitPresent = function (e) {
    this.walkExpr(e.value);
  };
  try {
    const { findings } = await auditOf("Map read");
    expect(findings.join("\n")).toMatch(/present value\[0\] : map -> /);
  } finally {
    proto.emitPresent = real;
  }
}, 60_000);
