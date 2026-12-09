/* The parts of the split node:diagnostics_channel and AsyncLocalStorage
 * builder, as its file installs them, and a real instance, whose fields
 * must not hide them: DcBuilder (dc.ts, parts under dcb/). installPart
 * itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { DcBuilder } from "../src/backend/wasm/dc.js";
import { dcTypesPart } from "../src/backend/wasm/dcb/types.js";
import { dcCodePart } from "../src/backend/wasm/dcb/code.js";
import { dcCallPart } from "../src/backend/wasm/dcb/call.js";
import { dcChannelsPart } from "../src/backend/wasm/dcb/channels.js";
import { dcStoresPart } from "../src/backend/wasm/dcb/stores.js";
import { dcRunStoresPart } from "../src/backend/wasm/dcb/run-stores.js";
import { dcTraceBodiesPart } from "../src/backend/wasm/dcb/trace-bodies.js";
import { dcTracingPart } from "../src/backend/wasm/dcb/tracing.js";
import { dcImmediatePart } from "../src/backend/wasm/dcb/immediate.js";
import { dcAlsPart } from "../src/backend/wasm/dcb/als.js";

describe("the DcBuilder's parts", () => {
  const dcParts: [string, object][] = [
    ["dcTypesPart", dcTypesPart],
    ["dcCodePart", dcCodePart],
    ["dcCallPart", dcCallPart],
    ["dcChannelsPart", dcChannelsPart],
    ["dcStoresPart", dcStoresPart],
    ["dcRunStoresPart", dcRunStoresPart],
    ["dcTraceBodiesPart", dcTraceBodiesPart],
    ["dcTracingPart", dcTracingPart],
    ["dcImmediatePart", dcImmediatePart],
    ["dcAlsPart", dcAlsPart],
  ];

  test("the parts listed here are exactly the parts dc.ts installs", () => {
    const listed = dcParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DcBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DcBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dcParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DcBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a DcBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DcBuilder>[0];
    const dyn = {} as ConstructorParameters<typeof DcBuilder>[1];
    const deps = {} as ConstructorParameters<typeof DcBuilder>[2];
    const db = new DcBuilder(mb, dyn, deps);
    const names = installedPartMethods(DcBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "chanTField")).toBe(true);
  });
});
