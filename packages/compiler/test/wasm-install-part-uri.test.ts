/* The parts of the split URI-codec and base64 builder, as its file
 * installs them, and a real instance, whose fields must not hide them:
 * UriBuilder (uri.ts, parts under urib/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { UriBuilder } from "../src/backend/wasm/uri.js";
import { uriEncodePart } from "../src/backend/wasm/urib/encode.js";
import { uriDecodePart } from "../src/backend/wasm/urib/decode.js";
import { uriBase64AlphabetPart } from "../src/backend/wasm/urib/base64-alphabet.js";
import { uriAtobPart } from "../src/backend/wasm/urib/atob.js";
import { uriBtoaPart } from "../src/backend/wasm/urib/btoa.js";

describe("the UriBuilder's parts", () => {
  const uriParts: [string, object][] = [
    ["uriEncodePart", uriEncodePart],
    ["uriDecodePart", uriDecodePart],
    ["uriBase64AlphabetPart", uriBase64AlphabetPart],
    ["uriAtobPart", uriAtobPart],
    ["uriBtoaPart", uriBtoaPart],
  ];

  test("the parts listed here are exactly the parts uri.ts installs", () => {
    const listed = uriParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(UriBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on UriBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of uriParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(UriBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a UriBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof UriBuilder>[0];
    const deps = {} as ConstructorParameters<typeof UriBuilder>[1];
    const ub = new UriBuilder(mb, deps);
    const names = installedPartMethods(UriBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ub, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ub, "fns")).toBe(true);
    expect(Object.hasOwn(ub, "deps")).toBe(true);
  });
});
