/* The parts of the split timer runtime builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * TimerBuilder (timers.ts, parts under timersb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { TimerBuilder } from "../src/backend/wasm/timers.js";
import { timersHeapPart } from "../src/backend/wasm/timersb/heap.js";
import { timersTimeoutsPart } from "../src/backend/wasm/timersb/timeouts.js";
import { timersImmediatesPart } from "../src/backend/wasm/timersb/immediates.js";
import { timersPumpPart } from "../src/backend/wasm/timersb/pump.js";

describe("the TimerBuilder's parts", () => {
  const timerParts: [string, object][] = [
    ["timersHeapPart", timersHeapPart],
    ["timersTimeoutsPart", timersTimeoutsPart],
    ["timersImmediatesPart", timersImmediatesPart],
    ["timersPumpPart", timersPumpPart],
  ];

  test("the parts listed here are exactly the parts timers.ts installs", () => {
    const listed = timerParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(TimerBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on TimerBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of timerParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(TimerBuilder.prototype, key);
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
  test("a TimerBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof TimerBuilder>[0];
    const deps = {} as ConstructorParameters<typeof TimerBuilder>[1];
    const tb = new TimerBuilder(mb, deps);
    const names = installedPartMethods(TimerBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(tb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(tb, "fns")).toBe(true);
    expect(Object.hasOwn(tb, "heapG")).toBe(true);
  });
});
