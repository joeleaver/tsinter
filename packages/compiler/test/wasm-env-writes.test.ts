/* GH #864: every way of writing one environment variable. `process.env.X
 * ??= "f"` lowered as a member write of `process.env` as a value, a fresh
 * snapshot record, so the store landed in a copy nothing reads again; a
 * cast receiver, a destructuring target and `delete` through a cast lost
 * theirs the same way (builtins/process-env-write.ts now claims them all).
 * Both WasmGC lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `export {};
let n: string[] = [];
const t = (s: string): string => { n.push(s); return s; };
const show = (k: string): void => { console.log(k, JSON.stringify(process.env[k]), k in process.env, Object.keys(process.env).includes(k), n.join()); n = []; };
const K = "ENVW_C";
const NAMES = ["ENVW_X", "ENVW_Q", "ENVW_C", "ENVW_K"];`;

/** Each target spelling with the variable it names: dotted, a literal key,
 * a const key, and a computed key whose evaluation is recorded. */
const TARGETS: [string, string][] = [
  ["process.env.ENVW_X", '"ENVW_X"'],
  ['process.env["ENVW_Q"]', '"ENVW_Q"'],
  ["process.env[K]", "K"],
  ['process.env[t("ENVW_K")]', '"ENVW_K"'],
];
const WRITES = ["=", "??=", "||=", "&&=", "+="];

/** Every operator (and delete) over every target, with the variable set,
 * empty and unset; `use` turns the write into a statement or a value. */
const matrix = (use: (write: string) => string): string => `${PRE}
for (const init of ["set", "", undefined]) {
  const reset = (): void => { for (const k of NAMES) { if (init === undefined) delete process.env[k]; else process.env[k] = init; } };
${TARGETS.flatMap(([target, key]) => [...WRITES.map((op) => `${target} ${op} t("v")`), `delete ${target}`].map((w) => `  { reset(); ${use(w)} show(${key}); }`)).join("\n")}
}`;

const ROWS: Row[] = [
  { id: "statement-matrix", src: matrix((w) => `${w};`) },
  { id: "value-matrix", src: matrix((w) => `const r = (${w}); console.log(typeof r, JSON.stringify(r));`) },
  {
    // Node stores ToString of the value; the expression keeps the value.
    id: "stored-as-text",
    src: `export {};
process.env.EU ??= undefined; console.log(process.env.EU, typeof process.env.EU, "EU" in process.env);
process.env.EV = undefined; console.log(typeof process.env.EV);
process.env["EW"] ||= undefined; console.log(typeof process.env.EW);
const some: (string | undefined)[] = [undefined, "s"];
process.env.E1 = some[0]; process.env.E2 = some[1]; console.log(typeof process.env.E1, process.env.E2);
const past: string[] = ["a"]; process.env.E3 = past[4]; console.log(typeof process.env.E3);
const u = (process.env.E4 = undefined); console.log(u, typeof process.env.E4);
const w = (process.env.E5 ??= some[0]); console.log(w, typeof process.env.E5);
process.env.E6 = "1"; process.env.E6 += 1; console.log(process.env.E6);`,
  },
  {
    // The key is taken before a right side that reassigns it.
    id: "key-before-value",
    src: `export {};
let k = "KA"; process.env[k] = (k = "KB", "x"); console.log(process.env.KA, process.env.KB);
k = "KC"; process.env[k] ??= (k = "KD", "x"); console.log(process.env.KC, process.env.KD);
k = "KE"; console.log(process.env[k] = (k = "KF", "x"), process.env.KE, process.env.KF);
console.log(process.env.KG = process.env.KH = "chain", process.env.KG, process.env.KH);`,
  },
  {
    // Casts, parentheses and "!" name the same variable; other values
    // through \`any\` are stored as their text.
    id: "wrapped-targets",
    src: `export {};
(process.env as any).WA = 5; console.log(process.env.WA);
(process.env as any).WA += 1; (process.env as any).WA++; console.log(process.env.WA);
console.log((process.env as any).WA--, --(process.env as any).WA, process.env.WA);
(process.env as any).WB ??= true; (process.env as any).WC ??= null; console.log(process.env.WB, process.env.WC);
(process.env as any).WD *= 2; (process.env as any).WE += 1; console.log(process.env.WD, process.env.WE);
const v = ((process.env as any).WF ??= 7); console.log(typeof v, v, typeof process.env.WF);
(process.env)["WG"] = "g"; (process.env.WH) = "h"; process.env.WI! += "i"; console.log(process.env.WG, process.env.WH, process.env.WI);
(process.env as Record<string, string>)["WJ"] ??= "j"; console.log(process.env.WJ);
console.log(delete (process.env as any).WJ, process.env.WJ, delete process.env?.WG, process.env.WG);`,
  },
  {
    id: "destructuring-targets",
    src: `export {};
[process.env.DA, process.env["DB"]] = ["a", "b"]; console.log(process.env.DA, process.env.DB);
({ a: process.env.DC, b: process.env["DD"] = "dflt" } = { a: "c" } as { a: string; b?: string }); console.log(process.env.DC, process.env.DD);`,
  },
  {
    // The write reaches a destructured read, the key list and the time zone.
    id: "seen-everywhere",
    src: `export {};
process.env.SA ??= "whole"; process.env.SC ??= undefined;
console.log(Object.keys(process.env).filter((k) => k === "SA" || k === "SC").join());
const { SA, SC } = process.env; console.log(SA, SC);
const local = (): number => Date.parse("1970-01-01T00:00");
process.env.TZ = "UTC"; console.log(local());
process.env.TZ &&= "Asia/Tokyo"; console.log(local());
delete process.env.TZ; process.env.TZ ??= "America/New_York"; console.log(local());`,
  },
  {
    id: "async-and-generator",
    src: `export {};
const later = async (s: string): Promise<string> => { await null; console.log("ran", s); return s; };
async function main(): Promise<void> {
  process.env.AA ??= await later("a"); process.env.AA ??= await later("b"); console.log(process.env.AA);
  process.env.AB = await later("b"); process.env.AB += await later("c"); console.log(process.env.AB);
  const v = (process.env.AC ??= "c"); console.log(v, process.env.AC);
}
await main();
function* g(): Generator<string, void, string> { process.env.AG ??= yield "x"; const q = (process.env.AH ||= "h"); console.log(process.env.AG, q); }
const it = g(); it.next(""); it.next("sent");`,
  },
  {
    // setenv(3) refuses an empty name and one holding "=": Node ignores it.
    id: "names-setenv-refuses",
    src: `export {};
process.env[""] = "x"; process.env["NA=B"] ??= "y"; process.env["=NC"] = "z";
console.log(process.env[""], process.env["NA=B"], "" in process.env, process.env.NA, process.env["=NC"]);`,
  },
  {
    id: "js-source",
    entry: "main.js",
    src: `process.env.JA = 1; process.env.JA += 1; process.env.JB ??= 3; process.env.JC = null; console.log(process.env.JA, process.env.JB, process.env.JC);
/** @param {any} o */
function f(o) { process.env.JD ??= o.v; process.env.JE ||= o.w; return (process.env.JF ??= o.v); }
console.log(typeof f({ v: 4 }), process.env.JD, process.env.JE, process.env.JF, delete process.env.JF, process.env.JF);`,
  },
  // Refused by name.
  { id: "refuses-bitwise", src: `(process.env as any).RA |= 2;`, refuses: /SC1090/, refusesText: /operator '\|' on 'any' values/ },
  { id: "refuses-symbol", src: `(process.env as any).RB = Symbol("q");`, refuses: /SC1090/, refusesText: /string conversions of symbol values/ },
  { id: "refuses-number-key", src: `process.env[1] ??= "x";`, refuses: /SC1090/, refusesText: /indexing process\.env with non-string keys/ },
];

/** A child inherits what was written. (The wasm test host spawns nothing;
 * wasm-host-cp-u1.test.ts pins the environment it is handed.) */
const CHILD: Row = {
  id: "seen-by-child",
  src: `import { spawnSync } from "node:child_process";
process.env.CA ??= "child"; process.env.CB = "a"; process.env.CB += "b"; process.env.CC ??= undefined; process.env.CD = "x"; delete process.env.CD;
console.log(spawnSync("sh", ["-c", "echo $CA $CB $CC [$CD]"], { encoding: "utf8" }).stdout);`,
};

describe("GH #864: process.env writes (wasm)", () => {
  for (const row of ROWS) test(row.id, { timeout: 120_000 }, () => check(row, "wasm"));
});

describe("GH #864: process.env writes (wasm-native)", () => {
  for (const row of [...ROWS, CHILD]) test(row.id, { timeout: 300_000 }, () => check(row, "wasm-native"));
});
