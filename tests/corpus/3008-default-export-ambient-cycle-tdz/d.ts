// d.ts runs inside c.ts's import (through mid.ts), before c.ts's export
// statement.
import { default as v, w as z } from "./mid.ts";
try {
  console.log("d reads", v);
} catch (e) {
  console.log("d caught", (e as Error).name, (e as Error).message.endsWith("before initialization"));
}
try {
  console.log("d reads", z);
} catch (e) {
  console.log("d caught", (e as Error).name, (e as Error).message.endsWith("before initialization"));
}
console.log("d continues");
export function showZ(): string {
  return `${v} / ${z}`;
}
