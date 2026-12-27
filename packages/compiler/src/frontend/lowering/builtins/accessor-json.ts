/* JSON.stringify of a record carrying get/set accessors (accessorSlotProp),
 * dual members (types/dual-members.ts) included.
 *
 * Node's SerializeJSONObject reads each own enumerable key in order, so a
 * getter runs (and a throw propagates) and a function value or an
 * undefined result drops its key. The lowering reads the value into a
 * plain data record first, one interned `%accjson.<n>` helper per shape:
 * each member in member order, a getter called, a dual member read
 * through its dispatch (the dual-member pass rewrites the helper's reads),
 * a setter-only accessor (undefined) and a function-valued member left
 * out, a nested accessor-carrying record read the same way. The type-
 * directed serializer then writes the plain record. Serializing has no
 * effects of its own, so reading first runs the getters in Node's order:
 * depth first, key order. */
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, accessorSlotProp, shapeHasAccessorSlots } from "../../../ir/nodes.js";
import { accessorEnumBlocker, accessorMemberOrder } from "../accessor-members.js";
import type { Lowerer } from "../lowerer.js";

/** How one member of the plain record is read off the source value. */
type MemberRead =
  | { name: string; from: "getter"; slotT: IrType & { kind: "func" }; plain: IrType; inner: IrType }
  | { name: string; from: "field"; plain: IrType; inner: IrType };

/** Whether `t` reaches an accessor-carrying record through record fields. */
function reachesAccessors(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  if (t.kind !== "record" || seen.has(t.shapeId)) return false;
  seen.add(t.shapeId);
  const shape = L.shapes.get(t.shapeId);
  if (shape === undefined || shape.tuple === true) return false;
  return shapeHasAccessorSlots(shape) || shape.fields.some((f) => reachesAccessors(L, f.type, seen));
}

/** The plain type `t`'s value serializes as, or null when the accessor
 * form has no lowering for it (`t` is returned unchanged when it reaches
 * no accessor). `active` holds the shapes being converted (a cycle). */
function plainOf(L: Lowerer, t: IrType, active: Set<string>): IrType | null {
  if (!reachesAccessors(L, t, new Set())) return t;
  if (t.kind !== "record" || active.has(t.shapeId)) return null;
  const shape = L.shapes.get(t.shapeId)!;
  if (shapeHasAccessorSlots(shape) ? accessorEnumBlocker(shape) !== null : shape.indexValue !== undefined || shape.fields.some((f) => f.optional === true)) return null;
  const reads = memberReads(L, t, active);
  if (reads === null) return null;
  const fields = reads.map((r) => ({ name: r.name, type: r.plain }));
  const order = fields.map((f) => f.name);
  fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { kind: "record", shapeId: L.shapes.intern(fields, false, undefined, order) };
}

/** The members of record `t` the plain record keeps, in key order. */
function memberReads(L: Lowerer, t: IrType & { kind: "record" }, active: Set<string>): MemberRead[] | null {
  const shape = L.shapes.get(t.shapeId)!;
  const typeOf = new Map(shape.fields.map((f) => [f.name, f.type] as const));
  const order = shapeHasAccessorSlots(shape) ? accessorMemberOrder(shape) : shape.declaredOrder ?? shape.fields.map((f) => f.name);
  active.add(t.shapeId);
  const out: MemberRead[] = [];
  try {
    for (const name of order) {
      if (accessorSlotProp(name) !== null || shape.fields.some((f) => f.name === name && f.internal === true)) continue;
      const getT = typeOf.get(`%get:${name}`);
      const dataT = typeOf.get(name);
      let read: MemberRead;
      if (dataT !== undefined) {
        // A data field, a dual member's read included (the dispatch).
        // A method's getter (types/dual-members.ts) runs, and one named toJSON
        // is asked: refused by name.
        if (dataT.kind === "func" && L.refusalLifts.lifted("getter for a method") && getT !== undefined) return null;
        if (dataT.kind === "func") continue; // Node drops a function value
        const plain = plainOf(L, dataT, active);
        if (plain === null) return null;
        read = { name, from: "field", plain, inner: dataT };
      } else if (getT !== undefined && getT.kind === "func") {
        const inner = getT.ret;
        if (inner.kind === "func") continue;
        const plain = plainOf(L, inner, active);
        if (plain === null) return null;
        read = { name, from: "getter", slotT: getT, plain, inner };
      } else {
        continue; // a setter-only accessor reads undefined: dropped
      }
      out.push(read);
    }
  } finally {
    active.delete(t.shapeId);
  }
  return out;
}

/** The interned helper reading record `t` into `plain`. */
function snapshotHelper(L: Lowerer, t: IrType & { kind: "record" }, plain: IrType & { kind: "record" }, loc: SrcLoc): string {
  const key = `accjson:${t.shapeId}`;
  const hit = L.retagHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%accjson.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const reads = memberReads(L, t, new Set())!;
  const o: IrExpr = { kind: "varRef", localId: "o.0", type: t, loc };
  const locals: { id: string; name: string; type: IrType; mutable: boolean }[] = [{ id: "o.0", name: "o", type: t, mutable: true }];
  const body: IrStmt[] = [];
  const values: { name: string; value: IrExpr }[] = [];
  reads.forEach((r, i) => {
    const raw: IrExpr =
      r.from === "getter"
        ? { kind: "callValue", callee: { kind: "recordGet", obj: o, shapeId: t.shapeId, field: `%get:${r.name}`, type: r.slotT, loc }, args: [], type: r.inner, loc }
        : { kind: "recordGet", obj: o, shapeId: t.shapeId, field: r.name, type: r.inner, loc };
    const id = `m${i}.0`;
    locals.push({ id, name: `m${i}`, type: r.plain, mutable: false });
    body.push({ kind: "varDecl", localId: id, init: convert(L, raw, r.plain, loc), loc });
    values.push({ name: r.name, value: { kind: "varRef", localId: id, type: r.plain, loc } });
  });
  body.push({ kind: "return", value: { kind: "recordLit", fields: values, type: plain, loc }, loc });
  L.liftedFns.push({ name, params: [{ localId: "o.0", name: "o", type: t }], returnType: plain, locals, body, loc });
  return name;
}

/** `value` read into `plain` (itself when the types agree). */
function convert(L: Lowerer, value: IrExpr, plain: IrType, loc: SrcLoc): IrExpr {
  if (value.type === plain || value.type.kind !== "record" || plain.kind !== "record" || value.type.shapeId === plain.shapeId) return value;
  return { kind: "call", callee: snapshotHelper(L, value.type, plain, loc), args: [value], type: plain, loc };
}

/** The value JSON.stringify serializes for `value`: read into a plain
 * record when its type reaches an accessor-carrying record, else
 * `value` itself (the serializer's own fence then answers). */
export function accessorJsonValue(L: Lowerer, value: IrExpr, loc: SrcLoc): IrExpr {
  if (value.type.kind !== "record" || !reachesAccessors(L, value.type, new Set())) return value;
  const plain = plainOf(L, value.type, new Set());
  if (plain === null || plain.kind !== "record" || !L.jsonSafe(plain)) return value;
  return convert(L, value, plain, loc);
}
