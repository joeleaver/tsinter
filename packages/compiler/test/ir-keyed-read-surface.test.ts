/* The keyed-read surfacing rule (src/ir/keyed-read-surface.ts, GH #773):
 * how a value a `recordKeyGet` reaches surfaces as the read's result type.
 * The frontend's recordKeyResultOk, the validator and the WasmGC emitter
 * all ask this one predicate; one case per kind, then the rejections. */
import { describe, expect, test } from "vitest";
import { keyedReadSurface } from "../src/ir/keyed-read-surface.js";
import { BOOL, DYN, F64, STRING, UNDEFINED_T, type IrType } from "../src/ir/nodes.js";

const union = (unionId: string): IrType => ({ kind: "union", unionId });
// Arm lists as the registry interns them (flattened: no arm is a union).
const UNIONS: Record<string, readonly IrType[]> = {
  numStr: [F64, STRING], // number | string
  numStrUndef: [F64, STRING, UNDEFINED_T], // number | string | undefined
  numBool: [F64, BOOL], // number | boolean
  strUndef: [STRING, UNDEFINED_T], // string | undefined
};
const armsOf = (id: string): readonly IrType[] | undefined => UNIONS[id];
const surface = (vt: IrType, t: IrType) => keyedReadSurface(vt, t, armsOf);

describe("keyedReadSurface", () => {
  test("same: the value already has the result type", () => {
    expect(surface(F64, F64)).toEqual({ kind: "same" });
    expect(surface(union("numStr"), union("numStr"))).toEqual({ kind: "same" });
    expect(surface(DYN, DYN)).toEqual({ kind: "same" });
  });

  test("dyn: any value at a dyn result (convertibility is the caller's question)", () => {
    expect(surface(F64, DYN)).toEqual({ kind: "dyn" });
    expect(surface(union("numStr"), DYN)).toEqual({ kind: "dyn" });
  });

  test("arm: a member of the result union, with its tag", () => {
    expect(surface(STRING, union("numStr"))).toEqual({ kind: "arm", tag: 1 });
    expect(surface(UNDEFINED_T, union("numStrUndef"))).toEqual({ kind: "arm", tag: 2 });
  });

  test("retag: a union each arm of which is one of the result's (GH #773)", () => {
    expect(surface(union("numStr"), union("numStrUndef"))).toEqual({ kind: "retag", tags: [0, 1] });
    // Tags are the result's, not the value's arm positions.
    expect(surface(union("strUndef"), union("numStrUndef"))).toEqual({ kind: "retag", tags: [1, 2] });
  });

  test("rejections", () => {
    // A different scalar.
    expect(surface(F64, STRING)).toBeNull();
    // Not a member of the result union.
    expect(surface(BOOL, union("numStr"))).toBeNull();
    // A union with an arm the result lacks (boolean).
    expect(surface(union("numBool"), union("numStrUndef"))).toBeNull();
    // A superset never narrows into a subset.
    expect(surface(union("numStrUndef"), union("numStr"))).toBeNull();
    // A union never surfaces as a non-union, non-dyn type.
    expect(surface(union("numStr"), F64)).toBeNull();
    // Unknown union ids surface nothing through them.
    expect(surface(F64, union("missing"))).toBeNull();
    expect(surface(union("missing"), union("numStrUndef"))).toBeNull();
  });
});
