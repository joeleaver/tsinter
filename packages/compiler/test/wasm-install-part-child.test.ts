/* The parts of the split child_process builders, as their files install
 * them, and a real instance, whose fields must not hide them:
 * ChildAsyncBuilder (childasync.ts, parts under childasyncb/) and
 * ChildProcBuilder (childproc.ts, parts under childprocb/). installPart
 * itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ChildAsyncBuilder } from "../src/backend/wasm/childasync.js";
import { cpaTypeAccessorsPart } from "../src/backend/wasm/childasyncb/type-accessors.js";
import { cpaTypesPart } from "../src/backend/wasm/childasyncb/types.js";
import { cpaTablePart } from "../src/backend/wasm/childasyncb/table.js";
import { cpaListenersPart } from "../src/backend/wasm/childasyncb/listeners.js";
import { cpaSpawnPart } from "../src/backend/wasm/childasyncb/spawn.js";
import { cpaKillPart } from "../src/backend/wasm/childasyncb/kill.js";
import { cpaStreamListenersPart } from "../src/backend/wasm/childasyncb/stream-listeners.js";
import { cpaStreamTicksPart } from "../src/backend/wasm/childasyncb/stream-ticks.js";
import { cpaStreamEventsPart } from "../src/backend/wasm/childasyncb/stream-events.js";
import { cpaPollPart } from "../src/backend/wasm/childasyncb/poll.js";
import { ChildProcBuilder } from "../src/backend/wasm/childproc.js";
import { cpTypesPart } from "../src/backend/wasm/childprocb/types.js";
import { cpRecordsPart } from "../src/backend/wasm/childprocb/records.js";
import { cpRunPart } from "../src/backend/wasm/childprocb/run.js";
import { cpMessagesPart } from "../src/backend/wasm/childprocb/messages.js";
import { cpValidatePart } from "../src/backend/wasm/childprocb/validate.js";
import { cpSpawnSyncPart } from "../src/backend/wasm/childprocb/spawn-sync.js";
import { cpExecSyncPart } from "../src/backend/wasm/childprocb/exec-sync.js";
import { cpExecFilePart } from "../src/backend/wasm/childprocb/exec-file.js";

describe("the ChildAsyncBuilder's parts", () => {
  const cpaParts: [string, object][] = [
    ["cpaTypeAccessorsPart", cpaTypeAccessorsPart],
    ["cpaTypesPart", cpaTypesPart],
    ["cpaTablePart", cpaTablePart],
    ["cpaListenersPart", cpaListenersPart],
    ["cpaSpawnPart", cpaSpawnPart],
    ["cpaKillPart", cpaKillPart],
    ["cpaStreamListenersPart", cpaStreamListenersPart],
    ["cpaStreamTicksPart", cpaStreamTicksPart],
    ["cpaStreamEventsPart", cpaStreamEventsPart],
    ["cpaPollPart", cpaPollPart],
  ];

  test("the parts listed here are exactly the parts childasync.ts installs", () => {
    const listed = cpaParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ChildAsyncBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on ChildAsyncBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of cpaParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(ChildAsyncBuilder.prototype, key);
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
  test("a ChildAsyncBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ChildAsyncBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ChildAsyncBuilder>[1];
    const cb = new ChildAsyncBuilder(mb, deps);
    const names = installedPartMethods(ChildAsyncBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "streamTField")).toBe(true);
  });
});

describe("the ChildProcBuilder's parts", () => {
  const cpParts: [string, object][] = [
    ["cpTypesPart", cpTypesPart],
    ["cpRecordsPart", cpRecordsPart],
    ["cpRunPart", cpRunPart],
    ["cpMessagesPart", cpMessagesPart],
    ["cpValidatePart", cpValidatePart],
    ["cpSpawnSyncPart", cpSpawnSyncPart],
    ["cpExecSyncPart", cpExecSyncPart],
    ["cpExecFilePart", cpExecFilePart],
  ];

  test("the parts listed here are exactly the parts childproc.ts installs", () => {
    const listed = cpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ChildProcBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ChildProcBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of cpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ChildProcBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ChildProcBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ChildProcBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ChildProcBuilder>[1];
    const cb = new ChildProcBuilder(mb, deps);
    const names = installedPartMethods(ChildProcBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(cb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(cb, "fns")).toBe(true);
    expect(Object.hasOwn(cb, "deps")).toBe(true);
  });
});
