/* The parts of the split case-conversion builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * CasingBuilder (casing.ts, parts under casingb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { CasingBuilder } from "../src/backend/wasm/casing.js";
import { casingPredicatesPart } from "../src/backend/wasm/casingb/predicates.js";
import { casingCodePointPart } from "../src/backend/wasm/casingb/code-point.js";
import { casingStringPart } from "../src/backend/wasm/casingb/string.js";

describe("the CasingBuilder's parts", () => {
  const casingParts: [string, object][] = [
    ["casingPredicatesPart", casingPredicatesPart],
    ["casingCodePointPart", casingCodePointPart],
    ["casingStringPart", casingStringPart],
  ];

  test("the parts listed here are exactly the parts casing.ts installs", () => {
    const listed = casingParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(CasingBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on CasingBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of casingParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(CasingBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a CasingBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor interns the tables and declares the globals, so it
    // gets a real module; the string type index is only stored.
    const cb = new CasingBuilder(new ModuleBuilder(), 0);
    const names = installedPartMethods(CasingBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "gInitCount")).toBe(true);
  });
});
