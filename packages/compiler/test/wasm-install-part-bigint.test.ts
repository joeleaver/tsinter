/* The parts of the split BigInt builder, as its file installs them, and
 * a real instance, whose fields must not hide them: BigBuilder
 * (bigint.ts, parts under bigintb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { BigBuilder } from "../src/backend/wasm/bigint.js";
import { bigFormsPart } from "../src/backend/wasm/bigintb/forms.js";
import { bigArithPart } from "../src/backend/wasm/bigintb/arith.js";
import { bigBitwisePart } from "../src/backend/wasm/bigintb/bitwise.js";
import { bigComparePart } from "../src/backend/wasm/bigintb/compare.js";
import { bigStringsPart } from "../src/backend/wasm/bigintb/strings.js";
import { bigFixedWidthPart } from "../src/backend/wasm/bigintb/fixed-width.js";

describe("the BigBuilder's parts", () => {
  const bigParts: [string, object][] = [
    ["bigFormsPart", bigFormsPart],
    ["bigArithPart", bigArithPart],
    ["bigBitwisePart", bigBitwisePart],
    ["bigComparePart", bigComparePart],
    ["bigStringsPart", bigStringsPart],
    ["bigFixedWidthPart", bigFixedWidthPart],
  ];

  test("the parts listed here are exactly the parts bigint.ts installs", () => {
    const listed = bigParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(BigBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on BigBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of bigParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(BigBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a BigBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor declares the $big type and the C compiler's types,
    // so it gets a real module; the deps are only stored.
    const deps = {} as ConstructorParameters<typeof BigBuilder>[1];
    const bb = new BigBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(BigBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bb, "fns")).toBe(true);
    expect(Object.hasOwn(bb, "lits")).toBe(true);
  });
});
