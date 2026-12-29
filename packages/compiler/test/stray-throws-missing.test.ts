/* GH #1199 in a program without the shared checks (SEMANTICS.md S175, S119):
 * the readers of a missing Map, Set, WeakMap, WeakSet, bigint or symbol, where
 * a stream's hook may throw a value that is no Error.
 *
 *  - over a present value they do what Node does, and the function that ran
 *    the hook goes on;
 *  - a missing one isn't tested for: the program ends at a null trap, or, over
 *    `BigInt(x)`, may go on with the missing value (GH #1259). Those rows say
 *    what it prints, so that a change of it is seen.
 *
 * Each row runs on both lanes, against Node. */
import { describe, expect, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const IMPORT = `import { Readable } from "node:stream";\n`;
/** `hook().read()` leaves "plain" pending in the function that calls it; in
 * Node the stream's listener takes it. `x` is a value, `miss()` a missing one. */
const head = (type: string, value: string): string => `${IMPORT}const x = ${value}; let u: ${type}; if (process.argv.length > 9) u = x; const miss = (): ${type} => u;
const hook = (): Readable => { const s = new Readable({ read() { throw "plain"; } }); s.on("error", () => {}); return s; };
`;

/** For each type, its operations over X. After those in `own` the callers ask
 * for a throw of the operation's own (a loop's callback, a BigInt's range), so
 * the function that ran the hook ends there with a present value too: known
 * (S175), and only their missing value is run here. */
const FAMILIES: Record<string, { head: string; ops: Record<string, string>; own?: string[] }> = {
  map: {
    head: head("Map<string, number>", `new Map<string, number>([["k", 1]])`),
    ops: {
      get: `console.log(X.get("k"));`, set: `X.set("z", 1);`, chained: `console.log(X.set("z", 1).size);`, has: `console.log(X.has("k"));`,
      delete: `X.delete("z");`, size: `console.log(X.size);`, clear: `X.clear();`, of: `for (const [k, v] of X) console.log(k, v);`,
      keys: `for (const k of X.keys()) console.log(k);`, forEach: `X.forEach((v, k) => { console.log(k, v); });`,
    },
    own: ["of", "keys", "forEach"],
  },
  set: {
    head: `${head("Set<string>", `new Set<string>(["k"])`)}const other = new Set<string>(["j"]);\n`,
    ops: {
      add: `X.add("z");`, has: `console.log(X.has("k"));`, delete: `X.delete("z");`, size: `console.log(X.size);`, of: `for (const k of X) console.log(k);`,
      forEach: `X.forEach((k) => { console.log(k); });`, union: `console.log(X.union(other).size);`, "union's argument": `console.log(other.union(X).size);`,
    },
    own: ["of", "forEach"],
  },
  "weak-map": { head: `${head("WeakMap<symbol, number>", "new WeakMap<symbol, number>()")}const key = Symbol("key");\n`, ops: { set: "X.set(key, 1);", get: "console.log(X.get(key));" } },
  "weak-set": { head: `${head("WeakSet<symbol>", "new WeakSet<symbol>()")}const key = Symbol("key");\n`, ops: { add: "X.add(key);", has: "console.log(X.has(key));" } },
  bigint: {
    head: `${head("bigint", "5n")}const y = 3n; const dv = new DataView(new ArrayBuffer(16));\n`,
    ops: {
      add: "console.log(X + y);", right: "console.log(y * X);", text: "console.log(X.toString());",
      asIntN: "console.log(BigInt.asIntN(8, X));", setBigInt64: "dv.setBigInt64(0, X); console.log(dv.getUint8(7));",
    },
    own: ["right", "asIntN", "setBigInt64"],
  },
  symbol: {
    head: `${head("symbol", `Symbol("d")`)}const ws = new WeakSet<symbol>(), wm = new WeakMap<symbol, number>();\n`,
    ops: { text: "console.log(X.toString());", description: "console.log(X.description);", "weak-set": "ws.add(X);", "weak-map": "wm.set(X, 1);" },
  },
};
const each = (ops: string[], line: (op: string, i: number) => string): string => ops.map(line).join("\n");

const PRESENT = Object.entries(FAMILIES).map(([id, f]): Row => ({ id: `present-${id}`, src: `${f.head}${each(Object.keys(f.ops).filter((op) => !f.own?.includes(op)).map((op) => f.ops[op]!), (op, i) => `function f${i}(on: boolean): void { if (on) { ${op.replaceAll("X", "x")} } console.log("f${i}"); }
function go${i}(): void { const s = hook(); s.read(); f${i}(false); f${i}(true); console.log("after"); }
try { go${i}(); } catch {}`)}
console.log("end");` }));

/** Ends at the null trap: printed `stdout` first. The wasm lane's host says
 * nothing of a trap. */
const traps = (lane: Lane, stdout: string): Row["gap"] => ({ issue: "GH #1259", stdout, raises: lane === "wasm" ? /^$/ : /dereferencing a null pointer/ });
type Lane = "wasm" | "wasm-native";
/** Each operation alone over a missing value, in a function whose caller
 * catches: Node prints "caught". */
const missing = (lane: Lane): Row[] => Object.entries(FAMILIES).flatMap(([id, f]) => Object.entries(f.ops).map(([op, line]): Row => ({
  id: `missing-${id}-${op.replaceAll(/[ ']/g, "-")}`, gap: traps(lane, "start\n"),
  src: `${f.head}function f(): void { ${line.replaceAll("X", "miss()")} console.log("ran on"); }
console.log("start"); try { f(); } catch { console.log("caught"); } console.log("end");` })));

/** BigInt(x) hands the missing value on: what uses it traps, or it is printed
 * as "undefined" and the program runs to its end. */
const bigint = (lane: Lane): Row[] => {
  const row = (id: string, use: string, gap: Row["gap"]): Row => ({ id: `to-bigint-${id}`, gap, src: `${FAMILIES["bigint"]!.head}console.log("start"); try { ${use} } catch (e) { console.log(String(e)); } console.log("end");` });
  const runsOn = { issue: "GH #1259", stdout: "start\nundefined\nend\n" };
  return [
    row("printed", "console.log(BigInt(miss()));", traps(lane, "start\n")),
    row("operator", "console.log(BigInt(miss()) + 1n);", traps(lane, "start\n")),
    row("method", "console.log(BigInt(miss()).toString());", traps(lane, "start\n")),
    row("kept-first", "const b = BigInt(miss()); console.log(b);", runsOn),
    row("text", "console.log(String(BigInt(miss())));", runsOn),
  ];
};

describe.each(["wasm", "wasm-native"] as const)("a program without the shared checks (%s)", (lane) => {
  test.each(PRESENT)("goes on: $id", (row) => check(row, lane), 60_000);
  test.each(missing(lane))("isn't tested: $id", (row) => check(row, lane), 60_000);
  test.each(bigint(lane))("isn't tested: $id", (row) => check(row, lane), 60_000);
});

test("each family has a missing value", () => {
  for (const f of Object.values(FAMILIES)) for (const op of Object.values(f.ops)) expect(op).toMatch(/\bX\b/);
});
