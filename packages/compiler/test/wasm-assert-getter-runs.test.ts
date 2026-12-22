/* GH #884: a typed deep comparison runs getters as often, and in the
 * order, Node does. Identical references are never read; a failed assertion
 * runs them again for the message (inspect with getters: true). Rows print
 * the getter log and the message's first line (the diff body is S054). */
import { describeRows, type Row } from "./stdlib-batch-harness.js";

const PRELUDE = `import assert from "node:assert";
const log: string[] = [];
function run(label: string, f: () => void): void {
  log.length = 0;
  try { f(); console.log(label, "pass", log.join(",")); }
  catch (e) { console.log(label, "throw", log.join(","), (e as Error).message.split("\\n")[0]); }
}
`;
const ONE = `interface T { a: number; u: number }
const make = (tag: string, a: number): T => ({ a, get u(): number { log.push(tag); return 2; } });
const g = make("g", 1), h = make("h", 9), j = make("j", 1);
`;
const row = (id: string, src: string): Row => ({ id, nodeTypes: true, src: PRELUDE + src });

const ROWS: Row[] = [
  row("AG-1 the same object on both sides runs no getter; notDeepStrictEqual's failure runs it once", ONE + `run("same", () => assert.deepStrictEqual(g, g));
run("not", () => assert.notDeepStrictEqual(g, g));
run("not-msg", () => assert.notDeepStrictEqual(g, g, "custom"));
run("nested", () => assert.deepStrictEqual([g], [g]));`),
  row("AG-2 failures run the getters of both operands again, with or without a message", ONE + `const data: T = { a: 1, u: 5 };
run("a", () => assert.deepStrictEqual(g, h));
run("a-msg", () => assert.deepStrictEqual(g, h, "boom"));
run("u", () => assert.deepStrictEqual(g, data));
run("u-rev", () => assert.deepStrictEqual(data, g));
run("eq", () => assert.deepStrictEqual(g, j));
run("not-eq", () => assert.notDeepStrictEqual(g, j));
run("not-eq-msg", () => assert.notDeepStrictEqual(g, j, "custom"));
run("msg-read-first", () => assert.deepStrictEqual(g, h, "n=" + log.length));
run("arr", () => assert.deepStrictEqual([g, g], [g, h]));
run("map", () => assert.deepStrictEqual(new Map([["k", g]]), new Map([["k", h]])));`),
  row("AG-3 a getter declared before the member that differs is read by the comparison too", `interface U { u: number; z: number }
const make = (tag: string, z: number): U => ({ get u(): number { log.push(tag); return 2; }, z });
run("before", () => assert.deepStrictEqual(make("g", 1), make("h", 9)));`),
  row("AG-4 getters answering objects, arrays, NaN and -0; a fresh value each read", `interface P { p: number[]; q: { z: number }; k: number; s: number }
const make = (tag: string, k: number): P => ({
  get p(): number[] { log.push(tag + "p"); return [1, NaN]; },
  get q(): { z: number } { log.push(tag + "q"); return { z: -0 }; },
  k,
  get s(): number { log.push(tag + "s"); return NaN; },
});
const p = make("g", 1);
run("eq", () => assert.deepStrictEqual(p, make("h", 1)));
run("ne", () => assert.deepStrictEqual(p, make("h", 3)));
run("same", () => assert.deepStrictEqual(p, p));
let n = 0;
interface V { v: number; w: number }
const vary: V = { get v(): number { n++; log.push("v" + n); return n; }, w: 1 };
run("vary-same", () => assert.deepStrictEqual(vary, vary));
run("vary-data", () => assert.deepStrictEqual(vary, { v: 0, w: 1 } as V));`),
  row("AG-5 a getter that throws: the first comparison to throw is run twice, and inspecting swallows", `interface T { t: number; w: number }
const bad: T = { get t(): number { log.push("t"); throw new Error("boom"); }, w: 1 };
run("same", () => assert.deepStrictEqual(bad, bad));
run("first", () => assert.deepStrictEqual(bad, { t: 1, w: 1 } as T));
run("second", () => assert.deepStrictEqual(bad, { t: 1, w: 2 } as T));
let q = 0;
const late: T = { get t(): number { log.push("late"); if (q++ > 0) throw new Error("again"); return 1; }, w: 1 };
run("in-message", () => assert.deepStrictEqual(late, { t: 1, w: 2 } as T));`),
  row("AG-6 objects that hold themselves, and a getter chain", `interface N { n: N | null; x: number }
const make = (tag: string, x: number): N => {
  const o: N = { n: null, get x(): number { log.push(tag); return x; } };
  o.n = o;
  return o;
};
const a = make("g", 1);
run("same", () => assert.deepStrictEqual(a, a));
run("eq", () => assert.deepStrictEqual(a, make("h", 1)));
run("ne", () => assert.deepStrictEqual(a, make("h", 2)));
run("not", () => assert.notDeepStrictEqual(a, make("h", 1)));
interface O { o: O | null; d: number }
const chain = (i: number): O => ({ get o(): O | null { log.push("o" + i); return i < 3 ? chain(i + 1) : null; }, d: i });
run("chain", () => assert.deepStrictEqual(chain(0), chain(1)));`),
  row("AG-7 util.isDeepStrictEqual never reads identical references and never inspects", `import { isDeepStrictEqual } from "node:util";
` + ONE + `run("iso", () => console.log(isDeepStrictEqual(g, g), isDeepStrictEqual(g, j), isDeepStrictEqual(g, h), isDeepStrictEqual([g], [g])));`),
  row("AG-8 NaN and -0 inside one object stay equal to themselves", `const o = { n: NaN, z: -0, get g(): number { log.push("g"); return NaN; } };
run("same", () => assert.deepStrictEqual(o, o));
run("not", () => assert.notDeepStrictEqual(o, o));`),
];

describeRows("assert deep equality: getter runs (GH #884)", ROWS);
