/* The parts of the split instruction emitter, as its file installs
 * them, and a real instance, whose fields must not hide them: Code
 * (code.ts, parts under codeb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { Code } from "../src/backend/wasm/code.js";
import { codeControlPart } from "../src/backend/wasm/codeb/control.js";
import { codeMemoryPart } from "../src/backend/wasm/codeb/memory.js";
import { codeNumericPart } from "../src/backend/wasm/codeb/numeric.js";
import { codeGcPart } from "../src/backend/wasm/codeb/gc.js";

describe("the Code's parts", () => {
  const codeParts: [string, object][] = [
    ["codeControlPart", codeControlPart],
    ["codeMemoryPart", codeMemoryPart],
    ["codeNumericPart", codeNumericPart],
    ["codeGcPart", codeGcPart],
  ];

  test("the parts listed here are exactly the parts code.ts installs", () => {
    const listed = codeParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Code)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Code.prototype, as installed, not enumerable", () => {
    for (const [name, part] of codeParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Code.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a Code instance has no own property named like a member installPart put on its prototype", () => {
    const c = new Code();
    const names = installedPartMethods(Code);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(c, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(c, "w")).toBe(true);
    expect(Object.hasOwn(c, "noTrapHook")).toBe(true);
  });
});
