// Re-exports an ambient-only export of a.ts: Node links this re-export
// too, so the program fails before any module runs.
export { ok, ek as e2 } from "./a.ts";
console.log("mid.ts runs");
