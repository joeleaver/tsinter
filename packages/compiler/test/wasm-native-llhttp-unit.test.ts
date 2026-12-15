// The fetch parser's translation (undici's llhttp wasm through wasm2c) is
// linked into the same executable as the program's own translation, so every
// symbol a translation defines for the runner must be renamed in it, or the
// link fails with a duplicate definition. GH #585 added `_fenced` to the
// runner's entry points; this pins that every entry wasm2c emits, now and
// later, is covered by llhttpUnitC's renames. No compiler run: text only.
import { expect, test } from "vitest";
import { llhttpUnitC } from "../src/backend/wasm-native.js";
import { RUNNER_ENTRIES } from "../src/backend/wasm2c.js";

test("the llhttp unit renames every runner entry point the translation defines", () => {
  const c = llhttpUnitC();
  const renamed = new Set([...c.matchAll(/^#define (w_\w+) wn_llw_\w+$/gm)].map((m) => m[1]!));
  // what the translation defines at file scope for the runner
  const defined = new Set([...c.matchAll(/^(?:const int |[\w ]+ \*?)(w_(?:export|has)_\w+)\b/gm)].map((m) => m[1]!));
  for (const [name] of RUNNER_ENTRIES) {
    expect(defined, `the translation defines w_has_${name}`).toContain(`w_has_${name}`);
  }
  expect(defined.has("w_has__fenced")).toBe(true);
  expect(defined.has("w_export_memory")).toBe(true);
  const unrenamed = [...defined].filter((s) => !renamed.has(s));
  expect(unrenamed).toEqual([]);
});
