/* The parts of the split promise-runtime builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * PromiseBuilder (promises.ts, parts under promisesb/). installPart
 * itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { PromiseBuilder } from "../src/backend/wasm/promises.js";
import { promiseWaitersPart } from "../src/backend/wasm/promisesb/waiters.js";
import { promiseHandledPart } from "../src/backend/wasm/promisesb/handled.js";
import { promiseSettlePart } from "../src/backend/wasm/promisesb/settle.js";
import { promiseReportPart } from "../src/backend/wasm/promisesb/report.js";

describe("the PromiseBuilder's parts", () => {
  const promiseParts: [string, object][] = [
    ["promiseWaitersPart", promiseWaitersPart],
    ["promiseHandledPart", promiseHandledPart],
    ["promiseSettlePart", promiseSettlePart],
    ["promiseReportPart", promiseReportPart],
  ];

  test("the parts listed here are exactly the parts promises.ts installs", () => {
    const listed = promiseParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(PromiseBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on PromiseBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of promiseParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(PromiseBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a PromiseBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof PromiseBuilder>[0];
    const deps = {} as ConstructorParameters<typeof PromiseBuilder>[2];
    const pb = new PromiseBuilder(mb, 0, deps);
    const names = installedPartMethods(PromiseBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "settleBody")).toBe(true);
  });
});
