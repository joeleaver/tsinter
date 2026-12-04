// b.ts runs inside a.ts's import, before a.ts's export statement.
import y from "./a.ts";
try {
  console.log("b reads", y);
} catch (e) {
  console.log("b caught", (e as Error).name, (e as Error).message.endsWith("before initialization"));
}
console.log("b continues");
export function showY(): number {
  return y;
}
