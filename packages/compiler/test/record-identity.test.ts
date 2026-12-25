/* Which record types of two lowerings are the same type
 * (frontend/lowering/record-identity.ts): ids differ between lowerings, and
 * two types may only be called the same where they are. */
import { describe, expect, test } from "vitest";
import { recordIdentities, type ClassInstance, type LoweredTypes } from "../src/frontend/lowering/record-identity.js";
import type { IrRecordShape, IrType } from "../src/ir/nodes.js";

const F64: IrType = { kind: "f64" };
const STRING: IrType = { kind: "string" };
const obj = (className: string): IrType => ({ kind: "object", className });
const rec = (shapeId: string): IrType => ({ kind: "record", shapeId });
const union = (unionId: string): IrType => ({ kind: "union", unionId });
const shape = (id: string, fields: Record<string, IrType>): IrRecordShape => ({ id, fields: Object.entries(fields).map(([name, type]) => ({ name, type })) });
const box = (...args: IrType[]): ClassInstance => ({ declaration: "main.ts 10", args });
const types = (records: IrRecordShape[], instances: Record<string, ClassInstance | null> = {}, unions: LoweredTypes["unions"] = []): LoweredTypes =>
  ({ records, unions, instances: new Map(Object.entries(instances)) });

/** Is record `r` of the one the record `s` of the other? */
const same = (a: LoweredTypes, r: string, b: LoweredTypes, s: string): boolean => {
  const [ofA, ofB] = recordIdentities(a, b);
  const [ofB2, ofA2] = recordIdentities(b, a);
  expect(ofA2(r) === ofB2(s)).toBe(ofA(r) === ofB(s));
  return ofA(r) === ofB(s);
};

describe("record types of two lowerings", () => {
  test("an instance is known by its type arguments, not its number", () => {
    const a = types([shape("r0", { d: obj("Box%0") }), shape("r1", { d: obj("Box%1") })], { "Box%0": box(F64), "Box%1": box(STRING) });
    const b = types([shape("r0", { d: obj("Box%0") }), shape("r1", { d: obj("Box%1") })], { "Box%0": box(STRING), "Box%1": box(F64) });
    expect(same(a, "r0", b, "r1")).toBe(true);
    expect(same(a, "r1", b, "r0")).toBe(true);
    expect(same(a, "r0", b, "r0")).toBe(false);
  });

  test("a class value is not an instance, and is told apart the same way", () => {
    const value = (className: string): IrType => ({ kind: "classval", className });
    const a = types([shape("r0", { d: value("Box%0") })], { "Box%0": box(F64) });
    const b = types([shape("r0", { d: value("Box%0") }), shape("r1", { d: value("Box%1") }), shape("r2", { d: obj("Box%1") })], { "Box%0": box(STRING), "Box%1": box(F64) });
    expect([same(a, "r0", b, "r0"), same(a, "r0", b, "r1"), same(a, "r0", b, "r2")]).toEqual([false, true, false]);
  });

  test("records, unions and instances inside the arguments count", () => {
    const of = (inner: IrType): LoweredTypes => types(
      [shape("r0", { d: obj("Box%0") }), shape("r1", { e: obj("Box%1") })],
      { "Box%0": box(union("u0")), "Box%1": box(inner) },
      [{ id: "u0", arms: [rec("r1"), { kind: "undefinedT" }] }],
    );
    expect(same(of(F64), "r0", of(F64), "r0")).toBe(true);
    expect(same(of(F64), "r0", of(STRING), "r0")).toBe(false);
  });

  test("a class that refers to itself ends, and is told apart", () => {
    // class Node<T> { next: Node<T> }, and an argument that holds the record.
    const of = (inner: IrType): LoweredTypes => types([shape("r0", { d: obj("Box%0"), e: inner })], { "Box%0": box(rec("r0")) });
    expect(same(of(F64), "r0", of(F64), "r0")).toBe(true);
    expect(same(of(F64), "r0", of(STRING), "r0")).toBe(false);
  });

  test("types that refer to themselves are compared as deep as they differ", () => {
    // Rings of records that go through these field names: aab aab.., aabaa aabaa..
    const ring = (names: string): LoweredTypes => types([...names].map((n, i) => shape(`r${i}`, { [n]: rec(`r${(i + 1) % names.length}`) })));
    expect(same(ring("aab"), "r0", ring("aabaab"), "r0")).toBe(true);
    expect(same(ring("aab"), "r0", ring("aabaa"), "r0")).toBe(false);
  });

  test("two declarations of one class name are two classes", () => {
    const of = (declaration: string): LoweredTypes => types([shape("r0", { d: obj("Box%0") })], { "Box%0": { declaration, args: [F64] } });
    expect(same(of("a.ts 1"), "r0", of("a.ts 1"), "r0")).toBe(true);
    expect(same(of("a.ts 1"), "r0", of("a.ts 90"), "r0")).toBe(false);
    // A block-local class carries its block's position, another file's its file's number.
    const plain = (name: string): LoweredTypes => types([shape("r0", { d: obj(name) })]);
    expect(same(plain("N%12.Box"), "r0", plain("N%12.Box"), "r0")).toBe(true);
    expect(same(plain("N%12.Box"), "r0", plain("N%90.Box"), "r0")).toBe(false);
    expect(same(plain("%m1.Box"), "r0", plain("%m2.Box"), "r0")).toBe(false);
  });

  test("what cannot be known is the same as nothing", () => {
    const unknown = types([shape("r0", { d: obj("Box%0") })]);
    expect(same(unknown, "r0", unknown, "r0")).toBe(false);
    const several = types([shape("r0", { d: obj("Box") })], { Box: null });
    expect(same(several, "r0", several, "r0")).toBe(false);
    const noShape = types([shape("r0", { d: rec("r7") })]);
    expect(same(noShape, "r0", noShape, "r0")).toBe(false);
    expect(same(noShape, "r7", noShape, "r7")).toBe(false);
  });
});
