/* GH #867: an environment variable's name and value go through UTF-8, as
 * Node stores them, so a lone surrogate is U+FFFD. The assignment
 * expression keeps the value it was given. JSON.stringify prints a
 * surrogate left alone as "\udxxx", so the two spellings differ here.
 * Both WasmGC lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** Lone high and low, a reversed pair, several in a row, a valid pair, one
 * at the start and at the end. */
const VALUES = String.raw`const values: string[] = ["a\ud800b", "a\udc00b", "\udc00\ud800", "\ud800\ud800\udfff\udfff", "\ud83d\ude00", "\ud800x", "x\udfff", "plain", ""];
const j = (s: unknown): string => JSON.stringify(s) ?? "undefined";`;

const ROWS: Row[] = [
  {
    id: "values-by-every-target",
    src: String.raw`export {};
${VALUES}
let n = 0;
for (const v of values) {
  process.env.ESV_DOT = v; process.env["ESV_LIT"] = v;
  const k = "ESV_RT" + n++;
  process.env[k] = v;
  console.log(j(process.env.ESV_DOT), j(process.env["ESV_LIT"]), j(process.env[k]));
  const r = (process.env.ESV_V = v);
  console.log(j(r), j(process.env.ESV_V));
}
process.env.ESV_S = "a\ud800b"; console.log(j(process.env.ESV_S), process.env.ESV_S.charCodeAt(1));`,
  },
  {
    id: "updates-and-conversions",
    src: String.raw`export {};
const j = (s: unknown): string => JSON.stringify(s) ?? "undefined";
process.env.ESU = "c\ud800"; process.env.ESU += "\udc00"; console.log(j(process.env.ESU));
console.log(j((process.env.ESU += "\udc01")), j(process.env.ESU));
process.env.ESN ??= "n\ud800"; console.log(j((process.env.ESM ??= "n\udc00")), j(process.env.ESN), j(process.env.ESM));
process.env.ESO ||= "o\ud800"; console.log(j(process.env.ESO)); process.env.ESO &&= "p\udc00"; console.log(j(process.env.ESO));
(process.env as any).ESA = ["q\ud800", "r"]; (process.env as any).ESJ = JSON.parse('"s\\udc00"'); (process.env as any).ESD = 5;
console.log(j(process.env.ESA), j(process.env.ESJ), j(process.env.ESD));
[process.env.ESX, process.env["ESY"]] = ["d\ud800", "\udc00e"]; console.log(j(process.env.ESX), j(process.env.ESY));
console.log(j({ ...process.env }["ESX"]));`,
  },
  {
    id: "names",
    src: String.raw`export {};
const j = (s: unknown): string => JSON.stringify(s) ?? "undefined";
const mine = (): string => j(Object.keys(process.env).filter((k) => k.startsWith("ESK_")));
const k: string = "ESK_\ud800";
process.env[k] = "v1";
console.log(mine(), j(process.env[k]), j(process.env["ESK_\ufffd"]), j(process.env["ESK_\udc00"]), j(process.env?.[k]));
console.log(k in process.env, "ESK_\ud800" in process.env, "ESK_\ufffd" in process.env, "ESK_\udc00" in process.env);
console.log(Object.hasOwn(process.env, k), process.env.hasOwnProperty(k), Object.prototype.hasOwnProperty.call(process.env, k));
process.env["ESK_\udc00"] = "v2"; console.log(mine(), j(process.env[k]));
console.log(delete process.env["ESK_\udfff"], mine(), k in process.env);
process.env["ESK_\ud800"] ??= "v3"; process.env[k] += "+"; console.log(mine(), j(process.env[k]));
delete process.env[k]; console.log(mine());
process.env["ESK_\ud83d\ude00"] = "pair"; console.log(mine(), j(process.env["ESK_\ud83d\ude00"]));`,
  },
];

/** A child given the module's own environment sees the stored units: two
 * halves written apart do not join into a pair. (The wasm test host spawns
 * nothing.) */
const CHILD: Row = {
  id: "seen-by-child",
  src: String.raw`import { execFileSync } from "node:child_process";
process.env.ESC = "c\ud800"; process.env.ESC += "\udc00";
console.log(execFileSync("sh", ["-c", "echo $ESC"], { encoding: "utf8" }));`,
};

describe("GH #867: process.env and lone surrogates (wasm)", () => {
  for (const row of ROWS) test(row.id, { timeout: 120_000 }, () => check(row, "wasm"));
});

describe("GH #867: process.env and lone surrogates (wasm-native)", () => {
  for (const row of [...ROWS, CHILD]) test(row.id, { timeout: 300_000 }, () => check(row, "wasm-native"));
});
