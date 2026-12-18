// The stdlib: a field read answers by the field's width.
export type Read = boolean | number | [number, number, number] | [number, number, number, number] | null;
const VEC3 = 3;
const QUAT = 4;
export function get(idx: number, width: number): Read {
  if (width === VEC3) return pw_getVec3(idx, 1, 2);
  if (width === QUAT) return pw_getQuat(idx, 1, 2);
  return null;
}
