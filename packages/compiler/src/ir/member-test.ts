/* Which member of a union a value is, beyond its tag.
 *
 * A union's tag records the layout of the static type the value had when it
 * was stored, not the member TypeScript would say it is. Members that share
 * a layout share a tag, and a value whose type fits a member with fields to
 * spare, or without its optional ones, or that came from a checked dynamic
 * value, carries the tag of whatever arm its layout matched. So a tag alone
 * says how to read the value, and not which member it is.
 *
 * A `MemberTest` is what has to hold besides the tag. The lowering decides
 * it from the types (frontend/lowering/member-test.ts) and the WasmGC
 * emitter tests it (backend/wasm/assembler/member-test.ts). */
import { accessorSlotProp, type IrRecordShape } from "./nodes.js";

export type LiteralValue = string | number | boolean;

/** Every field named holds one of its values. No field: the tag decides.
 * A field is a plain data slot of the arm's record shape, of the values'
 * own primitive type, so reading it runs no code of the program. */
export interface MemberTest {
  fields: { name: string; values: LiteralValue[] }[];
}

/** The IR type kind of a slot that holds values such as `v`. */
export function literalKind(v: LiteralValue): "string" | "f64" | "bool" {
  return typeof v === "string" ? "string" : typeof v === "number" ? "f64" : "bool";
}

/** The kind of the plain slot `name` of `shape`, when a test can read it. */
export function testableSlot(shape: IrRecordShape, name: string): "string" | "f64" | "bool" | null {
  const f = shape.fields.find((x) => x.name === name);
  if (f === undefined || f.internal === true || accessorSlotProp(name) !== null) return null;
  return f.type.kind === "string" || f.type.kind === "f64" || f.type.kind === "bool" ? f.type.kind : null;
}

/** What is wrong with `test` against an arm of shape `shape` (undefined for
 * an arm that is no record), or null. */
export function memberTestError(test: MemberTest, shape: IrRecordShape | undefined): string | null {
  for (const { name, values } of test.fields) {
    const slot = shape === undefined ? null : testableSlot(shape, name);
    if (slot === null) return `member test of "${name}", which is no plain primitive field of the arm`;
    if (values.length === 0) return `member test of "${name}" without values`;
    if (values.some((v) => literalKind(v) !== slot)) return `member test of the ${slot} field "${name}" against another type`;
  }
  return null;
}
