import "./bridge.ts";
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
