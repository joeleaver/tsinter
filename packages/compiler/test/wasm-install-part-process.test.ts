/* The parts of the split process builder, as its file installs them,
 * and a real instance, whose fields must not hide them: ProcessBuilder
 * (process.ts, parts under processb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { ProcessBuilder } from "../src/backend/wasm/process.js";
import { processArgvEnvPart } from "../src/backend/wasm/processb/argv-env.js";
import { processExitPart } from "../src/backend/wasm/processb/exit.js";
import { processUnhandledRejectionPart } from "../src/backend/wasm/processb/unhandled-rejection.js";
import { processRejectionHandledPart } from "../src/backend/wasm/processb/rejection-handled.js";
import { processWarningPart } from "../src/backend/wasm/processb/warning.js";
import { processWarnSettingsPart } from "../src/backend/wasm/processb/warn-settings.js";
import { processKillPart } from "../src/backend/wasm/processb/kill.js";

describe("the ProcessBuilder's parts", () => {
  const processParts: [string, object][] = [
    ["processArgvEnvPart", processArgvEnvPart],
    ["processExitPart", processExitPart],
    ["processUnhandledRejectionPart", processUnhandledRejectionPart],
    ["processRejectionHandledPart", processRejectionHandledPart],
    ["processWarningPart", processWarningPart],
    ["processWarnSettingsPart", processWarnSettingsPart],
    ["processKillPart", processKillPart],
  ];

  test("the parts listed here are exactly the parts process.ts installs", () => {
    const listed = processParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ProcessBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ProcessBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of processParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ProcessBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a ProcessBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof ProcessBuilder>[0];
    const deps = {} as ConstructorParameters<typeof ProcessBuilder>[1];
    const pb = new ProcessBuilder(mb, deps);
    const names = installedPartMethods(ProcessBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "argvGlobal")).toBe(true);
  });
});
