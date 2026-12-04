// The entry: the host module's namespace is `pw` here, and wins over the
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
