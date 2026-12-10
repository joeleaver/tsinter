/* The parts of the split string-method builder, as its file installs
 * them, and a real instance, whose fields must not hide them: StrBuilder
 * (strings.ts, parts under stringsb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { StrBuilder } from "../src/backend/wasm/strings.js";
import { strSupportPart } from "../src/backend/wasm/stringsb/support.js";
import { strUnitsPart } from "../src/backend/wasm/stringsb/units.js";
import { strSearchPart } from "../src/backend/wasm/stringsb/search.js";
import { strSlicePart } from "../src/backend/wasm/stringsb/slice.js";
import { strResizePart } from "../src/backend/wasm/stringsb/resize.js";
import { strWellFormedPart } from "../src/backend/wasm/stringsb/well-formed.js";
import { strFromCodePart } from "../src/backend/wasm/stringsb/from-code.js";

describe("the StrBuilder's parts", () => {
  const strParts: [string, object][] = [
    ["strSupportPart", strSupportPart],
    ["strUnitsPart", strUnitsPart],
    ["strSearchPart", strSearchPart],
    ["strSlicePart", strSlicePart],
    ["strResizePart", strResizePart],
    ["strWellFormedPart", strWellFormedPart],
    ["strFromCodePart", strFromCodePart],
  ];

  test("the parts listed here are exactly the parts strings.ts installs", () => {
    const listed = strParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(StrBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on StrBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of strParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(StrBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a StrBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof StrBuilder>[0];
    const deps = {} as ConstructorParameters<typeof StrBuilder>[2];
    const sb = new StrBuilder(mb, 0, deps);
    const names = installedPartMethods(StrBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(sb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(sb, "fns")).toBe(true);
    expect(Object.hasOwn(sb, "deps")).toBe(true);
  });
});
