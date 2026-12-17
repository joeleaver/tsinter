# P5 rows: the game guest's plumbing through the global object. A bridge
# module installs functions and objects on globalThis; a stdlib module reads
# them through ambient declarations (`declare function`, `declare const`,
# `declare let`) in a .d.ts; the entry's own `import * as pw from "pw"`
# (the host module) still wins over a global of the same name.
from rowlib import dts, profile, row

GLOBALS = '''// Installed on the global object by bridge.ts; typed here only.
declare function pw_note(x: number): void;
declare function pw_add(a: number, b: number): number;
declare const game: { name: string; score: number; bump(n: number): number };
declare let phase: string;
declare const never_installed: number;
// The same name as the host module's namespace in main.ts.
declare const pw: { tag: string };
'''

BRIDGE = '''// The bridge: wraps host imports and installs them as globals.
import * as host from "pw";

const G = globalThis as unknown as Record<string, unknown>;
G.pw_note = (x: number): void => host.note_f64(x);
G.pw_add = (a: number, b: number): number => a + b;
G.pw = { tag: "global pw" };
G.phase = "init";
let total = 0;
G.game = {
  name: "coin",
  score: 0,
  bump: (n: number): number => {
    total = total + n;
    return total;
  },
};
'''

STDLIB = '''// The stdlib: reads the bridge's globals through ambient declarations.
export function scoreOf(n: number): number {
  pw_note(n);
  game.score = pw_add(game.score, n);
  return game.bump(n) + game.score;
}
export function describe(): string {
  return `${game.name} ${game.score} ${phase} ${pw.tag} ${typeof pw_add}`;
}
export function advance(next: string): void {
  phase = next;
}
export function missing(): string {
  try {
    return String(never_installed);
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
'''

MAIN = '''// The entry: the host module's namespace is `pw` here, and wins over the
// global `pw` the stdlib sees.
import * as pw from "pw";
import "./bridge.ts";
import { advance, describe, missing, scoreOf } from "./stdlib.ts";

export function step(n: number): number {
  return scoreOf(n);
}
export function show(): void {
  pw.log(describe());
}
export function next(p: string): void {
  advance(p);
}
export function probe(): string {
  return missing();
}
'''

row("p5-ambient-globals",
 {"pw.d.ts": dts(["log", "note_f64", "report"]), "globals.d.ts": GLOBALS, "bridge.ts": BRIDGE, "stdlib.ts": STDLIB, "main.ts": MAIN},
 "call show\ncall step f64:2 -> f64\ncall step f64:3 -> f64\ncall next string:\"play\"\ncall show\ncall probe -> string\n",
 profile(["log", "note_f64", "report"], {
  "step": {"params": [["n", "f64"]], "result": "f64"},
  "show": {"params": []},
  "next": {"params": [["p", "string"]]},
  "probe": {"params": [], "result": "string"},
 }),
 comment="globals installed by a bridge, read by a stdlib through ambient declarations; the host import wins over a global of its name")

# GH #725: Playweft's logging bridge (crates/pw-api/ts/tsinter/bridge.ts's
# emitAt): functions with a rest parameter, returned by a factory, installed
# on the global object and called through ambient declarations with zero,
# one and many arguments, spread arguments among them.
REST_GLOBALS = '''// Installed on the global object by bridge.ts; typed here only.
declare function pw_log(...args: unknown[]): void;
declare function pw_sum(...xs: number[]): number;
declare const logger: { log(...args: unknown[]): void; warn(...args: unknown[]): void };
'''

REST_BRIDGE = '''// The bridge: rest-parameter loggers made by a factory, installed as globals.
import * as host from "pw";

const G = globalThis as unknown as Record<string, unknown>;
const str = (v: unknown): string => {
  if (typeof v === "string") return v;
  const j = JSON.stringify(v);
  return j !== undefined ? j : String(v);
};
const emitAt = (lvl: string) => (...args: unknown[]): void => host.log(lvl + " " + args.map(str).join(" "));
G.logger = { log: emitAt("I"), warn: emitAt("W") };
G.pw_log = emitAt("I");
const mkSum = (base: number) => (...xs: number[]): number => xs.reduce((s, x) => s + x, base);
G.pw_sum = mkSum(100);
'''

REST_STDLIB = '''// The stdlib: calls the bridge's rest functions with varying arguments.
export function chatter(n: number): void {
  pw_log();
  pw_log("n", n);
  const args: unknown[] = [];
  for (let i = 0; i < n; i++) args.push(i % 2 === 0 ? i : `s${i}`);
  pw_log(...args);
  logger.warn("w", ...args);
  logger.log("one", true, null, undefined, [1, 2], { k: n });
  logger.warn();
}
export function total(n: number): number {
  const xs: number[] = [];
  for (let i = 1; i <= n; i++) xs.push(i);
  return pw_sum(...xs) + pw_sum() + pw_sum(n, n);
}
'''

REST_MAIN = '''// The entry: drives the stdlib, which calls the bridge's globals.
import "./bridge.ts";
import { chatter, total } from "./stdlib.ts";

export function talk(n: number): void {
  chatter(n);
}
export function sum(n: number): number {
  return total(n);
}
'''

row("p5-rest-globals",
 {"pw.d.ts": dts(["log", "report"]), "globals.d.ts": REST_GLOBALS, "bridge.ts": REST_BRIDGE, "stdlib.ts": REST_STDLIB, "main.ts": REST_MAIN},
 "call talk f64:0\ncall talk f64:1\ncall talk f64:4\ncall sum f64:0 -> f64\ncall sum f64:4 -> f64\n",
 profile(["log", "report"], {
  "talk": {"params": [["n", "f64"]]},
  "sum": {"params": [["n", "f64"]], "result": "f64"},
 }),
 comment="rest-parameter functions made by a factory, installed on the global object, called with zero, one and many arguments (GH #725)")
