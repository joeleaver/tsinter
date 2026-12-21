// The entry: drives the stdlib, which calls the bridge's globals.
import "./bridge.ts";
import { chatter, total } from "./stdlib.ts";

export function talk(n: number): void {
  chatter(n);
}
export function sum(n: number): number {
  return total(n);
}
