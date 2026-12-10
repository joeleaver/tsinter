/* The parts of the split URL domain-to-ASCII builder, as its file
 * installs them, and a real instance, whose fields must not hide them:
 * IdnaBuilder (url-idna.ts, parts under idnab/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { IdnaBuilder } from "../src/backend/wasm/url-idna.js";
import { idnaTablesPart } from "../src/backend/wasm/idnab/tables.js";
import { idnaCpbufPart } from "../src/backend/wasm/idnab/cpbuf.js";
import { idnaTranscodingPart } from "../src/backend/wasm/idnab/transcoding.js";
import { idnaMappingPart } from "../src/backend/wasm/idnab/mapping.js";
import { idnaNormalizationPart } from "../src/backend/wasm/idnab/normalization.js";
import { idnaPunycodePart } from "../src/backend/wasm/idnab/punycode.js";
import { idnaValidityPart } from "../src/backend/wasm/idnab/validity.js";
import { idnaToAsciiPart } from "../src/backend/wasm/idnab/to-ascii.js";

describe("the IdnaBuilder's parts", () => {
  const idnaParts: [string, object][] = [
    ["idnaTablesPart", idnaTablesPart],
    ["idnaCpbufPart", idnaCpbufPart],
    ["idnaTranscodingPart", idnaTranscodingPart],
    ["idnaMappingPart", idnaMappingPart],
    ["idnaNormalizationPart", idnaNormalizationPart],
    ["idnaPunycodePart", idnaPunycodePart],
    ["idnaValidityPart", idnaValidityPart],
    ["idnaToAsciiPart", idnaToAsciiPart],
  ];

  test("the parts listed here are exactly the parts url-idna.ts installs", () => {
    const listed = idnaParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(IdnaBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on IdnaBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of idnaParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(IdnaBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an IdnaBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores the module and the bytes type's getter.
    const ib = new IdnaBuilder(new ModuleBuilder(), () => 0);
    const names = installedPartMethods(IdnaBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ib, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ib, "fns")).toBe(true);
    expect(Object.hasOwn(ib, "globals")).toBe(true);
  });
});
