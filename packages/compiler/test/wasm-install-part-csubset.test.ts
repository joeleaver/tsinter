/* The parts of the split C-subset function compiler, as its file installs
 * them, and a real instance, whose fields must not hide them: FnGen
 * (csubset.ts, parts under csubsetb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { CCompiler, FnGen } from "../src/backend/wasm/csubset.js";
import { fnGenScopePart } from "../src/backend/wasm/csubsetb/scope.js";
import { fnGenStmtsPart } from "../src/backend/wasm/csubsetb/stmts.js";
import { fnGenTypingPart } from "../src/backend/wasm/csubsetb/typing.js";
import { fnGenExprsPart } from "../src/backend/wasm/csubsetb/exprs.js";
import { fnGenOpsPart } from "../src/backend/wasm/csubsetb/ops.js";
import { fnGenCallPart } from "../src/backend/wasm/csubsetb/call.js";

describe("the FnGen's parts", () => {
  const fnGenParts: [string, object][] = [
    ["fnGenScopePart", fnGenScopePart],
    ["fnGenStmtsPart", fnGenStmtsPart],
    ["fnGenTypingPart", fnGenTypingPart],
    ["fnGenExprsPart", fnGenExprsPart],
    ["fnGenOpsPart", fnGenOpsPart],
    ["fnGenCallPart", fnGenCallPart],
  ];

  test("the parts listed here are exactly the parts csubset.ts installs", () => {
    const listed = fnGenParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FnGen)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FnGen.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fnGenParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FnGen.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a FnGen instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor compiles the function's body, so it gets a real one:
    // `int f(int a) { return a; }`.
    const f: ConstructorParameters<typeof FnGen>[2] = {
      name: "f",
      ret: "int",
      params: [{ name: "a", t: "int" }],
      body: [{ k: "ret", e: { k: "id", name: "a", line: 1 }, line: 1 }],
      line: 1,
    };
    const unit: ConstructorParameters<typeof FnGen>[1] = { funcs: new Map([["f", f]]), globals: new Map() };
    const cc = new CCompiler(new ModuleBuilder(), unit, "t.");
    const g = new FnGen(cc, unit, f, () => 0);
    const names = installedPartMethods(FnGen);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(g, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(g, "code")).toBe(true);
    expect(Object.hasOwn(g, "scopes")).toBe(true);
  });
});
