/* The parts of the split node:zlib builder, as its file installs them,
 * and a real instance, whose fields must not hide them: ZlibBuilder
 * (zlib.ts, parts under zlibb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ZlibBuilder } from "../src/backend/wasm/zlib.js";
import { zlIoPart } from "../src/backend/wasm/zlibb/io.js";
import { zlWindowPart } from "../src/backend/wasm/zlibb/window.js";
import { zlTreesBuildPart } from "../src/backend/wasm/zlibb/trees-build.js";
import { zlTreesSendPart } from "../src/backend/wasm/zlibb/trees-send.js";
import { zlDeflateStrategiesPart } from "../src/backend/wasm/zlibb/deflate-strategies.js";
import { zlDeflatePart } from "../src/backend/wasm/zlibb/deflate.js";
import { zlInflateTablePart } from "../src/backend/wasm/zlibb/inflate-table.js";
import { zlInflatePart } from "../src/backend/wasm/zlibb/inflate.js";

describe("the ZlibBuilder's parts", () => {
  const zlParts: [string, object][] = [
    ["zlIoPart", zlIoPart],
    ["zlWindowPart", zlWindowPart],
    ["zlTreesBuildPart", zlTreesBuildPart],
    ["zlTreesSendPart", zlTreesSendPart],
    ["zlDeflateStrategiesPart", zlDeflateStrategiesPart],
    ["zlDeflatePart", zlDeflatePart],
    ["zlInflateTablePart", zlInflateTablePart],
    ["zlInflatePart", zlInflatePart],
  ];

  test("the parts listed here are exactly the parts zlib.ts installs", () => {
    const listed = zlParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ZlibBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on ZlibBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of zlParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(ZlibBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ZlibBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ZlibBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ZlibBuilder>[1];
    const zb = new ZlibBuilder(mb, deps);
    const names = installedPartMethods(ZlibBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(zb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(zb, "fns")).toBe(true);
    expect(Object.hasOwn(zb, "zbField")).toBe(true);
  });
});
