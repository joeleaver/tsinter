/* GH #1199: where the test for a missing receiver stands among the operands.
 * Node tests it before the arguments run, which may throw, end the program, or
 * change the variable the receiver was read from. */
import type { Row } from "./two-lane-rows.js";

interface Kind { type: string; value: string; other: string; /** Makes `full`, the value. */ setup?: string; /** Over the receiver and an argument. */ call: (r: string, a: string) => string }
const KINDS: Record<string, Kind> = {
  "map-get": { type: "Map<string, number>", value: `new Map<string, number>([["k", 1]])`, other: `new Map<string, number>([["k", 2]])`, call: (r, a) => `${r}.get(${a})` },
  "map-chained": { type: "Map<string, number>", value: `new Map<string, number>([["k", 1]])`, other: `new Map<string, number>()`, call: (r, a) => `${r}.set(${a}, 1).set("z", 2).size` },
  "set-has": { type: "Set<string>", value: `new Set<string>(["k"])`, other: `new Set<string>()`, call: (r, a) => `${r}.has(${a})` },
  "set-chained": { type: "Set<string>", value: `new Set<string>(["k"])`, other: `new Set<string>()`, call: (r, a) => `${r}.add(${a}).add("z").size` },
  "weak-map-get": { type: "WeakMap<object, number>", setup: "const full = new WeakMap<object, number>(); full.set(obj, 1);", value: "full", other: `new WeakMap<object, number>()`, call: (r, a) => `${r}.get(${a} === "k" ? obj : {})` },
  "weak-set-has": { type: "WeakSet<object>", setup: "const full = new WeakSet<object>(); full.add(obj);", value: "full", other: `new WeakSet<object>()`, call: (r, a) => `${r}.has(${a} === "k" ? obj : {})` },
  "bigint-radix": { type: "bigint", value: "5n", other: "6n", call: (r, a) => `${r}.toString(${a} === "k" ? 2 : 10)` },
};

const head = (k: Kind): string => `const obj = {}; ${k.setup ?? ""} let u: ${k.type}; let p: ${k.type} = ${k.value};
const on = (): boolean => process.argv.length > 9; if (on()) u = p;
const bad = (): string => { if (!on()) throw new Error("arg"); return "k"; };
const quit = (): string => { if (!on()) process.exit(0); return "k"; };
const say = (): string => { console.log("argument"); return "k"; };
const fill = (): string => { u = ${k.other}; console.log("filled"); return "k"; };
const swap = (): string => { p = ${k.other}; console.log("swapped"); return "k"; };
const clear = (): string => { p = u; console.log("cleared"); return "k"; };
`;
const CATCH = `catch (e) { console.log(String(e)); }`;

/** One program for each line, where the function itself catches. */
const here = (k: Kind): Record<string, string> => ({
  throws: k.call("u", "bad()"), exits: k.call("u", "quit()"), says: k.call("u", "say()"), "fills-it": k.call("u", "fill()"),
  "present-throws": k.call("p", "bad()"), "present-swapped": k.call("p", "swap()"), "present-cleared": k.call("p", "clear()"),
  "nested-inner-missing": k.call("p", `String(${k.call("u", "say()")})`), "nested-outer-missing": k.call("u", `String(${k.call("p", "say()")})`),
});

export const ARGUMENTS: Row[] = Object.entries(KINDS).flatMap(([kind, k]): Row[] => {
  const program = (id: string, body: string): Row => ({ id: `${kind}-${id}`, src: `export {};\n${head(k)}${body}` });
  const caller = (call: string): string => `function f(): void { console.log(${call}); console.log("ran on"); }\ntry { f(); } catch { console.log("caught"); }\nconsole.log("end");`;
  return [
    ...Object.entries(here(k)).map(([id, call]) => program(id, `function f(): void { try { console.log(${call}); } ${CATCH} }\nf(); console.log("end");`)),
    program("caller-throws", caller(k.call("u", "bad()"))),
    program("caller-present-swapped", caller(k.call("p", "swap()"))),
    program("caller-present-cleared", caller(k.call("p", "clear()"))),
    program("caller-exits", `function f(): void { console.log(${k.call("u", "quit()")}); }\ntry { f(); } catch {}`),
    // The argument can't make up for the missing receiver, which was read before it.
    program("caller-fills-it", `let filled = 0; const quiet = (): string => { u = ${k.other}; filled++; return "k"; };\n${caller(k.call("u", "quiet()"))}`),
    program("caller-nested", caller(k.call("p", `String(${k.call("u", "bad()")})`))),
  ];
});
