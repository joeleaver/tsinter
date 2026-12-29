/* GH #1199 in a program without the shared checks (SEMANTICS.md S175, S119):
 * the readers of a missing Map, Set, WeakMap, WeakSet, bigint or symbol, where
 * a stream's hook may throw a value that is no Error.
 *
 *  - over a present value the test for a missing one changes nothing: the
 *    function that ran the hook goes on;
 *  - a missing one throws Node's TypeError where a `catch` of the same function
 *    takes it, and an async function rejects;
 *  - everywhere else the program ends there by name. It trapped there before.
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

const CAUGHT = Object.entries(FAMILIES).map(([id, f]): Row => ({ id: `caught-${id}`, src: `${f.head}${each(Object.values(f.ops), (op, i) => `function f${i}(): void { try { ${op.replaceAll("X", "miss()")} console.log("ran on"); } catch (e) { console.log(String(e)); } console.log("f${i}"); }
f${i}();`)}
console.log("end");` }));

const MAP = FAMILIES["map"]!.head;
const GET = `console.log(miss().get("k"));`;
/** Elsewhere: caught on the way, as in Node. */
const TAKEN: Row[] = [
  { id: "an object key", src: `${head("WeakMap<object, number>", "new WeakMap<object, number>()")}const key = {}; function f(): void { try { console.log(miss().get(key)); } catch (e) { console.log(String(e)); } console.log("f"); } f();` },
  { id: "a finally, then a catch", src: `${MAP}function f(): void { try { try { ${GET} } finally { console.log("finally"); } } catch (e) { console.log(String(e)); } console.log("f"); } f();` },
  { id: "a catch that throws, in a function only the program calls", src: `${MAP}function f(): void { try { ${GET} } catch { throw new Error("mine"); } } try { f(); } catch (e) { console.log(String(e)); }` },
  { id: "in a callback", src: `${MAP}[1, 2].forEach((n) => { try { ${GET} } catch (e) { console.log(n, String(e)); } }); console.log("end");` },
  { id: "out of a forEach's callback", src: `${MAP}try { [1].forEach(() => { ${GET} }); console.log("ran on"); } catch (e) { console.log(String(e)); }` },
  { id: "in a listener", src: `${MAP}const r = new Readable({ read() {} }); r.on("data", () => {});
r.on("pause", () => { try { ${GET} } catch { console.log("caught"); } }); r.pause(); console.log("end");` },
  { id: "in an async function", src: `${MAP}async function f(): Promise<void> { await null; try { ${GET} } catch (e) { console.log(String(e)); } console.log("f"); } void f(); console.log("end");` },
  { id: "an async function rejects", src: `${MAP}async function f(): Promise<void> { ${GET} console.log("ran on"); } f().catch((e) => { console.log(String(e)); }); console.log("end");` },
  { id: "an async caller catches", src: `${MAP}async function f(): Promise<void> { await null; ${GET} } async function g(): Promise<void> { try { await f(); } catch (e) { console.log(String(e)); } } void g(); console.log("end");` },
  // The range is asked first, and has its own error.
  { id: "a width out of range", src: `${FAMILIES["bigint"]!.head}function f(): void { console.log(BigInt.asIntN(-1, miss())); } try { f(); } catch (e) { console.log(e instanceof RangeError); }` },
];

const text = /Cannot read properties of undefined \(reading 'get'\) \(Node throws a catchable TypeError — SEMANTICS\.md S175\)/;
/** Nobody in the function takes it: the program ends there by name. */
const ENDS: Row[] = [
  { id: "nobody-catches", exit: 1, fence: { text, stdout: "start\n" }, src: `${MAP}function f(): void { ${GET} console.log("ran on"); } console.log("start"); f(); console.log("after");` },
  { id: "the-caller-catches", fence: { text, stdout: "start\n" }, src: `${MAP}function f(): void { ${GET} console.log("ran on"); } console.log("start"); try { f(); } catch (e) { console.log(String(e)); }` },
  { id: "a-finally-alone", exit: 1, fence: { text, stdout: "start\n" }, src: `${MAP}let n = 0; function f(): void { try { ${GET} } finally { n++; } console.log("ran on"); } console.log("start"); f(); console.log("after");` },
  { id: "in-a-catch", exit: 1, fence: { text, stdout: "start\n" }, src: `${MAP}function f(): void { try { throw new Error("e"); } catch { ${GET} } console.log("ran on"); } console.log("start"); f(); console.log("after");` },
  { id: "after-the-argument", fence: { text, stdout: "start\n" }, src: `${MAP}const quiet = (on: boolean): string => { if (!on) throw new Error("arg"); return "k"; };
function f(): void { console.log(miss().get(quiet(true))); } console.log("start"); try { f(); } catch (e) { console.log(String(e)); }` },
  { id: "callback-uncaught", fence: { text, stdout: "start\n" }, src: `${MAP}console.log("start"); try { [1, 2].sort(() => { ${GET} return 0; }); console.log("ran on"); } catch (e) { console.log(String(e)); }` },
  { id: "generator", fence: { text, stdout: "1\n" }, src: `${MAP}function* g(): Generator<number> { yield 1; ${GET} } try { for (const n of g()) console.log(n); } catch (e) { console.log(String(e)); }` },
  // pause() doesn't say that its listener threw, so what the catch throws on
  // would be noticed too late.
  { id: "a-listener-throws-on", exit: 1, fence: { text, stdout: "start\n" }, src: `${MAP}const r = new Readable({ read() {} }); r.on("data", () => {});
r.on("pause", () => { try { ${GET} } catch (e) { throw e; } }); function f(): void { r.pause(); console.log("ran on"); } console.log("start"); f();` },
  { id: "weak-symbol", fence: { text: /Invalid value used in weak set \(Node throws/, stdout: "start\n" }, src: `${FAMILIES["symbol"]!.head}function f(): void { ws.add(miss()); } console.log("start"); try { f(); } catch (e) { console.log(String(e)); }` },
];

/** Operands after the missing one may end the program, or the function, in a
 * way that it takes; so a missing value nobody catches waits for them. */
const ARG = `const quiet = (on: boolean): string => { if (!on) throw new Error("arg"); return "k"; };
const bad = <T>(v: T): T => { if (process.argv.length < 9) throw new Error("arg"); return v; };
`;
const late = (id: string, family: string, call: string): Row => ({ id, src: `${FAMILIES[family]!.head}${ARG}function f(): void { ${call} } try { f(); } catch { console.log("caught"); } console.log("end");` });
const LATE: Row[] = [
  late("argument-throws-get", "map", `console.log(miss().get(bad("k")));`),
  late("argument-throws-chained", "map", `console.log(miss().set("z", bad(1)).size);`),
  late("argument-throws-forEach", "map", `miss().forEach(bad((v: number) => { console.log(v); }));`),
  late("argument-throws-add", "set", `miss().add(bad("k"));`),
  late("argument-throws-union", "set", `console.log(miss().union(bad(other)).size);`),
  late("argument-throws-weak", "weak-map", `miss().set(key, bad(1));`),
  late("argument-throws-radix", "bigint", `console.log(miss().toString(bad(2)));`),
  // The operation refuses another operand before it touches the missing one.
  late("radix-out-of-range", "bigint", `const n = 99; console.log(miss().toString(n));`),
  late("zero-divisor", "bigint", `const zero = 0n; console.log(miss() / zero);`),
  late("zero-divisor-rem", "bigint", `const zero = 0n; console.log(miss() % zero);`),
  late("negative-exponent", "bigint", `const minus = -1n; console.log(miss() ** minus);`),
  { id: "weak-key", src: `${head("WeakMap<object, number>", "new WeakMap<object, number>()")}const k: any = JSON.parse("5"); function f(): void { miss().set(k, 1); } try { f(); } catch { console.log("caught"); } console.log("end");` },
  // The argument's own check raises what the hook left.
  late("argument-raises-the-pending", "map", `hook().read(); console.log(u.get(quiet(true)));`),
  { id: "argument-exits", src: `${MAP}const quit = (): string => { if (process.argv.length < 9) process.exit(0); return "k"; }; function f(): void { console.log(miss().get(quit())); } try { f(); } catch {}` },
  { id: "argument-yields", src: `${MAP}function* g(): Generator<number, void, string> { console.log(miss().get(yield 1)); } const i = g(); try { i.next("k"); } catch {} console.log("end");` },
];

/** `u` is read in place: after a call of `miss()` the callers would ask. */
const READ = `console.log(u.get("k"));`;
/** A hook's value is pending: it is reported, not lost or replaced. */
const said = /^Uncaught plain\ntsinter: unsupported: Cannot read properties of undefined \(reading 'get'\).*S175\)/;
const pending = (id: string, src: string, stdout = "start\n"): Row => ({ id, src: `${MAP}console.log("start");\n${src}`, gap: { issue: "SEMANTICS.md S175", stdout, raises: said } });
const PENDING: Row[] = [
  pending("pending-caught-here", `function f(): void { try { hook().read(); ${READ} } catch (e) { console.log(String(e)); } } f(); console.log("end");`),
  pending("pending-caught-by-the-caller", `function f(): void { hook().read(); ${READ} } try { f(); } catch (e) { console.log(String(e)); }`),
  pending("pending-from-the-caller", `function f(): void { ${READ} } function go(): void { hook().read(); f(); } try { go(); } catch (e) { console.log(String(e)); }`),
  pending("pending-finally", `let n = 0; function f(): void { try { hook().read(); ${READ} } finally { n++; } } try { f(); } catch (e) { console.log(String(e)); }`),
  pending("pending-callback", `function f(): void { hook().read(); [1].forEach(() => { try { ${READ} } catch (e) { console.log(String(e)); } }); } f(); console.log("end");`),
  pending("pending-async", `async function f(): Promise<void> { hook().read(); ${READ} } f().catch((e) => { console.log(String(e)); }); console.log("end");`),
];

describe.each(["wasm", "wasm-native"] as const)("a program without the shared checks (%s)", (lane) => {
  test.each(PRESENT)("goes on: $id", (row) => check(row, lane), 60_000);
  test.each(CAUGHT)("throws: $id", (row) => check(row, lane), 60_000);
  test.each(TAKEN)("throws: $id", (row) => check({ ...row, id: row.id.replaceAll(" ", "-") }, lane), 60_000);
  test.each(LATE)("the arguments run: $id", (row) => check(row, lane), 60_000);
  test.each(ENDS)("ends by name: $id", (row) => check(row, lane), 60_000);
  test.each(PENDING)("says what was pending: $id", (row) => check(row, lane), 60_000);
});

test("each family has a missing value", () => {
  for (const f of Object.values(FAMILIES)) for (const op of Object.values(f.ops)) expect(op).toMatch(/\bX\b/);
});
