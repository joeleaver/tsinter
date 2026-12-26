import * as pw from "pw";
import type { Ray } from "@x/math";
import { at, vec3 } from "./math.ts";
export function run(t: number): void {
  const ray: Ray = { from: [1, 2, 3], dir: [0, t, 1] };
  const p = at(ray, 2);
  for (const v of p) pw.note_f64(v);
  pw.note_f64(vec3.dot(p, ray.dir));
}
