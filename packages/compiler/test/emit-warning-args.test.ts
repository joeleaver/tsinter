/* GH #1051: process.emitWarning reads its arguments as Node does
 * (lib/internal/process/warning.js): an explicit undefined is an argument not
 * given, a function in the code's place is the constructor, an options object
 * may leave any field undefined, and an Error keeps its own name, code and
 * detail. The rows compare the listener's view, the error thrown, and the
 * report on stderr, with the process id left out. */
import { describe, expect, test } from "vitest";
import { runBoth, scratchDir, type Out, type Row } from "./top10-paperclip-rows.js";

const scratch = scratchDir("emit-warning-args");

const PRELUDE = `export {};
process.on("warning", (w: any) => { console.log("listener", w.name, w.message, w.code, w.detail); });
const undef: any = undefined;
function ctor(): void {}
function thrown(id: string, e: any): void { console.log(id, e.name, e.code, e.message); }
`;

/** Each call is emitted where a throw reaches the enclosing `catch`. */
const inTry = (id: string, call: string): string =>
  `try { ${call}; console.log("${id}", "returned"); } catch (e) { thrown("${id}", e); }\n`;

/** Combinations that this fix changes: each row fails without it. */
const CHANGED: Record<string, string> = {
  "type-undefined": `process.emitWarning("m", undefined)`,
  "type-undefined-value": `process.emitWarning("m", undef)`,
  "type-undefined-code": `process.emitWarning("m", undefined, "C")`,
  "type-undefined-code-empty": `process.emitWarning("m", undefined, "")`,
  "type-undefined-code-undefined": `process.emitWarning("m", undefined, undefined)`,
  "type-undefined-code-function": `process.emitWarning("m", undefined, ctor as any)`,
  "type-undefined-code-bad": `process.emitWarning("m", undefined, 5 as any)`,
  "code-undefined": `process.emitWarning("m", "T", undefined)`,
  "code-undefined-ctor": `process.emitWarning("m", "T", undefined, ctor)`,
  "code-function": `process.emitWarning("m", "T", ctor as any)`,
  "code-arrow": `process.emitWarning("m", "T", (() => 1) as any)`,
  "code-empty": `process.emitWarning("m", "T", "")`,
  "type-empty": `process.emitWarning("m", "", "C")`,
  "type-bytes": `process.emitWarning("m", new Uint8Array(2) as any)`,
  "options-undefined": `process.emitWarning("m", { type: undefined, code: undefined, detail: undefined })`,
  "options-type-undefined": `process.emitWarning("m", { type: undefined, code: "C", detail: "d" })`,
  "options-type-empty": `process.emitWarning("m", { type: "", code: "C" })`,
  "options-code-undefined": `process.emitWarning("m", { type: "T", code: undefined })`,
  "options-code-function": `process.emitWarning("m", { type: "T", code: ctor } as any)`,
  "options-detail-number": `process.emitWarning("m", { type: "T", detail: 5 } as any)`,
  "error-type-undefined": `process.emitWarning(new TypeError("m"), undefined)`,
  "error-type-undefined-code": `process.emitWarning(new TypeError("m"), undefined, "C")`,
  "error-code": `process.emitWarning(new TypeError("m"), "T", "C")`,
  "error-code-undefined": `process.emitWarning(new TypeError("m"), "T", undefined)`,
  "error-code-function": `process.emitWarning(new TypeError("m"), "T", ctor as any)`,
  "error-options": `process.emitWarning(new TypeError("m"), { type: "T", code: "C", detail: "d" })`,
  "type-and-warning-bad": `process.emitWarning(1 as any, 2 as any)`,
  "code-and-warning-bad": `process.emitWarning(1 as any, "T", 3 as any)`,
};

/** Combinations that were right and stay so. */
const SAME: Record<string, string> = {
  "plain": `process.emitWarning("m")`,
  "type": `process.emitWarning("m", "T")`,
  "type-code": `process.emitWarning("m", "T", "C")`,
  "type-code-ctor": `process.emitWarning("m", "T", "C", ctor)`,
  "ctor-code": `process.emitWarning("m", ctor as any, 5 as any)`,
  "options": `process.emitWarning("m", { type: "T", code: "C", detail: "d" })`,
  "options-empty": `process.emitWarning("m", {})`,
  "options-then-code": `process.emitWarning("m", { type: "T" } as any, 5 as any)`,
  "error": `process.emitWarning(new TypeError("m"))`,
  "error-type": `process.emitWarning(new TypeError("m"), "T")`,
  "type-null": `process.emitWarning("m", null as any)`,
  "type-number": `process.emitWarning("m", 5 as any)`,
  "type-boolean": `process.emitWarning("m", false as any)`,
  "type-array": `process.emitWarning("m", ["T"] as any)`,
  "error-type-number": `process.emitWarning(new TypeError("m"), 5 as any)`,
  "code-null": `process.emitWarning("m", "T", null as any)`,
  "code-number": `process.emitWarning("m", "T", 5 as any)`,
  "code-object": `process.emitWarning("m", "T", {} as any)`,
  "warning-undefined": `process.emitWarning(undefined as any)`,
  "warning-object": `process.emitWarning({} as any, "T")`,
};

const noPid = (o: Out): Out => ({ ...o, stderr: o.stderr.replace(/\(node:\d+\)/g, "(node:PID)") });

async function same(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const { node, got } = await runBoth(scratch, row, backend);
  expect(node.exitCode, row.id).toBe(0);
  expect(noPid(got), row.id).toEqual(noPid(node));
}

describe.each(["wasm", "wasm-native"] as const)("process.emitWarning's arguments on %s", (backend) => {
  test.each(Object.entries(CHANGED))("%s", async (id, call) => {
    await same({ id, files: { "main.ts": PRELUDE + inTry(id, call) } }, backend);
  }, 120_000);

  test("the combinations that were right already", async () => {
    const calls = Object.entries(SAME).map(([id, call]) => inTry(id, call)).join("");
    await same({ id: "same", files: { "main.ts": PRELUDE + calls } }, backend);
  }, 120_000);
});
