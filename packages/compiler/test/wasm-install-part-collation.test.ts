/* The parts of the split localeCompare builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * CollationBuilder (collation.ts, parts under collationb/). installPart
 * itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { CollationBuilder } from "../src/backend/wasm/collation.js";
import { collUnpackPart } from "../src/backend/wasm/collationb/unpack.js";
import { collElementsPart } from "../src/backend/wasm/collationb/elements.js";
import { collQuirksPart } from "../src/backend/wasm/collationb/quirks.js";
import { collComparePart } from "../src/backend/wasm/collationb/compare.js";

describe("the CollationBuilder's parts", () => {
  const collParts: [string, object][] = [
    ["collUnpackPart", collUnpackPart],
    ["collElementsPart", collElementsPart],
    ["collQuirksPart", collQuirksPart],
    ["collComparePart", collComparePart],
  ];

  test("the parts listed here are exactly the parts collation.ts installs", () => {
    const listed = collParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(CollationBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on CollationBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of collParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(CollationBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a CollationBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor declares the array types, interns the data segment
    // and adds the globals, so it gets a real module; the trap is only stored.
    const cb = new CollationBuilder(new ModuleBuilder(), 0, () => {});
    const names = installedPartMethods(CollationBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "g")).toBe(true);
  });
});
