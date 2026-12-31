/* What driver/module-loads.ts reads in V8's error text (GH #1399): a limit that
 * is only V8's is no reason to refuse a module, a mistake is. The modules are
 * made by hand, and nothing is compiled. */
import { expect, test } from "vitest";
import { neverLoads } from "../src/driver/module-loads.js";

/** An unsigned LEB128. */
const u = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...u(Math.floor(n / 128))]);
const times = (n: number, ...bytes: number[]): number[] => Array.from({ length: n }, () => bytes).flat();
const section = (id: number, content: number[]): number[] => [id, ...u(content.length), ...content];

/** A module with one function () -> () of this body, and a name for it. Type 0
 * is the function's, type 1 an array of mutable i32. */
function moduleOf(body: number[], name?: string): Uint8Array {
  const code = [0, ...body, 0x0b]; // no locals, the body, end
  const text = [...new TextEncoder().encode(name ?? "")];
  const names = [1, ...u(3 + text.length), 1, 0, ...u(text.length), ...text]; // of functions: one, 0
  return new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, [2, 0x60, 0, 0, 0x5e, 0x7f, 1]),
    ...section(3, [1, 0]),
    ...section(10, [1, ...u(code.length), ...code]),
    ...(name === undefined ? [] : section(0, [4, 0x6e, 0x61, 0x6d, 0x65, ...names])),
  ]);
}

/** An i32.const 0 that stays on the stack at the function's end. */
const MISTAKE = [0x41, 0];

/** What V8 says of the module, for a failure's message. */
function v8Says(bytes: Uint8Array): string {
  try {
    new WebAssembly.Module(bytes);
    return "it loads";
  } catch (e) {
    return (e as Error).message;
  }
}

test.each([
  ["array.new_fixed of 10001 operands", [...times(10001, 0x41, 0), 0xfb, 8, 1, ...u(10001), 0x1a]],
  ["br_table of 65521 labels", [0x41, 0, 0x0e, ...u(65521), ...times(65521, 0), 0]],
])("V8's limit, not invalid: %s", (_what, body) => {
  const bytes = moduleOf(body);
  expect(WebAssembly.validate(bytes), "This V8 takes the module: its limit is gone or higher. Correct the limits named in driver/module-loads.ts and SEMANTICS.md S117 (i), and this test.").toBe(false);
  expect(neverLoads(bytes), `V8's text for this limit changed, so programs that run on wasmtime would be refused. Update LIMIT in driver/module-loads.ts to match: ${v8Says(bytes)}`).toBe(false);
});

test.each([
  ["in a function without a name", undefined],
  ["in one named like a limit", "a too large, maximum is"],
  ["in one whose name also has a quote", 'a" failed internal limit'],
])("a mistake is one: %s", (_where, name) => {
  const bytes = moduleOf(MISTAKE, name);
  expect(neverLoads(bytes), `A module that no engine loads would go out: LIMIT in driver/module-loads.ts takes V8's text for a limit, or V8 no longer takes SAMPLE. V8 says: ${v8Says(bytes)}`).toBe(true);
});
