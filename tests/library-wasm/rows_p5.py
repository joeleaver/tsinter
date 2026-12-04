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
