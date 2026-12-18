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

# GH #713: Playweft's accessor tier (crates/pw-api/ts/tsinter/bridge.ts
# pw_getVec3/pw_getQuat, read by stdlib/object.ts `get`), cut down: the
# bridge stores functions returning a vec3 and a quaternion on the global
# object, the stdlib calls them through their tuple declarations and returns
# them in a union. Here the implementations are typed as the tuples their
# declarations name; Playweft's own `number[]` implementations behind those
# declarations stop by name (wasm-ambient-globals.test.ts), as a 'number[]'
# is no tuple's view.
ARR_GLOBALS = '''// Installed on the global object by bridge.ts; typed here only.
declare function pw_getVec3(idx: number, comp: number, field: number): [number, number, number];
declare function pw_getQuat(idx: number, comp: number, field: number): [number, number, number, number];
'''

ARR_BRIDGE = '''// The bridge: reads host values into fresh arrays.
import * as raw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
function f64sAt(k: number): [number, number, number] {
  const out: [number, number, number] = [raw.give_f64(k), raw.give_f64(k + 1), raw.give_f64(k + 2)];
  return out;
}
G.pw_getVec3 = (idx: number, c: number, f: number): [number, number, number] => f64sAt(idx + c + f);
G.pw_getQuat = (idx: number, c: number, f: number): [number, number, number, number] => [raw.give_f64(idx), raw.give_f64(c), raw.give_f64(f), 1];
'''

ARR_STDLIB = '''// The stdlib: a field read answers by the field's width.
export type Read = boolean | number | [number, number, number] | [number, number, number, number] | null;
const VEC3 = 3;
const QUAT = 4;
export function get(idx: number, width: number): Read {
  if (width === VEC3) return pw_getVec3(idx, 1, 2);
  if (width === QUAT) return pw_getQuat(idx, 1, 2);
  return null;
}
'''

ARR_MAIN = '''import "./bridge.ts";
import { get } from "./stdlib.ts";

export function read(idx: number, width: number): string {
  return JSON.stringify(get(idx, width));
}
export function sum(idx: number): number {
  const v = pw_getVec3(idx, 0, 0);
  const q = pw_getQuat(idx, 0, 0);
  return v[0] + v[1] + v[2] + q[0] + q[1] + q[2] + q[3];
}
export function bump(idx: number): string {
  const v = pw_getVec3(idx, 0, 0);
  v[1] = v[1] + 10;
  return `${v.length} ${v.join(",")}`;
}
'''

row("p5-ambient-array-results",
 {"pw.d.ts": dts(["give_f64", "report"]), "globals.d.ts": ARR_GLOBALS, "bridge.ts": ARR_BRIDGE, "stdlib.ts": ARR_STDLIB, "main.ts": ARR_MAIN},
 "call read f64:0 f64:3 -> string\ncall read f64:2 f64:4 -> string\ncall read f64:1 f64:7 -> string\ncall sum f64:1 -> f64\ncall bump f64:2 -> string\n",
 profile(["give_f64", "report"], {
  "read": {"params": [["idx", "f64"], ["width", "f64"]], "result": "string"},
  "sum": {"params": [["idx", "f64"]], "result": "f64"},
  "bump": {"params": [["idx", "f64"]], "result": "string"},
 }),
 comment="a vec3 and a quaternion read through ambient tuple declarations of functions a bridge stored on the global object")
