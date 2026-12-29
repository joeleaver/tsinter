/* GH #1199 (SEMANTICS.md S119): who catches the TypeError of a missing value.
 * One program for each kind reads it with the `catch` in the same function, in
 * the caller, behind a `finally`, in a callback, a listener, a generator and in
 * async code; another reads it where nobody catches. */
import type { Row } from "./two-lane-rows.js";

const KINDS: Record<string, { type: string; value: string; setup?: string; use: string }> = {
  map: { type: "Map<string, number>", value: "new Map<string, number>()", use: `console.log(miss().get("k"));` },
  set: { type: "Set<string>", value: "new Set<string>()", use: `console.log(miss().add("k").size);` },
  "weak-map": { type: "WeakMap<object, number>", value: "new WeakMap<object, number>()", use: "miss().set({}, 1);" },
  "weak-set": { type: "WeakSet<object>", value: "new WeakSet<object>()", use: "console.log(miss().has({}));" },
  "weak-key": { type: "symbol", value: `Symbol("d")`, setup: "const weak = new WeakMap<symbol, number>();", use: "weak.set(miss(), 1);" },
  bigint: { type: "bigint", value: "5n", use: "console.log(miss() + 1n);" },
  "to-bigint": { type: "bigint", value: "5n", use: "console.log(BigInt(miss()));" },
  symbol: { type: "symbol", value: `Symbol("d")`, use: "console.log(miss().toString());" },
};

export const PLACES: Row[] = Object.entries(KINDS).flatMap(([id, { type, value, setup, use }]): Row[] => {
  const head = `import { EventEmitter } from "node:events";
let u: ${type}; if (process.argv.length > 9) u = ${value}; const miss = (): ${type} => u; ${setup ?? ""}
const say = (where: string, e: unknown): void => { console.log(where, e instanceof TypeError, String(e)); };
function bare(): void { ${use} console.log("ran on"); }
`;
  return [
    { id: `${id}-caught`, src: `${head}
function same(): void { try { ${use} console.log("ran on"); } catch (e) { say("same", e); } console.log("after"); } same();
try { bare(); console.log("ran on"); } catch (e) { say("caller", e); }
function between(): void { bare(); console.log("ran on"); } try { between(); } catch (e) { say("caller's caller", e); }
function last(): void { try { ${use} console.log("ran on"); } finally { console.log("finally"); } console.log("ran on"); } try { last(); } catch (e) { say("finally", e); }
function inside(): void { try { throw new Error("first"); } catch { ${use} console.log("ran on"); } } try { inside(); } catch (e) { say("in a catch", e); }
[1, 2].forEach((n) => { try { ${use} } catch (e) { say("callback " + n, e); } });
try { [1, 2].forEach(() => { ${use} console.log("ran on"); }); } catch (e) { say("out of a callback", e); }
try { [2, 1].sort(() => { ${use} return 0; }); console.log("ran on"); } catch (e) { say("out of sort", e); }
const on = new EventEmitter(); on.on("x", () => { ${use} console.log("ran on"); }); try { on.emit("x"); console.log("ran on"); } catch (e) { say("listener", e); }
function* some(): Generator<number> { yield 1; ${use} yield 2; } try { for (const n of some()) console.log(n); } catch (e) { say("generator", e); }
async function waits(): Promise<void> { await null; ${use} console.log("ran on"); }
async function takes(): Promise<void> { try { await waits(); console.log("ran on"); } catch (e) { say("async caller", e); } try { ${use} console.log("ran on"); } catch (e) { say("async", e); } finally { console.log("async finally"); } }
void takes().then(() => waits()).catch((e: unknown) => { say("rejected", e); });
console.log("end");` },
    { id: `${id}-uncaught`, exit: 1, src: `${head}console.log("start"); bare(); console.log("ran on");` },
    { id: `${id}-uncaught-async`, exit: 1, src: `${head}async function f(): Promise<void> { await null; bare(); console.log("ran on"); } console.log("start"); void f();` },
  ];
});
