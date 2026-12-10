/* The parts of the split node:dgram builder, as its file installs
 * them, and a real instance, whose fields must not hide them:
 * DgramBuilder (dgram.ts, parts under dgramb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { DgramBuilder } from "../src/backend/wasm/dgram.js";
import { dgramListenersPart } from "../src/backend/wasm/dgramb/listeners.js";
import { dgramClosuresPart } from "../src/backend/wasm/dgramb/closures.js";
import { dgramMemoryPart } from "../src/backend/wasm/dgramb/memory.js";
import { dgramBindPart } from "../src/backend/wasm/dgramb/bind.js";
import { dgramConnectPart } from "../src/backend/wasm/dgramb/connect.js";
import { dgramSendPart } from "../src/backend/wasm/dgramb/send.js";
import { dgramSendCheckPart } from "../src/backend/wasm/dgramb/send-check.js";
import { dgramHandlePart } from "../src/backend/wasm/dgramb/handle.js";

describe("the DgramBuilder's parts", () => {
  const dgramParts: [string, object][] = [
    ["dgramListenersPart", dgramListenersPart],
    ["dgramClosuresPart", dgramClosuresPart],
    ["dgramMemoryPart", dgramMemoryPart],
    ["dgramBindPart", dgramBindPart],
    ["dgramConnectPart", dgramConnectPart],
    ["dgramSendPart", dgramSendPart],
    ["dgramSendCheckPart", dgramSendCheckPart],
    ["dgramHandlePart", dgramHandlePart],
  ];

  test("the parts listed here are exactly the parts dgram.ts installs", () => {
    const listed = dgramParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DgramBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DgramBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dgramParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DgramBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a DgramBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DgramBuilder>[0];
    const deps = {} as ConstructorParameters<typeof DgramBuilder>[1];
    const db = new DgramBuilder(mb, deps);
    const names = installedPartMethods(DgramBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "types")).toBe(true);
  });
});
