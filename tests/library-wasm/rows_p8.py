# P8 rows: a library that writes its API as a `declare module` block and makes
# the values itself (GH #1106, frontend/types/own-modules.ts), beside a host
# module whose block looks the same.
from rowlib import dts, profile, row

MATH = '''declare module "@x/math" {
  export type Vec3 = readonly [x: number, y: number, z: number];
  export interface Ray { from: Vec3; dir: Vec3 }
  export const vec3: { add(a: Vec3, b: Vec3): Vec3; dot(a: Vec3, b: Vec3): number };
  export function at(r: Ray, t: number): Vec3;
}
'''
IMPL = '''import type * as M from "@x/math";
export const vec3: typeof M.vec3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};
export const at: typeof M.at = (r, t) => vec3.add(r.from, [r.dir[0] * t, r.dir[1] * t, r.dir[2] * t]);
'''
MAIN = '''import * as pw from "pw";
import type { Ray } from "@x/math";
import { at, vec3 } from "./math.ts";
export function run(t: number): void {
  const ray: Ray = { from: [1, 2, 3], dir: [0, t, 1] };
  const p = at(ray, 2);
  for (const v of p) pw.note_f64(v);
  pw.note_f64(vec3.dot(p, ray.dir));
}
'''
# Not math.d.ts: a tsconfig "include" leaves out a .d.ts beside its .ts.
FILES = {"pw.d.ts": dts(["note_f64", "report"]), "api.d.ts": MATH, "math.ts": IMPL, "main.ts": MAIN}
EXPORTS = {"run": {"params": [["t", "f64"]]}}
DRIVE = "call run f64:1.5\ncall run f64:-4\n"

row("p8-own-module", FILES, DRIVE, profile(["note_f64", "report"], EXPORTS))
row("p8-own-module-noprofile", FILES, DRIVE)

# The profile gives '@x/math' to the host, so its types stay the host's.
hosted = profile(["note_f64", "report"], EXPORTS)
hosted["imports"]["@x/math"] = {"seed": {"params": [], "result": "f64"}}
row("p8-refuse-own-module-in-profile", FILES, DRIVE, hosted, refuse="SC2011 values of type")
