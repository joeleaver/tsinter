/* The attribute table of an index-signature record, as IR (the backend's
 * assembler/extras/attr-keys.ts keeps it in the record's extras slot and
 * leaves its non-enumerable keys out of every key walk).
 *
 * Object.defineProperty onto a record typed with a string index signature
 * (define.ts) gives the record's keys attributes: Node's defaults for a
 * define are read-only, non-enumerable and non-configurable unless the
 * descriptor says otherwise. The values stay where every other key's
 * value is, in the record's overflow map; the ATTRIBUTES live in a
 * dynamic object, the table, made on the first define: its own property
 * `k` carries `k`'s writable, enumerable and configurable bits (its value
 * means nothing), so the object model's own define (om/define.ts) checks
 * a redefine and throws Node's TypeErrors. A key the table does not hold
 * has the attributes an assignment gives (all three true), lowered by
 * the record's integrity level (S156: sealed is non-configurable, frozen
 * non-writable too); the define brings a key's entry up to date with the
 * level before it asks the table (define.ts prepHelper).
 *
 * The table is live only on record types some define reaches
 * (LowererMode.extrasLive, the array-extras machinery's set): a program
 * with no such define has no table, and its records are what they were. */
import { BOOL, F64, JSVAL, typeKey, type IrExpr, type IrRecordShape, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isPropField } from "../integrity-helpers.js";
import { str } from "../integrity-messages.js";

export const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
export const js = (op: string, args: IrExpr[], loc: SrcLoc, extra: Record<string, unknown> = {}, type: IrType = JSVAL): IrExpr =>
  ({ kind: "jsOp", op, args, ...extra, type, loc }) as IrExpr;
export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
export const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
export const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
export const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
export const or = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
export const cmp = (op: string, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right, type: BOOL, loc }) as IrExpr;
export const truthy = (v: IrExpr, loc: SrcLoc): IrExpr => js("truthy", [v], loc, {}, BOOL);
/** A string as a jsval (an object-model key). */
export const jsKey = (k: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsMarshal", value: k, type: JSVAL, loc }) as IrExpr;
/** A bool as a jsval (a descriptor member). */
export const jsBool = (b: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsMarshal", value: b, type: JSVAL, loc }) as IrExpr;

/** The record shape of `t` when it is an index-signature record a
 * define can give attributes (not a tuple), else null. */
export function attrShapeOf(L: Lowerer, t: IrType | null | undefined): IrRecordShape | null {
  if (t?.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  return shape !== undefined && shape.tuple !== true && shape.indexValue !== undefined ? shape : null;
}

/** Does a value of `t` carry an attribute table in this pass (some define
 * reaches its record type)? */
export function attrLive(L: Lowerer, t: IrType): boolean {
  return L.sharedDynamic && attrShapeOf(L, t) !== null && L.extrasLive.has(typeKey(t));
}

/** The names of `shape`'s declared members (its struct slots that are
 * properties). */
export function declaredKeys(shape: IrRecordShape): string[] {
  return shape.fields.filter((f) => isPropField(f.name, f.internal)).map((f) => f.name);
}

/** `om.getOwnPropertyDescriptor(tbl, k)[flag]` as a bool, over a table
 * that holds `k`. */
export function entryFlag(tbl: IrExpr, k: IrExpr, flag: "writable" | "configurable" | "enumerable", loc: SrcLoc): IrExpr {
  const desc: IrExpr = { kind: "libCall", fn: "om.getOwnPropertyDescriptor", args: [tbl, jsKey(k, loc)], type: JSVAL, loc } as IrExpr;
  return truthy(js("getProp", [desc], loc, { name: flag }), loc);
}

/** `k` is one of `names` (a run-time string test). */
export function namesOneOf(k: IrExpr, names: readonly string[], loc: SrcLoc): IrExpr {
  return names
    .map((n): IrExpr => ({ kind: "strEq", negated: false, left: k, right: str(n, loc), type: BOOL, loc }) as IrExpr)
    .reduce((a, b) => or(a, b, loc));
}
