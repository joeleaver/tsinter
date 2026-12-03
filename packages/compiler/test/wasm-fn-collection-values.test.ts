/* Function values held in Maps and Sets (docs/design/wasm-library-mode.md
 * §8.3, "Map/Set values holding functions"). Probe w1 met SC2009 ("'(dt:
 * number) => void' values have no Map slot yet") on a game's closure
 * registry; functions became Map values and Set elements with the object-keys
 * unit (docs/design/object-keys.md). These rows pin the shapes game code uses:
 * a function fetched by key and called, a registry dispatched by integer id
 * and iterated in insertion order, a Set of listeners iterated and called,
 * closures keeping their own state, replacement and deletion while iterating,
 * and functions returning values, throwing, or registering more functions.
 *
 * Every row equals Node, on the wasm lane and on the wasm-native lane. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("fn-collection-values");

const ROWS: Row[] = [
  {
    id: "FNC-01 a Map<string, () => void> value fetched with get and called; has, size, missing keys",
    files: {
      "main.ts": `const handlers = new Map<string, () => void>();
handlers.set("hello", () => console.log("hello called"));
handlers.set("bye", () => console.log("bye called"));
handlers.get("hello")!();
const h = handlers.get("bye");
if (h !== undefined) h();
handlers.get("nope")?.();
console.log(handlers.size, handlers.has("hello"), handlers.get("nope") === undefined);
const f = handlers.get("hello")!;
console.log(f === handlers.get("hello"), typeof f);
f();`,
    },
  },
  {
    id: "FNC-02 a Map<number, (dt: number) => void> system registry: register by id, dispatch, iterate in order",
    files: {
      "main.ts": `type System = (dt: number) => void;
const systems = new Map<number, System>();
let nextId = 1;
function register(s: System): number { const id = nextId++; systems.set(id, s); return id; }
let pos = 0;
const log: string[] = [];
const move = register((dt) => { pos += dt * 2; });
const report = register((dt) => { log.push(\`t+\${dt}: pos=\${pos}\`); });
register((dt) => { if (pos > 3) log.push("far"); });
for (let tick = 0; tick < 3; tick++) {
  for (const s of systems.values()) s(1);
}
systems.forEach((s, id) => { if (id === report) s(0.5); });
for (const [id, s] of systems) { if (id === move) s(10); }
systems.get(report)!(0);
console.log(log.join("\\n"));
console.log(pos, [...systems.keys()]);`,
    },
  },
  {
    id: "FNC-03 a Set of listener functions: add (deduplicated), iterate with for-of, forEach and spread, call each",
    files: {
      "main.ts": `const listeners = new Set<(n: number) => number>();
const dbl = (n: number) => n * 2;
const inc = (n: number) => n + 1;
listeners.add(dbl); listeners.add(inc); listeners.add(dbl);
console.log(listeners.size);
for (const l of listeners) console.log(l(10));
listeners.forEach((l) => console.log("each", l(1)));
console.log([...listeners].map((l) => l(3)));
console.log(Array.from(listeners).map((l) => l(4)));
listeners.delete(dbl);
for (const l of listeners) console.log("after delete", l(10));
console.log(listeners.has(inc), listeners.has(dbl));`,
    },
  },
  {
    id: "FNC-04 closures with their own state, a method through an arrow, replacing and deleting entries while iterating",
    files: {
      "main.ts": `class Counter {
  total = 0;
  bump(x: number): number { this.total += x; return this.total; }
}
const c = new Counter();
const fns = new Map<string, (x: number) => number>();
function counter(start: number): (x: number) => number { let n = start; return (x) => { n += x; return n; }; }
fns.set("a", counter(0));
fns.set("b", counter(100));
fns.set("m", (x) => c.bump(x));
for (const [k, f] of fns) console.log(k, f(1), f(1));
fns.set("a", (x) => -x);
for (const [k, f] of fns) {
  if (k === "a") fns.delete("b");
  console.log(k, f(5));
}
console.log(c.total, [...fns.keys()]);`,
    },
  },
  {
    id: "FNC-05 stored functions that throw, return functions, and register more entries while running",
    files: {
      "main.ts": `const reg = new Map<number, () => string>();
reg.set(1, () => { throw new Error("boom in 1"); });
reg.set(2, () => {
  reg.set(3, () => "added by 2");
  return "two";
});
for (const [id, f] of reg) {
  try { console.log(id, f()); } catch (e) { console.log(id, "threw", (e as Error).message); }
}
const makers = new Set<() => () => number>();
makers.add(() => () => 42);
for (const mk of makers) console.log(mk()());
const once = new Set<() => void>();
once.add(() => console.log("first"));
once.add(() => console.log("second"));
for (const f of once) { f(); once.delete(f); }
console.log(once.size, reg.size);`,
    },
  },
  {
    id: "FNC-06 closures from one factory are distinct Set elements and Map keys; adding to a Set while iterating visits the addition",
    files: {
      "main.ts": `function adder(k: number): (n: number) => number { return (n) => n + k; }
const a1 = adder(1);
const a2 = adder(2);
const s = new Set<(n: number) => number>([a1, a2, a1]);
console.log(s.size, s.has(a1), s.has(a2), s.has(adder(1)));
const names = new Map<(n: number) => number, string>([[a1, "one"], [a2, "two"]]);
console.log(names.get(a1), names.get(a2), names.get(adder(2)));
let added = false;
for (const f of s) {
  console.log(f(10));
  if (!added) { added = true; s.add(adder(100)); }
}
console.log(s.size);`,
    },
  },
];

describe("function values in Map and Set (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm");
  });
});

describe("function values in Map and Set (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await checkRow(scratch, row, "wasm-native");
  }, 600_000);
});
