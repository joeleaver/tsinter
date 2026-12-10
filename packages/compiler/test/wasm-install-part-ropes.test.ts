/* The parts of the split string-concatenation-node builder, as its file
 * installs them, and a real instance, whose fields must not hide them:
 * Ropes (ropes.ts, parts under ropesb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import type { ModuleBuilder } from "../src/backend/wasm/module.js";
import { Ropes } from "../src/backend/wasm/ropes.js";
import { ropesFlattenPart } from "../src/backend/wasm/ropesb/flatten.js";
import { ropesConcatPart } from "../src/backend/wasm/ropesb/concat.js";

describe("the Ropes's parts", () => {
  const ropesParts: [string, object][] = [
    ["ropesFlattenPart", ropesFlattenPart],
    ["ropesConcatPart", ropesConcatPart],
  ];

  test("the parts listed here are exactly the parts ropes.ts installs", () => {
    const listed = ropesParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Ropes)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Ropes.prototype, as installed, not enumerable", () => {
    for (const [name, part] of ropesParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Ropes.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a Ropes instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments (every type and function
    // is declared on first use), so placeholders make a real instance.
    const r = new Ropes({} as ModuleBuilder, 0, () => 0, () => 0);
    const names = installedPartMethods(Ropes);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(r, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(r, "fns")).toBe(true);
    expect(Object.hasOwn(r, "mb")).toBe(true);
  });
});
