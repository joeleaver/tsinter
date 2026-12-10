/* The inspect form of a record carrying get/set accessors
 * (accessorSlotProp), dual members (types/dual-members.ts) included.
 *
 * Node prints an accessor property by what it holds, never by calling it:
 * `x: [Getter]`, `x: [Setter]`, `x: [Getter/Setter]`. A pure accessor
 * member's label is static. A dual member's slots hold their slot's
 * undefined where the value has no such accessor, so its label is chosen
 * at run time, and with neither accessor it prints its data field. Entries follow memberOrder, the
 * type's member order (SEMANTICS.md S041's declared-order stance). */
import { BOOL, type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc, accessorSlotProp } from "../../../ir/nodes.js";
import { accessorEnumBlocker, accessorMemberOrder } from "../accessor-members.js";
import { str, boolLit, concatAll, inspectKey } from "./shared.js";

/** The pieces of the interned helper (helper.ts) this form drives. */
export interface AccessorInspectCx {
  /** `v.<field>` of the helper's value, read raw (the helper is skipped
   * by the dual-member pass). */
  get(field: string, type: IrType): IrExpr;
  /** One frame-engine entry (insp.entry). */
  entry(s: IrExpr, isNum: IrExpr): IrStmt;
  /** A member value rendered one level down. */
  child(type: IrType, value: IrExpr): IrExpr;
  loc: SrcLoc;
}

/** Why `shape` has no accessor inspect form, or null. Called only for
 * shapes that carry accessor slots. */
export function accessorInspectBlocker(shape: IrRecordShape): string | null {
  const why = accessorEnumBlocker(shape);
  return why === null ? null : `${why} have no inspect lowering yet`;
}

/** The fields whose rendering the accessor form needs (the data fields;
 * the accessor slots render as labels). */
export function accessorInspectedFields(shape: IrRecordShape): IrRecordShape["fields"] {
  return shape.fields.filter((f) => accessorSlotProp(f.name) === null);
}

/** The entry statements, one per member in member order. */
export function accessorInspectEntries(shape: IrRecordShape, cx: AccessorInspectCx): IrStmt[] {
  const { loc } = cx;
  const byName = new Map(shape.fields.map((f) => [f.name, f.type] as const));
  const order = accessorMemberOrder(shape);
  const no = boolLit(false, loc);
  const present = (slot: string): IrExpr | null => {
    const st = byName.get(slot);
    if (st === undefined) return null;
    return { kind: "unary", op: "!", operand: { kind: "isUndef", operand: cx.get(slot, st), type: BOOL, loc }, type: BOOL, loc };
  };
  const and = (a: IrExpr, b: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left: a, right: b, type: BOOL, loc });
  const put = (name: string, rendered: IrExpr): IrStmt => cx.entry(concatAll([str(`${inspectKey(name)}: `, loc), rendered], loc), no);
  const out: IrStmt[] = [];
  for (const name of order) {
    const g = present(`%get:${name}`);
    const s = present(`%set:${name}`);
    const dataT = byName.get(name);
    if (g === null && s === null) {
      if (dataT !== undefined) out.push(put(name, cx.child(dataT, cx.get(name, dataT))));
      continue;
    }
    const label = (lbl: string): IrStmt => put(name, str(lbl, loc));
    if (dataT === undefined) {
      // A pure accessor property: its slots are always filled.
      out.push(label(g !== null && s !== null ? "[Getter/Setter]" : g !== null ? "[Getter]" : "[Setter]"));
      continue;
    }
    // A dual member: the label by which accessors the value holds, else
    // its data field.
    let chain: IrStmt = put(name, cx.child(dataT, cx.get(name, dataT)));
    if (s !== null) chain = { kind: "if", cond: s, then: [label("[Setter]")], else_: [chain], loc };
    if (g !== null) chain = { kind: "if", cond: g, then: [label("[Getter]")], else_: [chain], loc };
    if (g !== null && s !== null) chain = { kind: "if", cond: and(g, s), then: [label("[Getter/Setter]")], else_: [chain], loc };
    out.push(chain);
  }
  return out;
}
