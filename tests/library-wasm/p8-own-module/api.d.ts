declare module "@x/math" {
  export type Vec3 = readonly [x: number, y: number, z: number];
  export interface Ray { from: Vec3; dir: Vec3 }
  export const vec3: { add(a: Vec3, b: Vec3): Vec3; dot(a: Vec3, b: Vec3): number };
  export function at(r: Ray, t: number): Vec3;
}
