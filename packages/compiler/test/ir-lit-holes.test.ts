/* GH #214 H3: the `holes` list a dynamic array literal (`dynArrLit`, `jsOp
 * arrLit`) may carry, and the validator's two checks over it
 * (src/ir/lit-holes.ts, src/ir/validate.ts). A list is legal only in an
 * undefSlots module, non-empty, and strictly ascending positions below the
 * literal's full length (elements + holes); `holes` on any other jsOp is
 * malformed. */
import { describe, expect, test } from "vitest";
import { litHolesOf, litHolesProblem } from "../src/ir/lit-holes.js";
import { validateModule } from "../src/ir/validate/module.js";
import { arrayOf, DYN, F64, JSVAL, VOID, type IrExpr, type IrModule } from "../src/ir/nodes.js";

const loc = { file: "t.ts", start: 0, end: 0 };
const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const dynNum = (value: number): IrExpr => ({ kind: "dynFrom", value: num(value), type: DYN, loc });
const jsNum = (value: number): IrExpr => ({ kind: "jsMarshal", value: num(value), type: JSVAL, loc });

/** A module whose main evaluates each expression as a statement. */
function moduleOf(exprs: IrExpr[], undefSlots: boolean): IrModule {
  return {
    irVersion: 3,
    sourceFile: "t.ts",
    entry: "__main",
    ...(undefSlots ? { undefSlots: true as const } : {}),
    functions: [
      {
        name: "__main",
        params: [],
        returnType: VOID,
        locals: [],
        body: exprs.map((expr) => ({ kind: "exprStmt" as const, expr, loc })),
        loc,
      },
    ],
  };
}

const dynLit = (n: number, holes?: number[]): IrExpr => ({
  kind: "dynArrLit",
  elems: Array.from({ length: n }, (_, i) => dynNum(i)),
  ...(holes ? { holes } : {}),
  type: DYN,
  loc,
});
const jsLit = (n: number, holes?: number[]): IrExpr => ({
  kind: "jsOp",
  op: "arrLit",
  args: Array.from({ length: n }, (_, i) => jsNum(i)),
  ...(holes ? { holes } : {}),
  type: JSVAL,
  loc,
});

const messages = (mod: IrModule): string[] => validateModule(mod).map((e) => e.message);

describe("litHolesProblem", () => {
  test("absent is well formed in any module", () => {
    expect(litHolesProblem(undefined, 3, false)).toBeNull();
    expect(litHolesProblem(undefined, 0, true)).toBeNull();
  });
  test("well-formed lists", () => {
    expect(litHolesProblem([1], 2, true)).toBeNull(); // [a, , b]
    expect(litHolesProblem([0, 1], 0, true)).toBeNull(); // [, ,]
    expect(litHolesProblem([0, 2, 4], 2, true)).toBeNull(); // [, a, , b, ,]
  });
  test("outside an undefSlots module", () => {
    expect(litHolesProblem([1], 2, false)).toBe("array literal holes outside an undefSlots module");
  });
  test("an empty list", () => {
    expect(litHolesProblem([], 2, true)).toBe("an empty array literal holes list (omit it)");
  });
  test.each([
    ["unsorted", [2, 1]],
    ["duplicate", [1, 1]],
    ["out of range (the full length)", [3]],
    ["out of range (past it)", [0, 5]],
    ["negative", [-1]],
    ["not an integer", [0.5]],
  ])("%s positions", (_, holes) => {
    expect(litHolesProblem(holes, 2, true)).toMatch(/^array literal holes must be ascending positions below \d+, got \[/);
  });
});

describe("litHolesOf", () => {
  test("the positions of the holes, or undefined for none", () => {
    expect(litHolesOf([1, 0, 1, 1, 0], (x) => x === 0)).toEqual([1, 4]);
    expect(litHolesOf([1, 1], (x) => x === 0)).toBeUndefined();
  });
});

describe("the validator's holes checks", () => {
  test("well-formed holes validate in an undefSlots module", () => {
    expect(messages(moduleOf([dynLit(2, [1]), jsLit(1, [0, 2]), dynLit(2), jsLit(0)], true))).toEqual([]);
  });
  test("holes outside an undefSlots module", () => {
    expect(messages(moduleOf([dynLit(2, [1]), jsLit(2, [1])], false))).toEqual([
      expect.stringContaining("dynArrLit: array literal holes outside an undefSlots module"),
      expect.stringContaining("jsOp arrLit: array literal holes outside an undefSlots module"),
    ]);
  });
  test("malformed lists on both literals", () => {
    expect(messages(moduleOf([dynLit(2, []), dynLit(2, [1, 0]), jsLit(2, [1, 1]), jsLit(1, [2])], true))).toEqual([
      expect.stringContaining("dynArrLit: an empty array literal holes list (omit it)"),
      expect.stringContaining("dynArrLit: array literal holes must be ascending positions below 4, got [1, 0]"),
      expect.stringContaining("jsOp arrLit: array literal holes must be ascending positions below 4, got [1, 1]"),
      expect.stringContaining("jsOp arrLit: array literal holes must be ascending positions below 2, got [2]"),
    ]);
  });
  test("the elisions' positions of a typed literal", () => {
    const typed = (holesAt: number[], holes?: true): IrExpr => ({ kind: "arrayLit", elems: [num(1), num(2)], ...(holes ? { holes } : {}), holesAt, type: arrayOf(F64), loc });
    expect(messages(moduleOf([typed([1], true), typed([0, 1], true)], true))).toEqual([]);
    expect(messages(moduleOf([typed([1]), typed([2], true)], true))).toEqual([
      expect.stringContaining("arrayLit: holesAt without holes"),
      expect.stringContaining("arrayLit: array literal holes must be ascending positions below 2, got [2]"),
    ]);
  });
  test("holes on a jsOp that is not arrLit", () => {
    const add: IrExpr = { kind: "jsOp", op: "add", args: [jsNum(1), jsNum(2)], holes: [0], type: JSVAL, loc };
    expect(messages(moduleOf([add], true))).toEqual([expect.stringContaining("jsOp add: holes outside arrLit")]);
  });
});
