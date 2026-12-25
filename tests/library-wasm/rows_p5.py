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

# GH #1001: results declared as one record, array or tuple beside scalars.
# The bridge answers a refusal by a number, a word or `false`, and a hit by
# an object; the stdlib tells them apart and reads, passes on or writes the
# object, which is the bridge's own.
UNION_GLOBALS = '''// Installed on the global object by bridge.ts; typed here only.
interface Mesh { positions: Float32Array; triangles: Uint32Array }
declare function pw_action(kind: number): boolean | number | [number, number] | null;
declare function pw_plane(idx: number): number[] | false | null;
declare function pw_socket(idx: number, name: string): { ref: string; kind: "2d" | "3d" } | number;
declare function pw_mesh(idx: number): Mesh | "model" | null;
declare function pw_cut(idx: number): [Mesh | null, Mesh | null] | string;
declare function pw_held(idx: number): { count: number } | string;
'''

UNION_BRIDGE = '''// The bridge: a hit is an object, a miss a scalar.
import * as raw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
G.pw_action = (kind: number): boolean | number | number[] | null => {
  if (kind === 0) return raw.give_f64(1) !== 0;
  if (kind === 1) return raw.give_f64(2);
  if (kind === 2) return [raw.give_f64(3), raw.give_f64(4)];
  return null;
};
G.pw_plane = (idx: number): number[] | false | null => {
  if (idx < 0) return null;
  if (idx === 0) return false;
  const out: number[] = [];
  for (let i = 0; i < 6; i++) out.push(raw.give_f64(i) + idx);
  return out;
};
G.pw_socket = (idx: number, name: string): { ref: string; kind: "2d" | "3d" } | number => {
  if (idx < 0) return idx;
  return { ref: `${name}:${idx}`, kind: name === "" ? "2d" : "3d" };
};
const mesh = (n: number): Mesh => ({ positions: new Float32Array([n, n + 0.5, n + 1]), triangles: new Uint32Array([0, 1, n]) });
G.pw_mesh = (idx: number): Mesh | "model" | null => (idx < 0 ? null : idx === 0 ? "model" : mesh(idx));
G.pw_cut = (idx: number): [Mesh | null, Mesh | null] | string => (idx < 0 ? "no such mesh" : [mesh(idx), null]);
const held: { count: number } = { count: 0 };
G.pw_held = (idx: number): { count: number } | string => (idx === 0 ? held : "");
'''

UNION_STDLIB = '''// The stdlib: tells a hit from a miss as the engine's own library does.
type Read = boolean | number | string | [number, number] | [number, number, number] | null;
export function get(kind: number): Read {
  if (kind < 9) return pw_action(kind);
  return "text";
}
export function plane(idx: number): { readonly point: readonly number[]; readonly normal: readonly number[] } | null {
  const p = pw_plane(idx);
  if (p === null) throw new Error("no camera");
  if (p === false) return null;
  return Object.freeze({ point: Object.freeze([p[0], p[1], p[2]] as const), normal: Object.freeze([p[3], p[4], p[5]] as const) });
}
export function under(idx: number, socket: string | undefined): { under: string; kind: "2d" | "3d" } {
  const found = pw_socket(idx, socket === undefined ? "" : socket);
  if (typeof found === "number") throw new Error(`no socket (${found})`);
  return { under: found.ref, kind: found.kind };
}
export function corners(idx: number): number {
  const found = pw_mesh(idx);
  if (found === null) throw new Error("no mesh");
  if (found === "model") throw new Error("still loading");
  return found.positions.length + found.positions[1] + found.triangles[2];
}
export function cut(idx: number): string {
  const both = pw_cut(idx);
  if (typeof both === "string") throw new RangeError(both);
  const side = (s: Mesh | null): string => (s === null ? "none" : String(s.positions[0]));
  return `${side(both[0])} ${side(both[1])}`;
}
export function hold(): string {
  const a = pw_held(0);
  const b = pw_held(0);
  if (typeof a === "string" || typeof b === "string") return "a word";
  a.count += 1;
  return `${a === b} ${b.count} ${pw_held(1) === ""}`;
}
'''

UNION_MAIN = '''import "./bridge.ts";
import { corners, cut, get, hold, plane, under } from "./stdlib.ts";

function said(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
export function read(kind: number): string {
  return JSON.stringify(get(kind));
}
export function planeOf(idx: number): string {
  return said(() => JSON.stringify(plane(idx)));
}
export function socketOf(idx: number, name: string): string {
  return said(() => JSON.stringify(under(idx, name === "-" ? undefined : name)));
}
export function meshOf(idx: number): string {
  return said(() => `${corners(idx)} ${cut(idx)}`);
}
export function cutOf(idx: number): string {
  return said(() => cut(idx));
}
export function held(): string {
  return hold();
}
'''

row("p5-ambient-union-results",
 {"pw.d.ts": dts(["give_f64", "report"]), "globals.d.ts": UNION_GLOBALS, "bridge.ts": UNION_BRIDGE, "stdlib.ts": UNION_STDLIB, "main.ts": UNION_MAIN},
 "".join(f"call read f64:{k} -> string\n" for k in (0, 1, 2, 3, 9)) +
 "".join(f"call planeOf f64:{k} -> string\n" for k in (-1, 0, 2)) +
 'call socketOf f64:4 string:"hand" -> string\ncall socketOf f64:5 string:"-" -> string\ncall socketOf f64:-2 string:"hand" -> string\n' +
 "".join(f"call meshOf f64:{k} -> string\n" for k in (-1, 0, 3)) +
 "call cutOf f64:-1 -> string\ncall held -> string\ncall held -> string\n",
 profile(["give_f64", "report"], {
  "read": {"params": [["kind", "f64"]], "result": "string"},
  "planeOf": {"params": [["idx", "f64"]], "result": "string"},
  "socketOf": {"params": [["idx", "f64"], ["name", "string"]], "result": "string"},
  "meshOf": {"params": [["idx", "f64"]], "result": "string"},
  "cutOf": {"params": [["idx", "f64"]], "result": "string"},
  "held": {"params": [], "result": "string"},
 }),
 comment="results declared as one record, array or tuple beside scalars, of functions a bridge stored on the global object")

# The same, from functions whose own types are written differently from the
# declarations, and functions that only throw.
MADE_GLOBALS = '''// Installed on the global object by bridge.ts; typed here only.
interface Shape { xs: Float32Array; ks: Uint32Array }
declare function pw_spot(idx: number, name: string): { at: string; side: "left" | "right" } | number;
declare function pw_wide(kind: number): boolean | number | [number, number] | null;
declare function pw_pair(kind: number): boolean | number | [number, number] | null;
declare function pw_list(idx: number): number[] | false | null;
declare function pw_shape(idx: number): Shape | "none" | null;
declare function pw_part(idx: number): Shape | "none" | null;
declare function pw_make(idx: number): Shape | string;
declare function pw_sides(idx: number): Shape | string;
'''

MADE_BRIDGE = '''// The bridge: each function has the type it was written with.
const G = globalThis as unknown as Record<string, unknown>;
G.pw_spot = (idx: number, name: string): { at: string; side: "left" | "right" } | number => {
  if (idx < 0) return idx;
  return { at: `${name}:${idx}`, side: name === "" ? "left" : "right" };
};
G.pw_wide = (kind: number): boolean | number | number[] | null => {
  if (kind === 0) return true;
  if (kind === 1) return false;
  if (kind === 2) return 0.25;
  if (kind === 3) return null;
  const x = kind / 2;
  const y = -1;
  return [x, y];
};
G.pw_pair = (kind: number): boolean | number | [number, number] | null => {
  if (kind === 0) return true;
  if (kind === 1) return false;
  if (kind === 2) return 0.25;
  if (kind === 3) return null;
  const x = kind / 2;
  const y = -1;
  return [x, y];
};
function filled(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i + 0.5);
  return out;
}
G.pw_list = (idx: number): number[] | false | null => (idx < 0 ? null : idx === 0 ? false : filled(6));
interface Built { xs: Float32Array; ks: Uint32Array }
G.pw_shape = (idx: number): Built | "none" | null => {
  if (idx < 0) return null;
  if (idx === 0) return "none";
  const out: Built = { xs: new Float32Array([idx]), ks: new Uint32Array([0, 1, idx]) };
  return out;
};
const missing = (what: string): Error => new RangeError(`${what} is not here`);
G.pw_part = (): never => {
  throw missing("part");
};
G.pw_make = (): never => {
  throw new Error("make");
};
G.pw_sides = (): never => {
  throw missing("sides");
};
'''

MADE_MAIN = '''import "./bridge.ts";

function said(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `${e instanceof RangeError} ${(e as Error).name}: ${(e as Error).message}`;
  }
}
const word = (v: boolean | number | [number, number] | null): string => {
  if (!Array.isArray(v)) return `${typeof v} ${v}`;
  const [x, y] = v;
  return `pair ${x} ${y} ${v.length} ${JSON.stringify(v)}`;
};
export function spot(idx: number, name: string): string {
  const r = pw_spot(idx, name);
  return typeof r === "number" ? `miss ${r}` : `${r.at} ${r.side}`;
}
export function wide(kind: number): string {
  return word(pw_wide(kind));
}
export function pair(kind: number): string {
  return word(pw_pair(kind));
}
export function list(idx: number): string {
  const p = pw_list(idx);
  return p === null ? "none" : p === false ? "off" : `${p.length} ${p.join()}`;
}
export function shape(idx: number): string {
  const m = pw_shape(idx);
  if (m === null || m === "none") return String(m);
  return `${m.xs[0]} ${m.xs.length} ${m.ks[2]}`;
}
export function thrown(): string {
  const all = [(): Shape | string | null => pw_part(1), (): Shape | string | null => pw_make(1), (): Shape | string | null => pw_sides(1)];
  return all.map((f) => said(() => typeof f())).join("; ");
}
'''
IDX = {"params": [["idx", "f64"]], "result": "string"}
row("p5-ambient-union-made",
 {"pw.d.ts": dts(["report"]), "globals.d.ts": MADE_GLOBALS, "bridge.ts": MADE_BRIDGE, "main.ts": MADE_MAIN},
 'call spot f64:4 string:"hand" -> string\ncall spot f64:0 string:"" -> string\ncall spot f64:-2 string:"hand" -> string\n' +
 "".join(f"call {f} f64:{k} -> string\n" for f in ("wide", "pair") for k in (0, 1, 2, 3, 5)) +
 "".join(f"call {f} f64:{k} -> string\n" for f in ("list", "shape") for k in (-1, 0, 2)) +
 "call thrown -> string\n",
 profile(["report"], {
  "spot": {"params": [["idx", "f64"], ["name", "string"]], "result": "string"},
  "wide": {"params": [["kind", "f64"]], "result": "string"},
  "pair": {"params": [["kind", "f64"]], "result": "string"},
  "list": IDX,
  "shape": IDX,
  "thrown": {"params": [], "result": "string"},
 }),
 comment="results beside scalars, from functions with types of their own, and functions that only throw")

# Never defined: what only the crossing compiles must not refuse the module,
# here in a check after the lowering (the clock, SC4026).
row("p5-ambient-union-never",
 {"pw.d.ts": dts(["report"]), "globals.d.ts": "declare function pw_never(x: number): { n: number } | number;\n",
  "main.ts": '''export function clock(): string {
  try {
    const r = pw_never(Date.now());
    return typeof r;
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
'''},
 "call clock -> string\n",
 profile(["report"], {"clock": {"params": [], "result": "string"}}),
 comment="a never-defined global whose argument library mode refuses")

# What the crossing compiles must not take a generic function value from the
# rest of the module either.
row("p5-ambient-union-baseline",
 {"pw.d.ts": dts(["report"]), "globals.d.ts": "declare function pw_never(x: unknown): { n: number } | number;\n",
  "main.ts": '''class K {
  a = <T,>(x: T): T => x;
  b = 1;
}
function said(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
export function generic(): string {
  const o: { a: any } = { a: <T,>(x: T): T => x };
  return `${typeof o.a} ${o.a(3)} ${o.a("s")} ${said(() => typeof pw_never(new K()))}`;
}
'''},
 "call generic -> string\n",
 profile(["report"], {"generic": {"params": [], "result": "string"}}),
 comment="a never-defined global whose argument would lose the module its generic function values")

# A generic method of an interface, a tuple shared through a `??` and an
# ambient union that crosses, in one module: it builds only with all three
# rules on (SEMANTICS.md S173, S164, S115).
row("p5-ambient-union-closed-slot",
 {"pw.d.ts": dts(["report"]), "globals.d.ts": "declare function pw_spot(x: number): { n: number } | number;\n",
  "main.ts": '''interface Kit {
  field<Names extends string>(name: string): { name: string; width: number } & { readonly names?: Names };
  readonly version: number;
}
const kit: Kit = {
  field(name: string) {
    return { name, width: 5 };
  },
  version: 1,
};
const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).pw_spot = (x: number): { n: number } | number => (x > 0 ? made : x);
const pair: [number, number] = [2, 1];
const other: number[] = [3];
function first(t: [number, number] | undefined, by: number): number[] {
  const r: number[] = t ?? other;
  r[0] = by;
  return r;
}
export function all(x: number): string {
  const s = pw_spot(x);
  if (typeof s !== "number") s.n++;
  const f = kit.field<"a" | "b">("team");
  const r = first(typeof s === "number" ? undefined : pair, f.width);
  return `${typeof s === "number" ? s : s.n} ${made.n} ${f.name} ${f.names} ${r.join()} ${pair.join()} ${other.join()}`;
}
'''},
 "call all f64:1 -> string\ncall all f64:-1 -> string\n",
 profile(["report"], {"all": {"params": [["x", "f64"]], "result": "string"}}),
 comment="a closed slot, a shared tuple and an ambient union's crossing in one module")

# The crossing is kept where an export's own use of it turns a setting of the
# emitter on (a typed array or a structured clone as a dynamic value).
row("p5-ambient-union-kept",
 {"pw.d.ts": dts(["report"]), "globals.d.ts": "declare function pw_f(x: unknown): { n: number } | number;\n",
  "bridge.ts": "const G = globalThis as unknown as Record<string, unknown>;\nG.pw_f = (x: unknown): number => (x === null ? 0 : 7);\n",
  "main.ts": '''import "./bridge.ts";
function told(r: { n: number } | number): string {
  return typeof r === "number" ? `n${r}` : `r${r.n}`;
}
export function typed(): string {
  return told(pw_f(new Float32Array([1, 2])));
}
export function clone(): string {
  return told(pw_f(structuredClone({ a: 1 })));
}
'''},
 "call typed -> string\ncall clone -> string\n",
 profile(["report"], {"typed": {"params": [], "result": "string"}, "clone": {"params": [], "result": "string"}}),
 comment="arguments only an export makes, which turn emitter settings on")
