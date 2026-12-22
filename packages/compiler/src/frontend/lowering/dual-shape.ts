/* Dual members on IR record shapes (types/dual-members.ts): which members
 * of a shape are dual, how an object literal completes one, and which width
 * copies between shapes keep them. */
import { type IrExpr, type IrRecordShape, type SrcLoc, accessorSlotProp } from "../../ir/nodes.js";

/** The dual members of `shape`: names with a data field AND both closure
 * slots (`%get:x`, `%set:x`). A pure accessor member has no data field; a
 * plain data member has no slots. */
export function dualMembersOf(shape: IrRecordShape): Set<string> {
  const out = new Set<string>();
  const names = new Set(shape.fields.map((f) => f.name));
  for (const f of shape.fields) {
    if (accessorSlotProp(f.name) !== null || f.internal === true) continue;
    if (names.has(`%get:${f.name}`) && names.has(`%set:${f.name}`)) out.add(f.name);
  }
  return out;
}

/** Whether `field` is a dual member of `shape`. */
export function isDualMember(shape: IrRecordShape, field: string): boolean {
  return shape.fields.some((f) => f.name === `%get:${field}`) && dualMembersOf(shape).has(field);
}

/** True when `shape` has at least one dual member. */
export function hasDualMembers(shape: IrRecordShape): boolean {
  return dualMembersOf(shape).size > 0;
}

/** The value an object literal completes the omitted field `field` of a
 * dual member with: its slot's undefined. A literal supplying a VALUE
 * leaves both closure slots undefined; one supplying an ACCESSOR leaves the
 * data field (never read while a slot is set) and the other slot
 * undefined. Null when `field` belongs to no dual member, or when the
 * literal supplies nothing for that member at all (the shape mismatch). */
export function dualLiteralAbsent(shape: IrRecordShape, provided: ReadonlySet<string>, field: string, loc: SrcLoc): IrExpr | null {
  const acc = accessorSlotProp(field);
  const member = acc?.prop ?? field;
  if (!dualMembersOf(shape).has(member)) return null;
  const supplied = provided.has(member) || provided.has(`%get:${member}`) || provided.has(`%set:${member}`);
  if (!supplied) return null;
  const f = shape.fields.find((x) => x.name === field);
  return f === undefined ? null : { kind: "slotUndef", type: f.type, loc };
}

/** How a width copy from `from` into `to` treats dual members: "refuse"
 * when a member is dual on one side and plain data on the other (a copy
 * would freeze one getter answer, or drop the accessor), else the target's
 * dual slots the source has no slot for ("fill": they hold their slot's
 * undefined — the source member is plain data). */
export function dualWidthGate(from: IrRecordShape, to: IrRecordShape): "refuse" | { fill: Set<string> } {
  const fromDual = dualMembersOf(from);
  const toDual = dualMembersOf(to);
  const fill = new Set<string>();
  for (const name of fromDual) {
    if (to.fields.some((f) => f.name === name) && !toDual.has(name)) return "refuse";
  }
  for (const name of toDual) {
    if (fromDual.has(name)) continue;
    // A source holding the member as a pure accessor has no value to
    // copy into the field; one without the member at all leaves the field
    // to the copy's other rules (an optional member completes undefined).
    if (from.fields.some((f) => f.name === `%get:${name}` || f.name === `%set:${name}`)) return "refuse";
    fill.add(`%get:${name}`);
    fill.add(`%set:${name}`);
  }
  return { fill };
}
