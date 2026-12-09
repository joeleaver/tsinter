/* The parts of the split node:events builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * EventsBuilder (events.ts, parts under eventsb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { EventsBuilder } from "../src/backend/wasm/events.js";
import { evTypesPart } from "../src/backend/wasm/eventsb/types.js";
import { evRegistryPart } from "../src/backend/wasm/eventsb/registry.js";
import { evAddPart } from "../src/backend/wasm/eventsb/add.js";
import { evEmitPart } from "../src/backend/wasm/eventsb/emit.js";
import { evIntrospectionPart } from "../src/backend/wasm/eventsb/introspection.js";
import { evRemovePart } from "../src/backend/wasm/eventsb/remove.js";
import { evErrorBucketPart } from "../src/backend/wasm/eventsb/error-bucket.js";
import { evErrorOpsPart } from "../src/backend/wasm/eventsb/error-ops.js";
import { evMaxListenersPart } from "../src/backend/wasm/eventsb/max-listeners.js";

describe("the EventsBuilder's parts", () => {
  const evParts: [string, object][] = [
    ["evTypesPart", evTypesPart],
    ["evRegistryPart", evRegistryPart],
    ["evAddPart", evAddPart],
    ["evEmitPart", evEmitPart],
    ["evIntrospectionPart", evIntrospectionPart],
    ["evRemovePart", evRemovePart],
    ["evErrorBucketPart", evErrorBucketPart],
    ["evErrorOpsPart", evErrorOpsPart],
    ["evMaxListenersPart", evMaxListenersPart],
  ];

  test("the parts listed here are exactly the parts events.ts installs", () => {
    const listed = evParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(EventsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on EventsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of evParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(EventsBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an EventsBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof EventsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof EventsBuilder>[1];
    const eb = new EventsBuilder(mb, deps);
    const names = installedPartMethods(EventsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(eb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(eb, "fns")).toBe(true);
    expect(Object.hasOwn(eb, "defaultMaxG")).toBe(true);
  });
});
