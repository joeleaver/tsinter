import "./bridge.ts";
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
