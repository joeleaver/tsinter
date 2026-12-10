/* The parts of the split fetch() builder, as its file installs them,
 * and a real instance, whose fields must not hide them: FetchBuilder
 * (fetch.ts, parts under fetchb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { FetchBuilder } from "../src/backend/wasm/fetch.js";
import { fetchTypesPart } from "../src/backend/wasm/fetchb/types.js";
import { fetchHostPart } from "../src/backend/wasm/fetchb/host.js";
import { fetchRequestPart } from "../src/backend/wasm/fetchb/request.js";
import { fetchPollPart } from "../src/backend/wasm/fetchb/poll.js";
import { fetchSignalPart } from "../src/backend/wasm/fetchb/signal.js";
import { fetchSurfacePart } from "../src/backend/wasm/fetchb/surface.js";

describe("the FetchBuilder's parts", () => {
  const fetchParts: [string, object][] = [
    ["fetchTypesPart", fetchTypesPart],
    ["fetchHostPart", fetchHostPart],
    ["fetchRequestPart", fetchRequestPart],
    ["fetchPollPart", fetchPollPart],
    ["fetchSignalPart", fetchSignalPart],
    ["fetchSurfacePart", fetchSurfacePart],
  ];

  test("the parts listed here are exactly the parts fetch.ts installs", () => {
    const listed = fetchParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FetchBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FetchBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fetchParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FetchBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FetchBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FetchBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FetchBuilder>[1];
    const fb = new FetchBuilder(mb, deps);
    const names = installedPartMethods(FetchBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "globalsField")).toBe(true);
  });
});
