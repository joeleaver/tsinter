/* A statement that accesses an opening tuple again and again is emitted
 * under one closed test (backend record/tuple-regions.ts). These rows hold
 * each way that test could be wrong: a tuple opened, resized or undefined
 * when the statement starts, one opened or replaced while it runs. Compared
 * with Node on both lanes (u3u4-rows.ts). */
import { describe, expect, test, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { compile } from "../src/index.js";
import { defineRows, type Row } from "./u3u4-rows.js";

const ts = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};`, ...more });

const ROWS: Row[] = [
  ts("R01 closed, opened, and one of each", `type V = [number, number];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const p: V = [1, 2];
const q: V = [10, 20];
console.log(add(p, q));
const a: number[] = q;
a[1] = 30;
console.log(add(p, q), add(q, p), add(q, q));`),
  ts("R02 a loop writing a closed tuple, then the opened one", `function run(v: [number, number], n: number): void {
  for (let k = 0; k < n; k++) { v[0] = v[0] + k; v[1] = v[1] - v[0] * 0.5; }
}
const t: [number, number] = [0, 0];
run(t, 5);
console.log(t);
const a: number[] = t;
run(t, 5);
console.log(t, a);`),
  ts("R03 the tuple opened inside the loop", `function run(t: [number, number]): number[] {
  let a: number[] = [];
  for (let k = 0; k < 4; k++) {
    if (k === 2) a = t;
    t[0] = t[0] + 1;
    t[1] = t[1] + t[0];
    if (k > 2) a[0] = 100;
  }
  return a;
}
const t: [number, number] = [1, 2];
console.log(run(t), t);`),
  ts("R04 the tuple opened by a call inside the loop", `const t: [number, number] = [1, 2];
let a: number[] = [];
const open = (): number => { a = t; a[0] = 50; return 1; };
function run(v: [number, number]): void {
  for (let k = 0; k < 3; k++) { v[0] = v[0] + open(); v[1] = v[1] + v[0]; }
}
run(t);
console.log(t, a);`),
  ts("R05 the local replaced inside the loop", `function run(one: [number, number], two: [number, number]): number {
  let v = one;
  let s = 0;
  for (let k = 0; k < 4; k++) { s += v[0] * v[1]; v[0] = s; v = two; }
  return s;
}
const one: [number, number] = [1, 2];
const two: [number, number] = [3, 4];
const a: number[] = two;
a[1] = 5;
console.log(run(one, two), one, two, a);`),
  ts("R06 shorter than its type", `const t: [number, number] = [1, 2];
const a: number[] = t;
const sum = (v: [number, number]): number => v[0] + v[1] + v[0];
console.log(sum(t));
a.length = 1;
console.log(sum(t));`),
  ts("R07 a slot that holds undefined", `const list: [number, number][] = [[1, 2]];
const a: number[] = list[0]!;
const sum = (v: [number, number]): number => v[0] * v[0] + v[1] * v[1];
console.log(sum(list[0]!), a.length);
try { console.log(sum(list[5]!)); } catch (e) { console.log((e as Error).message); }`),
  ts("R08 two names for one tuple", `const t: [number, number] = [1, 2];
const u = t;
const mix = (x: [number, number], y: [number, number]): void => { for (let k = 0; k < 3; k++) { x[0] = y[0] + 1; y[1] = x[1] * 2; } };
mix(t, u);
console.log(t, u);
const a: number[] = u;
mix(t, u);
console.log(a);`),
  ts("R09 breaks, returns and nested loops", `function find(v: [number, number], n: number): number {
  outer: for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (v[0] * i + v[1] * j === 11) return i * 10 + j;
      if (j > i) continue outer;
      if (i > 8) break outer;
    }
  }
  return v[0] > v[1] ? v[0] : v[1];
}
const t: [number, number] = [3, 5];
console.log(find(t, 9), find(t, 1));
const a: number[] = t;
console.log(find(t, 9), find(t, 1), a.length);`),
  ts("R10 the elements run in order in a literal", `const log: string[] = [];
const n = (x: number): number => { log.push("n" + x); return x; };
const t: [number, number] = [n(1), n(2)];
const a: number[] = t;
const u: [number, number] = [n(3), t[0] + a.push(9)];
console.log(log.join(), u, a);`),
  ts("R11 a tuple slot that also holds arrays", `declare function get(): [number, number];
const list: number[] = [1, 2];
(globalThis as any).get = (): number[] => list;
function run(v: [number, number]): number { for (let k = 0; k < 3; k++) { v[0] = v[0] + v[1]; v[1] = v[1] + k; } return v[0]; }
const t: [number, number] = [1, 2];
console.log(run(t), run(get()), t, list);`),
];

defineRows("one closed test for a statement", ROWS);

/** For each statement kind emitted under one test in `src`, how often. */
async function regions(src: string): Promise<Record<string, number>> {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-tuple-regions-"));
  const walk = Assembler.prototype.walkTupleRegion;
  const made: Record<string, number> = {};
  const spy = vi.spyOn(Assembler.prototype, "walkTupleRegion").mockImplementation(function (this: Assembler, s) {
    const split = walk.call(this, s);
    if (split) made[s.kind] = (made[s.kind] ?? 0) + 1;
    return split;
  });
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `${src}\nexport {};\n`);
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    if (!res.ok) throw new Error("refused");
    return made;
  } finally {
    spy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("one closed test for a statement: which statements", () => {
  const T = "const t: [number, number] = [1, 2];\nlet a: number[] = t;\n";
  test("a loop that writes a tuple, tested once before it", async () => {
    expect(await regions(`${T}function run(v: [number, number], n: number): void { for (let k = 0; k < n; k++) { v[0] = v[0] + k; } }\nrun(t, 3);\nconsole.log(a);`)).toEqual({ for: 1 });
  });
  test("not a loop that opens the tuple", async () => {
    expect((await regions(`${T}function run(v: [number, number]): void { for (let k = 0; k < 3; k++) { a = v; v[0] = k; } }\nrun(t);\nconsole.log(a);`)).for).toBeUndefined();
  });
  test("not a loop that calls a function", async () => {
    expect((await regions(`${T}const f = (): number => { a = t; return 1; };\nfunction run(v: [number, number]): void { for (let k = 0; k < 3; k++) { v[0] = f(); } }\nrun(t);\nconsole.log(a);`)).for).toBeUndefined();
  });
  test("nothing where no tuple opens", async () => {
    expect(await regions("const t: [number, number] = [1, 2];\nfunction run(v: [number, number]): void { for (let k = 0; k < 3; k++) { v[0] = v[0] + k; } }\nrun(t);\nconsole.log(t);")).toEqual({});
  });
});
