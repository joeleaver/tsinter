import type * as M from "@x/math";
export const vec3: typeof M.vec3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};
export const at: typeof M.at = (r, t) => vec3.add(r.from, [r.dir[0] * t, r.dir[1] * t, r.dir[2] * t]);
