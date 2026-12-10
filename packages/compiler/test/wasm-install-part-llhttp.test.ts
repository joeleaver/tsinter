/* The parts of the split llhttp builder, as its file installs them, and
 * a real instance, whose fields must not hide them: LlhttpBuilder
 * (http-llhttp.ts, parts under llhttpb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { LlhttpBuilder } from "../src/backend/wasm/http-llhttp.js";
import { llExprsPart } from "../src/backend/wasm/llhttpb/exprs.js";
import { llStatesPart } from "../src/backend/wasm/llhttpb/states.js";
import { llHooksPart } from "../src/backend/wasm/llhttpb/hooks.js";
import { llApiPart } from "../src/backend/wasm/llhttpb/api.js";

describe("the LlhttpBuilder's parts", () => {
  const llParts: [string, object][] = [
    ["llExprsPart", llExprsPart],
    ["llStatesPart", llStatesPart],
    ["llHooksPart", llHooksPart],
    ["llApiPart", llApiPart],
  ];

  test("the parts listed here are exactly the parts http-llhttp.ts installs", () => {
    const listed = llParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(LlhttpBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on LlhttpBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of llParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(LlhttpBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an LlhttpBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores the module and the deps.
    const deps = {} as ConstructorParameters<typeof LlhttpBuilder>[1];
    const bb = new LlhttpBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(LlhttpBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bb, "fns")).toBe(true);
    expect(Object.hasOwn(bb, "blobOffsets")).toBe(true);
  });
});
