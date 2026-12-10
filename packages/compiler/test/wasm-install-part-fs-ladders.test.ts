/* The parts of the split fs argument-validation ladders' builder, as its
 * file installs them, and a real instance, whose fields must not hide
 * them: FsLaddersBuilder (fs-ladders.ts, parts under fsl/). installPart
 * itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { FsLaddersBuilder } from "../src/backend/wasm/fs-ladders.js";
import { fslTimestampPart } from "../src/backend/wasm/fsl/timestamp.js";
import { fslExistsPart } from "../src/backend/wasm/fsl/exists.js";
import { fslEncodingPart } from "../src/backend/wasm/fsl/encoding.js";
import { fslMkdtempPart } from "../src/backend/wasm/fsl/mkdtemp.js";
import { fslPathOptsPart } from "../src/backend/wasm/fsl/path-opts.js";
import { fslStreamOptsPart } from "../src/backend/wasm/fsl/stream-opts.js";
import { fslReadPart } from "../src/backend/wasm/fsl/read.js";
import { fslLchmodPart } from "../src/backend/wasm/fsl/lchmod.js";

describe("the FsLaddersBuilder's parts", () => {
  const fslParts: [string, object][] = [
    ["fslTimestampPart", fslTimestampPart],
    ["fslExistsPart", fslExistsPart],
    ["fslEncodingPart", fslEncodingPart],
    ["fslMkdtempPart", fslMkdtempPart],
    ["fslPathOptsPart", fslPathOptsPart],
    ["fslStreamOptsPart", fslStreamOptsPart],
    ["fslReadPart", fslReadPart],
    ["fslLchmodPart", fslLchmodPart],
  ];

  test("the parts listed here are exactly the parts fs-ladders.ts installs", () => {
    const listed = fslParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FsLaddersBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FsLaddersBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fslParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FsLaddersBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FsLaddersBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FsLaddersBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FsLaddersBuilder>[1];
    const fb = new FsLaddersBuilder(mb, deps);
    const names = installedPartMethods(FsLaddersBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "deps")).toBe(true);
  });
});
