/* Accessors a width copy carries (GH #1366).
 *
 * A record whose member `v` is a get/set accessor has only the closure slots
 * `%get:v` and `%set:v`. Copied to a type with a data field `v` that may be
 * undefined, the copy would hold undefined where Node's shared object still
 * runs the getter. So the target shape gets the two slots too, hidden
 * (`internal`: no key surface lists or numbers them), and the copy takes the
 * source's closures: moved, never called.
 *
 * This module plans which members which copies carry, gives the shapes and
 * their record literals the slots, and rewrites the copies' bodies;
 * carried-uses.ts then dispatches the reads, writes and prints.
 *
 * A copy that carries an accessor stores its own-key order (record-order/),
 * where its type keeps one: every key surface then finds the key there
 * without asking the field, in Node's order.
 *
 * Runs after S125 judged the copies (what it refuses stays refused) and
 * before resolvePresenceTests. A member is left as it was where the slot
 * could not answer as Node does: a getter whose result would itself be
 * copied into the target's type at every read, or a setter the target's
 * type could hand a value its own type does not take.
 *
 * All or nothing: where one copy of the program would still lose an
 * accessor, a carrying record can become a dynamic value (carried-reach.ts)
 * or a literal merges two spreads of one (carried-reads.ts), no copy
 * carries any. Two copies that both lost a member agree about it; were only
 * one mended, a program comparing them would change its answer to a new
 * wrong one. */
import {
  UNDEFINED_T, VOID, accessorSlotProp, isArrayIndexKey, isReservedField, typeEquals, typeKey,
  type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import { accessorMemberOrder } from "./accessor-members.js";
import { mayTurnDynamic } from "./carried-reach.js";
import { mergesSpreads } from "./carried-reads.js";
import { rewriteCarriedUses } from "./carried-uses.js";
import { lift } from "./dual-pass.js";
import type { Lowerer } from "./lowerer.js";
import { NUMS, decl, emptyOrder, ifThen, isUndef, num, push, ref, ret, setAt, setOrd } from "./record-order/ir.js";
import { fastPresent, orderFields, orderedShape } from "./record-order/shape.js";

type FuncT = IrType & { kind: "func" };
/** Carried members by shape id. */
export type Carried = ReadonlyMap<string, ReadonlySet<string>>;

export const getSlot = (m: string): string => `%get:${m}`;
export const setSlot = (m: string): string => `%set:${m}`;
const getterT = (t: IrType): FuncT => ({ kind: "func", params: [], ret: t });
const setterT = (t: IrType): FuncT => ({ kind: "func", params: [t], ret: VOID });

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? L.unions.get(t.unionId)?.arms ?? [] : [t]);
const isPlainScalar = (t: IrType): boolean => t.kind === "f64" || t.kind === "string" || t.kind === "bool";

/** May a getter answering `from` stand in a slot answering `to`: the same
 * value, at most wrapped? */
function getterFits(L: Lowerer, from: IrType, to: IrType): boolean {
  if (to.kind === "dyn") return armsOf(L, from).every(isPlainScalar);
  return armsOf(L, from).every((a) => armsOf(L, to).some((b) => typeEquals(a, b)));
}

/** May a setter taking `to` be handed any value of `from` (undefined
 * crosses in the parameter's own slot)? */
function setterFits(L: Lowerer, from: IrType, to: IrType): boolean {
  const takes = armsOf(L, to);
  return armsOf(L, from).every((a) => takes.some((b) => typeEquals(a, b)) || (a.kind === "undefinedT" && ["f64", "string", "bool", "record", "array"].includes(to.kind)));
}

/** `%dual.<n>(g) -> slot closure`: `g` itself where the types agree, else a
 * closure that converts around the call. */
function adaptSlot(L: Lowerer, g: IrExpr, to: FuncT, loc: SrcLoc): IrExpr {
  const from = g.type as FuncT;
  if (typeEquals(from, to)) return g;
  const key = `carried.fn:${typeKey(from)}:${typeKey(to)}`;
  const maker = lift(L, key, [{ id: "g.0", type: from }], to, loc, () => {
    const inner = `${L.retagHelpers.get(key)!}.call`;
    const held = ref("g.0", from, loc);
    const value = to.params[0];
    const v = value === undefined ? null : ref("v.0", value, loc);
    const call: IrExpr = { kind: "callValue", callee: held, args: v === null ? [] : [settable(L, v, from.params[0]!, loc)], type: from.ret, loc };
    L.liftedFns.push({
      name: inner,
      params: value === undefined ? [] : [{ localId: "v.0", name: "v", type: value }],
      returnType: to.ret,
      captures: [{ localId: "g.0", name: "g", type: from }],
      locals: [
        { id: "g.0", name: "g", type: from, mutable: false, boxed: true },
        ...(value === undefined ? [] : [{ id: "v.0", name: "v", type: value, mutable: true }]),
      ],
      body: v === null ? [ret(widened(L, call, to.ret, loc), loc)] : [{ kind: "exprStmt", expr: call, loc }, ret(null, loc)],
      loc,
    });
    return [ret({ kind: "closure", fnName: inner, captures: ["g.0"], type: to, loc }, loc)];
  });
  const locals = L.liftedFns.find((f) => f.name === maker)!.locals;
  for (const l of locals) l.boxed = true;
  return { kind: "call", callee: maker, args: [g], type: to, loc };
}

/** `value` lifted into `to` (getterFits holds). */
export function widened(L: Lowerer, value: IrExpr, to: IrType, loc: SrcLoc): IrExpr {
  if (to.kind === "union" && (value.type.kind === "undefinedT" || value.type.kind === "nullT")) {
    const unit: IrExpr = { kind: "unitLit", unit: value.type.kind === "undefinedT" ? "undefined" : "null", type: value.type, loc };
    const wrapped: IrExpr = { kind: "unionWrap", unionId: to.unionId, tag: L.armTag(to.unionId, value.type), value: unit, type: to, loc };
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: value, loc }], result: wrapped, type: to, loc };
  }
  const plan = L.widthLiftPlan(value.type, to);
  if (plan === null) throw new Error("lowerer bug: a carried getter's value stopped lifting");
  return L.applyWidthLift(plan, value, to, loc);
}

/** `v` as the setter's parameter takes it (setterFits holds). */
function settable(L: Lowerer, v: IrExpr, to: IrType, loc: SrcLoc): IrExpr {
  if (typeEquals(v.type, to)) return v;
  if (v.type.kind !== "union" || to.kind === "union") return widened(L, v, to, loc);
  const unionId = v.type.unionId;
  const narrowed: IrExpr = { kind: "unionNarrow", unionId, tag: L.armTag(unionId, to), value: v, type: to, loc };
  const undef = L.armTag(unionId, UNDEFINED_T);
  if (undef < 0) return narrowed;
  const missing: IrExpr = { kind: "unionIsTag", unionId, tag: undef, negated: false, value: v, type: { kind: "bool" }, loc };
  return { kind: "ternary", cond: missing, then: { kind: "slotUndef", type: to, loc }, else_: narrowed, type: to, loc };
}

interface Copy { fn: IrFunction; from: IrRecordShape; to: IrRecordShape }

/** The compiler's copies of a record into another type. `%rec.capture` makes
 * one of an index signature's type, where an entry holds no accessor. */
function widthCopies(L: Lowerer, functions: readonly IrFunction[]): Copy[] {
  const out: Copy[] = [];
  for (const fn of functions) {
    const p = fn.params[0]?.type;
    if (!/^%rec\.(width|capture)\./.test(fn.name) || p?.kind !== "record" || fn.returnType.kind !== "record") continue;
    const from = L.shapes.get(p.shapeId);
    const to = L.shapes.get(fn.returnType.shapeId);
    if (from !== undefined && to !== undefined && to.tuple !== true) out.push({ fn, from, to });
  }
  return out;
}

const fieldOf = (shape: IrRecordShape, name: string): IrRecordShape["fields"][number] | undefined => shape.fields.find((f) => f.name === name);

/** The accessor `from` offers for its member `m`, by slot type: its own
 * (no data field of the name), or one it carries itself. */
function offered(from: IrRecordShape, m: string, carried: Map<string, Set<string>>): { get?: FuncT; set?: FuncT } | null {
  const data = fieldOf(from, m);
  if (data !== undefined) return carried.get(from.id)?.has(m) === true ? { get: getterT(data.type), set: setterT(data.type) } : null;
  const get = fieldOf(from, getSlot(m))?.type;
  const set = fieldOf(from, setSlot(m))?.type;
  if (get?.kind !== "func" && set?.kind !== "func") return null;
  return { ...(get?.kind === "func" ? { get } : {}), ...(set?.kind === "func" ? { set } : {}) };
}

/** Does the copy `c` carry its source's accessor `m`? */
function carries(L: Lowerer, c: Copy, m: string, carried: Map<string, Set<string>>): boolean {
  const field = fieldOf(c.to, m);
  if (field === undefined || field.internal === true || field.added === true || isReservedField(c.to, m)) return false;
  if (c.to.indexValue !== undefined || (fieldOf(c.to, getSlot(m)) !== undefined && carried.get(c.to.id)?.has(m) !== true)) return false;
  const acc = offered(c.from, m, carried);
  if (acc === null) return false;
  if (acc.get !== undefined && !getterFits(L, acc.get.ret, field.type)) return false;
  return acc.set === undefined || setterFits(L, field.type, acc.set.params[0]!);
}

/** Does the copy `c` lose an accessor its source offers? */
function loses(L: Lowerer, c: Copy, carried: Map<string, Set<string>>): boolean {
  const own = c.from.fields.map((f) => accessorSlotProp(f.name)?.prop).filter((m) => m !== undefined);
  return [...own, ...(carried.get(c.from.id) ?? [])].some((m) => {
    if (offered(c.from, m, carried) === null) return false;
    // (A type without the member: the copy's list of keys lacks it.)
    if (fieldOf(c.to, m) === undefined) return fieldOf(c.to, getSlot(m)) === undefined && fieldOf(c.to, setSlot(m)) === undefined;
    const dual = carried.get(c.to.id)?.has(m) !== true && (fieldOf(c.to, getSlot(m)) ?? fieldOf(c.to, setSlot(m))) !== undefined;
    return !dual && !carries(L, c, m, carried);
  });
}

function plan(L: Lowerer, copies: readonly Copy[]): Map<string, Set<string>> {
  const carried = new Map<string, Set<string>>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of copies) {
      for (const f of c.to.fields) {
        if (carried.get(c.to.id)?.has(f.name) === true || !carries(L, c, f.name, carried)) continue;
        carried.set(c.to.id, (carried.get(c.to.id) ?? new Set()).add(f.name));
        grew = true;
      }
    }
  }
  return carried;
}

/** Every record literal of a carrying shape holds both slots. */
function completeLiterals(L: Lowerer, functions: readonly IrFunction[], carried: Carried): void {
  const seen = new Set<object>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    const e = n as IrExpr;
    const members = e.kind === "recordLit" && e.type.kind === "record" ? carried.get(e.type.shapeId) : undefined;
    if (members !== undefined && e.kind === "recordLit") {
      const shape = L.shapes.get((e.type as IrType & { kind: "record" }).shapeId)!;
      for (const m of members) for (const slot of [getSlot(m), setSlot(m)]) {
        if (!e.fields.some((f) => f.name === slot)) e.fields.push({ name: slot, value: { kind: "slotUndef", type: fieldOf(shape, slot)!.type, loc: e.loc } });
      }
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") visit(v);
  };
  for (const f of functions) visit(f.body);
}

/** The order vector of a copy whose source has accessors: the source's own
 * keys the target knows, as Node lists them. */
function sourceOrder(L: Lowerer, c: Copy, src: IrExpr, loc: SrcLoc): IrStmt[] {
  const fields = orderFields(c.to);
  const a = ref("k.0", NUMS, loc);
  const names = accessorMemberOrder(c.from);
  const ints = names.filter(isArrayIndexKey).sort((x, y) => Number(x) - Number(y));
  const out: IrStmt[] = [decl("k.0", emptyOrder(fields.length, loc), loc)];
  for (const name of [...ints, ...names.filter((n) => !isArrayIndexKey(n))]) {
    const i = fields.findIndex((f) => f.name === name);
    if (i < 0) continue;
    const put = [setAt(a, num(i, loc), num(1, loc), loc), push(a, num(i, loc), loc)];
    const data = fieldOf(c.from, name);
    const has = data === undefined ? null : fastPresent(data, src, c.from.id, loc);
    out.push(...(has === null ? put : [ifThen(has, put, loc)]));
  }
  return out;
}

/** The copy takes the source's closures, and its keys in their order. */
function carryInto(L: Lowerer, c: Copy, carried: Map<string, Set<string>>): void {
  const loc = c.fn.loc;
  const members = [...(carried.get(c.to.id) ?? [])].filter((m) => carries(L, c, m, carried));
  if (members.length === 0) return;
  const src = ref(c.fn.params[0]!.localId, c.fn.params[0]!.type, loc);
  const last = c.fn.body[c.fn.body.length - 1]!;
  if (last.kind !== "return" || last.value === null) throw new Error("lowerer bug: a width copy without its return");
  const seen = new Set<object>();
  const fill = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    const e = n as IrExpr;
    if (e.kind === "recordLit" && e.type.kind === "record" && e.type.shapeId === c.to.id) {
      for (const m of members) for (const slot of [getSlot(m), setSlot(m)]) {
        const held = fieldOf(c.from, slot);
        if (held === undefined) continue;
        const value = adaptHeld(L, { kind: "recordGet", obj: src, shapeId: c.from.id, field: slot, type: held.type, loc }, fieldOf(c.to, slot)!.type as FuncT, fieldOf(c.from, m) !== undefined, loc);
        const at = e.fields.find((f) => f.name === slot);
        if (at !== undefined) at.value = value;
        else e.fields.push({ name: slot, value });
      }
      return;
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") fill(v);
  };
  fill(last);
  const pure = members.some((m) => fieldOf(c.from, m) === undefined);
  if (!pure || orderedShape(L, c.to.id) === null) return;
  c.fn.locals.push({ id: "c.0", name: "c", type: c.fn.returnType, mutable: true }, { id: "k.0", name: "k", type: NUMS, mutable: true });
  const copy = ref("c.0", c.fn.returnType, loc);
  c.fn.body.splice(-1, 1, decl("c.0", last.value, loc), ...sourceOrder(L, c, src, loc), setOrd(copy, c.to.id, ref("k.0", NUMS, loc), loc), ret(copy, loc));
}

/** A held slot in the target's slot type; one the source carries itself may
 * be empty, and stays so. */
function adaptHeld(L: Lowerer, held: IrExpr, to: FuncT, maybeEmpty: boolean, loc: SrcLoc): IrExpr {
  const adapted = adaptSlot(L, held, to, loc);
  if (adapted === held || !maybeEmpty) return adapted;
  return { kind: "ternary", cond: isUndef(held, loc), then: { kind: "slotUndef", type: to, loc }, else_: adapted, type: to, loc };
}

/** Applies the pass to `functions`; the helpers it lifts land in
 * `L.liftedFns` (the caller appends them). */
export function carryAccessors(L: Lowerer, functions: IrFunction[]): void {
  // --dynamic: the engine's code may be handed any value.
  if (L.engine) return;
  const copies = widthCopies(L, functions);
  if (copies.length === 0) return;
  const carried = plan(L, copies);
  if (carried.size === 0 || copies.some((c) => loses(L, c, carried)) || mayTurnDynamic(L, functions, carried) || functions.some((f) => mergesSpreads(f, carried))) return;
  for (const [id, members] of carried) {
    const shape = L.shapes.get(id)!;
    for (const m of members) {
      const t = fieldOf(shape, m)!.type;
      shape.fields.push({ name: getSlot(m), type: getterT(t), internal: true }, { name: setSlot(m), type: setterT(t), internal: true });
    }
    shape.fields.sort((x, y) => (x.name < y.name ? -1 : 1));
  }
  for (const c of copies) carryInto(L, c, carried);
  completeLiterals(L, functions, carried);
  rewriteCarriedUses(L, functions, carried);
}
