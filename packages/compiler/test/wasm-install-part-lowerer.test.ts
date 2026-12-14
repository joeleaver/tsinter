/* The parts of the split frontend lowerer, as its file installs them,
 * and a real instance, whose fields (its own and its state bases') must
 * not hide them: Lowerer (frontend/lowering/lowerer.ts, parts under
 * lowererb/). installPart itself: wasm-install-part.test.ts. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { lwSymbolsPart } from "../src/frontend/lowering/lowererb/symbols.js";
import { lwCjsInteropPart } from "../src/frontend/lowering/lowererb/cjs-interop.js";
import { lwProgramPart } from "../src/frontend/lowering/lowererb/program.js";
import { lwLowerProgramPart } from "../src/frontend/lowering/lowererb/lower-program.js";
import { lwDiagnosticsPart } from "../src/frontend/lowering/lowererb/diagnostics.js";
import { lwTypeQueriesPart } from "../src/frontend/lowering/lowererb/type-queries.js";
import { lwPresencePart } from "../src/frontend/lowering/lowererb/presence.js";
import { lwBoundaryPart } from "../src/frontend/lowering/lowererb/boundary.js";
import { lwCoercePart } from "../src/frontend/lowering/lowererb/coerce.js";
import { lwWidthPart } from "../src/frontend/lowering/lowererb/width.js";
import { lwWidthHelpersPart } from "../src/frontend/lowering/lowererb/width-helpers.js";
import { lwFnAdaptersPart } from "../src/frontend/lowering/lowererb/fn-adapters.js";
import { lwUnionRetagPart } from "../src/frontend/lowering/lowererb/union-retag.js";
import { lwJsvalPart } from "../src/frontend/lowering/lowererb/jsval.js";
import { lwExpectingPart } from "../src/frontend/lowering/lowererb/expecting.js";
import { lwFunctionsPart } from "../src/frontend/lowering/lowererb/functions.js";
import { lwClassesPart } from "../src/frontend/lowering/lowererb/classes.js";
import { lwScopingPart } from "../src/frontend/lowering/lowererb/scoping.js";
import { lwStatementsPart } from "../src/frontend/lowering/lowererb/statements.js";
import { lwExpressionsPart } from "../src/frontend/lowering/lowererb/expressions.js";
import { lwMembersPart } from "../src/frontend/lowering/lowererb/members.js";
import { lwBuiltinNamespacesPart } from "../src/frontend/lowering/lowererb/builtin-namespaces.js";
import { lwStdlibPart } from "../src/frontend/lowering/lowererb/stdlib.js";

describe("the Lowerer's parts", () => {
  const lwParts: [string, object][] = [
    ["lwSymbolsPart", lwSymbolsPart],
    ["lwCjsInteropPart", lwCjsInteropPart],
    ["lwProgramPart", lwProgramPart],
    ["lwLowerProgramPart", lwLowerProgramPart],
    ["lwDiagnosticsPart", lwDiagnosticsPart],
    ["lwTypeQueriesPart", lwTypeQueriesPart],
    ["lwPresencePart", lwPresencePart],
    ["lwBoundaryPart", lwBoundaryPart],
    ["lwCoercePart", lwCoercePart],
    ["lwWidthPart", lwWidthPart],
    ["lwWidthHelpersPart", lwWidthHelpersPart],
    ["lwFnAdaptersPart", lwFnAdaptersPart],
    ["lwUnionRetagPart", lwUnionRetagPart],
    ["lwJsvalPart", lwJsvalPart],
    ["lwExpectingPart", lwExpectingPart],
    ["lwFunctionsPart", lwFunctionsPart],
    ["lwClassesPart", lwClassesPart],
    ["lwScopingPart", lwScopingPart],
    ["lwStatementsPart", lwStatementsPart],
    ["lwExpressionsPart", lwExpressionsPart],
    ["lwMembersPart", lwMembersPart],
    ["lwBuiltinNamespacesPart", lwBuiltinNamespacesPart],
    ["lwStdlibPart", lwStdlibPart],
  ];

  test("the parts listed here are exactly the parts lowerer.ts installs", () => {
    const listed = lwParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Lowerer)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on Lowerer.prototype, as installed, not enumerable", () => {
    for (const [name, part] of lwParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Lowerer.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a Lowerer instance has no own property named like a member installPart put on its prototype", () => {
    const dir = mkdtempSync(join(tmpdir(), "lowerer-parts-"));
    const file = join(dir, "main.ts");
    writeFileSync(file, "console.log(1);\n");
    const program = ad.createProgram([file, ambientDtsPath(), fallbackDtsPath()], options7());
    try {
      const sf = program.getSourceFile(file)!;
      const lw = new Lowerer(program, sf, [sf], false);
      const names = installedPartMethods(Lowerer);
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => Object.hasOwn(lw, n))).toEqual([]);
      // Control: the instance carries the class's fields as own properties.
      expect(Object.hasOwn(lw, "checker")).toBe(true);
      expect(Object.hasOwn(lw, "runtimeFences")).toBe(true);
    } finally {
      program.dispose();
    }
  });
});
