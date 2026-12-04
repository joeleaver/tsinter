/* SEMANTICS.md S155: the console the program puts on globalThis, past
 * plain assignment. Node's `console` starts as the data property
 * {value: console, writable: true, enumerable: false, configurable: true},
 * so every Object.defineProperty form applies over that (a value alone
 * keeps it writable; a getter alone leaves no setter; configurable:false
 * still lets a write through), and a later write or delete does what Node
 * does. A replacement member's result is the call's value. The member is
 * read before the arguments run, but called (and found not callable) only
 * after them; a throwing console getter stops the arguments. Each row
 * equals Node (spawned at test time) on both WasmGC lanes, or stops at the
 * named fence after Node's prefix. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const HEAD = `export {};
const G = globalThis as unknown as Record<string, unknown>;
const out = (s: string): void => { process.stdout.write(s + "\\n"); };
const report = (e: unknown): void => { out(e instanceof Error ? e.name + ": " + e.message : "non-error " + String(e)); };
const mk = (tag: string): Record<string, unknown> => ({ log: (x?: unknown): void => out(tag + " " + String(x)) });
const A = mk("A");
const B = mk("B");`;

const ROWS: Row[] = [
  {
    id: "define-value-only-stays-writable",
    src: `${HEAD}
Object.defineProperty(G, "console", { value: A });
console.log("1");
G.console = B;
console.log("2");
delete G.console;
try { console.log("3"); } catch (e) { report(e); }`,
  },
  {
    id: "define-value-read-only",
    src: `${HEAD}
Object.defineProperty(G, "console", { value: A, writable: false });
console.log("1");
try { G.console = B; } catch (e) { report(e); }
console.log("2");`,
  },
  {
    id: "define-getter-only",
    src: `${HEAD}
Object.defineProperty(G, "console", { get: (): unknown => A });
console.log("1");
try { G.console = B; } catch (e) { report(e); }
console.log("2");`,
  },
  {
    id: "define-setter-only",
    src: `${HEAD}
Object.defineProperty(G, "console", { set: (v: unknown): void => { out("set " + String(v === B)); } });
try { console.log("1"); } catch (e) { report(e); }
G.console = B;
try { console.log("2"); } catch (e) { report(e); }`,
  },
  {
    id: "define-attributes-keep-builtin",
    src: `${HEAD}
Object.defineProperty(G, "console", { enumerable: true });
Object.defineProperty(G, "console", { writable: true });
Object.defineProperty(G, "console", {});
console.log("still builtin %d", 1);
G.console = A;
console.log("2");`,
  },
  {
    id: "define-non-configurable-builtin",
    src: `${HEAD}
Object.defineProperty(G, "console", { configurable: false });
console.log("still builtin");
try { delete G.console; } catch (e) { report(e); }
try { Object.defineProperty(G, "console", { get: (): unknown => B }); } catch (e) { report(e); }
try { Object.defineProperty(G, "console", { configurable: true }); } catch (e) { report(e); }
try { Object.defineProperty(G, "console", { enumerable: true }); } catch (e) { report(e); }
G.console = A;
console.log("1");
Object.defineProperty(G, "console", { value: B });
console.log("2");
G.console = A;
console.log("3");
try { delete G.console; } catch (e) { report(e); }
console.log("4");`,
  },
  {
    id: "define-non-configurable-value",
    src: `${HEAD}
Object.defineProperty(G, "console", { value: A, configurable: false, writable: false });
console.log("1");
try { G.console = B; } catch (e) { report(e); }
try { Object.defineProperty(G, "console", { value: B }); } catch (e) { report(e); }
console.log("2");`,
  },
  {
    id: "define-accessor-then-data",
    src: `${HEAD}
let n = 0;
Object.defineProperty(G, "console", { get: (): unknown => { n += 1; return A; }, set: (v: unknown): void => { out("set " + String(v === B)); }, configurable: true });
console.log(String(n));
G.console = B;
Object.defineProperty(G, "console", { value: B });
console.log(String(n));
try { G.console = A; } catch (e) { report(e); }
console.log("3");`,
  },
  {
    id: "define-builtin-read-only",
    src: `${HEAD}
console.log("before");
Object.defineProperty(G, "console", { writable: false });
console.log("after");`,
    fence: { text: /Object\.defineProperty making the builtin console read-only.*S155/, stdout: "before\n" },
  },
  {
    id: "defineProperties-value",
    src: `${HEAD}
Object.defineProperties(G, { console: { value: A } });
console.log("1");
G.console = B;
console.log("2");`,
  },
  {
    // Not the console's alone: a descriptor with neither a value nor an
    // accessor keeps an accessor an accessor (it changes attributes only).
    id: "generic-descriptor-keeps-accessor",
    entry: "main.js",
    src: `'use strict';
const o = {};
Object.defineProperty(o, "x", { get() { return 1; }, configurable: true });
Object.defineProperty(o, "x", { enumerable: true });
Object.defineProperty(o, "x", { configurable: false });
const d = Object.getOwnPropertyDescriptor(o, "x");
process.stdout.write(o.x + " " + typeof d.get + " " + ("value" in d) + " " + d.enumerable + " " + d.configurable + " " + Object.keys(o).join() + "\\n");`,
  },
  {
    id: "member-result-is-the-value",
    src: `${HEAD}
G.console = { log: (): number => 42, error: (x?: unknown): string => { out("error " + String(x)); return "e"; } };
const r: unknown = console.log("x");
out(String(r));
out(String((console.log() as unknown) === 42));
const ret = (): unknown => console.error("ret");
out(String(ret()));
function f(): unknown { return console.log("f"); }
out(String(f()));
const xs: unknown[] = [console.log("in array")];
out(String(xs[0]));
void console.log("dropped");
console.log("statement");
for (console.log("init"); r !== 42; console.log("update")) break;`,
  },
  {
    id: "builtin-result-is-undefined",
    src: `${HEAD}
const r: unknown = console.log("x");
out(String(r));
const v = console.log("void");
out(String(v));
G.console = A;
const s: unknown = console.log("y");
out(String(s));
const w = console.log("void");
out(String(w));`,
  },
  {
    id: "member-result-read-as-void",
    src: `${HEAD}
G.console = { error: (x?: unknown): string => { out("error " + String(x)); return "e"; } };
const t = console.error("t");
out(String(t));`,
    fence: { text: /the value console\.error\(\.\.\.\) returns from a console the program put on globalThis, read where its type is 'void'.*S155/, stdout: "error t\n" },
  },
  {
    id: "not-a-function-after-arguments",
    src: `${HEAD}
const side = (s: string): string => { out("arg " + s); return s; };
G.console = { log: 5 };
try { console.log(side("a"), side("b")); } catch (e) { report(e); }
G.console = {};
try { console.error(side("c")); } catch (e) { report(e); }`,
  },
  {
    id: "throwing-getter-before-arguments",
    src: `${HEAD}
const side = (s: string): string => { out("arg " + s); return s; };
Object.defineProperty(G, "console", { get: (): unknown => { throw new Error("getter"); }, configurable: true });
try { console.log(side("a")); } catch (e) { report(e); }
Object.defineProperty(G, "console", { value: A });
console.log(side("b"));`,
  },
  {
    id: "optional-call-refused",
    src: `${HEAD}
G.console = A;
console.log?.("x");`,
    refuses: /SC2020/,
  },
  {
    id: "element-call-refused",
    src: `${HEAD}
G.console = A;
console["log"]("x");`,
    refuses: /SC2020/,
  },
  {
    id: "js-sloppy-read-only-write",
    entry: "main.js",
    src: `const A = { log(x) { process.stdout.write("A " + x + "\\n"); } };
Object.defineProperty(globalThis, "console", { value: A, writable: false });
globalThis.console = { log() { process.stdout.write("never\\n"); } };
console.log("1");`,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`console on globalThis: define forms, results, order (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
