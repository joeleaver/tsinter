/* Node's TypeError for a callee that is not a function or a constructor
 * names it as V8 does: without the parentheses and the TypeScript-only
 * wrappers that type stripping erases (`as`, `satisfies`, `!`, `<T>`), so
 * `(x as any)()` throws `x is not a function`, not `value is not …`
 * (v8CallSpelling in lowering/calls/v8-spelling.ts). Found by the narrowing sweep under
 * unit N3's overlay, where a widened read reaches these call paths, but
 * true of every build. Each row equals Node (spawned at test time) on both
 * WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const HEAD = `const t = (f: () => unknown): void => { try { f(); } catch (e) { console.log((e as Error).message); } };
let x: any = 1;
const o: any = { a: 1, b: { c: 1 } };
class C { x: any = 2; go(): void { t(() => (this.x as any)()); t(() => new (this.x as any)()); t(() => (this.x as any)\`q\`); } }`;

const ROWS: Row[] = [
  { id: "call", src: `${HEAD}\nt(() => (x as any)());\nt(() => (x)());\nt(() => x!());\nt(() => (<any>x)());` },
  { id: "member", src: `${HEAD}\nt(() => (o.a as any)());\nt(() => (o.b.c satisfies unknown as any)());\nt(() => (o["a"] as any)());` },
  { id: "new", src: `${HEAD}\nt(() => new (x as any)());\nt(() => new (x)());\nt(() => new (o.a as any)());` },
  { id: "tagged", src: `${HEAD}\nt(() => (x as any)\`a\`);\nt(() => (o.a as any)\`a\`);` },
  { id: "this", src: `${HEAD}\nnew C().go();` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`callee spelling (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
