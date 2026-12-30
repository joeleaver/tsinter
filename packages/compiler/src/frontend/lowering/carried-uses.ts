/* The uses of a record that may carry accessors (GH #1366,
 * carried-accessors.ts): what reads, writes, deletes or prints a carried
 * member asks the hidden slots first, as Node asks the property.
 *
 *   read          the getter, each time; a setter alone reads undefined
 *   write         the setter; with a getter alone Node's TypeError
 *   delete        the member and both slots go
 *   console.log   [Getter], [Setter] or [Getter/Setter], nothing called
 *
 * A program where such a record can become a dynamic value has none
 * (carried-reach.ts).
 *
 * The integrity pass has run: a write it guards keeps its guard, and the
 * accessor is asked before it (a setter runs on a frozen value too). */
import { BOOL, STRING, VOID, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { getSlot, setSlot, widened, type Carried } from "./carried-accessors.js";
import { readOnce } from "./carried-reads.js";
import { lift, presenceHelper, presenceRead, readHelper, writeHelper, type DualCx } from "./dual-pass.js";
import { str, boolLit, inspectKey } from "./inspect/shared.js";
import { strictAt } from "./integrity-writes.js";
import type { Lowerer } from "./lowerer.js";
import { ifThen, isUndef, not, or, ref, ret } from "./record-order/ir.js";

type Node = Record<string, unknown>;
type Get = IrExpr & { kind: "recordGet" };
type RecordSet = IrStmt & { kind: "recordSet" };

/** Bodies that read the data field itself: the dispatch helpers, the copies
 * (which move the slots) and the order helpers (a carrying record stores its
 * order, so none asks the field). */
const RAW = /^%(dual|rec\.width|ord|ti)\./;
const INSPECT = /^%util\.insp\./;

interface Cx {
  L: Lowerer;
  carried: Carried;
  dual: DualCx;
  /** Nodes already right as they are. */
  raw: WeakSet<object>;
  /** Expressions that ask the data field itself. */
  fieldOnly: WeakSet<object>;
}

const isNode = (n: unknown): n is Node => n !== null && typeof n === "object" && !Array.isArray(n);
const carries = (cx: Cx, shapeId: string, field: string): boolean => cx.carried.get(shapeId)?.has(field) === true;

/** The first node under `n` that `hit` accepts. */
function find(n: unknown, hit: (r: Node) => boolean): Node | null {
  if (n === null || typeof n !== "object") return null;
  if (!Array.isArray(n) && hit(n as Node)) return n as Node;
  for (const [k, v] of Object.entries(n)) {
    if (k === "type" || k === "loc") continue;
    const at = find(v, hit);
    if (at !== null) return at;
  }
  return null;
}

/** `o` holds the slot `slot`. */
function holds(cx: Cx, o: IrExpr, shapeId: string, slot: string, loc: SrcLoc): IrExpr {
  const type = cx.L.shapes.get(shapeId)!.fields.find((f) => f.name === slot)!.type;
  return not(isUndef({ kind: "recordGet", obj: o, shapeId, field: slot, type, loc }, loc), loc);
}

const emptied = (cx: Cx, o: IrExpr, shapeId: string, m: string, loc: SrcLoc): IrStmt[] =>
  [getSlot(m), setSlot(m)].map((slot) => {
    const type = cx.L.shapes.get(shapeId)!.fields.find((f) => f.name === slot)!.type;
    return { kind: "recordSet", obj: o, shapeId, field: slot, value: { kind: "slotUndef", type, loc }, loc };
  });

const callStmt = (callee: string, args: IrExpr[], loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr: { kind: "call", callee, args, type: VOID, loc }, loc });
const read = (cx: Cx, o: IrExpr, shapeId: string, m: string, loc: SrcLoc): IrExpr => {
  const type = cx.L.shapes.get(shapeId)!.fields.find((f) => f.name === m)!.type;
  return { kind: "call", callee: readHelper(cx.dual, shapeId, m, type, loc), args: [o], type, loc };
};
const writer = (cx: Cx, s: RecordSet): string => writeHelper(cx.dual, s.shapeId, s.field, s.value.type, !strictAt(cx.L, s.loc, cx.dual.strict), s.loc);

/** `(o, v) => { o.m = v (a delete's undefined); both slots empty }`. */
function dropHelper(cx: Cx, s: RecordSet): string {
  const recT: IrType = { kind: "record", shapeId: s.shapeId };
  const { loc } = s;
  return lift(cx.L, `carried.d:${s.shapeId}:${s.field}:${s.delete === true}`, [{ id: "o.0", type: recT }, { id: "v.0", type: s.value.type }], VOID, loc, () => [
    { ...s, obj: ref("o.0", recT, loc), value: ref("v.0", s.value.type, loc) },
    ...emptied(cx, ref("o.0", recT, loc), s.shapeId, s.field, loc),
  ]);
}

/** A keyed read or write by a run-time key: the carried members first. */
function keyed(cx: Cx, node: Node & { obj: IrExpr; key: IrExpr; shapeId: string; loc: SrcLoc }): IrExpr | null {
  const members = cx.carried.get(node.shapeId);
  if (members === undefined || node["overflowOnly"] === true) return null;
  const { loc, shapeId } = node;
  const recT: IrType = { kind: "record", shapeId };
  const o = ref("o.0", recT, loc);
  const k = ref("k.0", STRING, loc);
  const is = (m: string): IrExpr => ({ kind: "strEq", negated: false, left: k, right: str(m, loc), type: BOOL, loc });
  const params = [{ id: "o.0", type: recT }, { id: "k.0", type: STRING }];
  if (node["kind"] === "recordKeyGet") {
    const t = node["type"] as IrType;
    const typeOf = (m: string): IrType => cx.L.shapes.get(shapeId)!.fields.find((f) => f.name === m)!.type;
    if ([...members].some((m) => cx.L.widthLiftPlan(typeOf(m), t) === null)) return null;
    const callee = lift(cx.L, `carried.kr:${shapeId}:${typeKey(t)}`, params, t, loc, () => [
      ...[...members].map((m) => ifThen(is(m), [ret(widened(cx.L, read(cx, o, shapeId, m, loc), t, loc), loc)], loc)),
      ret({ ...node, obj: o, key: k } as unknown as IrExpr, loc),
    ]);
    return { kind: "call", callee, args: [node.obj, node.key], type: t, loc };
  }
  const value = node["value"] as IrExpr | undefined;
  const v = value === undefined ? undefined : ref("v.0", value.type, loc);
  const sloppy = !strictAt(cx.L, loc, cx.dual.strict);
  const callee = lift(cx.L, `carried.kw:${shapeId}:${value === undefined ? "delete" : typeKey(value.type)}:${sloppy}`, v === undefined ? params : [...params, { id: "v.0", type: value!.type }], VOID, loc, () => [
    ...[...members].map((m) => {
      const has = or(holds(cx, o, shapeId, getSlot(m), loc), holds(cx, o, shapeId, setSlot(m), loc), loc);
      const type = cx.L.shapes.get(shapeId)!.fields.find((f) => f.name === m)!.type;
      const plan = v === undefined ? null : cx.L.widthLiftPlan(v.type, type);
      if (v === undefined || plan === null) return ifThen(is(m), emptied(cx, o, shapeId, m, loc), loc);
      return ifThen({ kind: "logical", op: "&&", left: is(m), right: has, type: BOOL, loc },
        [callStmt(writeHelper(cx.dual, shapeId, m, type, sloppy, loc), [o, cx.L.applyWidthLift(plan, v, type, loc)], loc), ret(null, loc)], loc);
    }),
    { ...node, obj: o, key: k, ...(v === undefined ? {} : { value: v }) } as unknown as IrStmt,
  ]);
  return { kind: "call", callee, args: [node.obj, node.key, ...(value === undefined ? [] : [value])], type: VOID, loc };
}

/** A member read on a union whose arms answer different types. */
function unionKeyed(cx: Cx, e: IrExpr & { kind: "unionKeyGet" }): IrExpr | null {
  const { loc, unionId, type } = e;
  const hits = (cx.L.unions.get(unionId)?.arms ?? []).flatMap((arm, tag) => {
    const members = arm.kind === "record" ? cx.carried.get(arm.shapeId) : undefined;
    return arm.kind !== "record" || members === undefined ? [] : [...members].map((m) => ({ arm, tag, m }));
  }).filter((h) => e.key.kind !== "strLit" || e.key.value === h.m);
  if (hits.length === 0) return null;
  const u = ref("u.0", e.value.type, loc);
  const k = ref("k.0", STRING, loc);
  const callee = lift(cx.L, `carried.u:${unionId}:${typeKey(type)}:${e.key.kind === "strLit" ? e.key.value : ""}`, [{ id: "u.0", type: e.value.type }, { id: "k.0", type: STRING }], type, loc, () => [
    ...hits.map(({ arm, tag, m }) => {
      const here: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc };
      const same: IrExpr = { kind: "strEq", negated: false, left: k, right: str(m, loc), type: BOOL, loc };
      const o: IrExpr = { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc };
      return ifThen({ kind: "logical", op: "&&", left: here, right: same, type: BOOL, loc }, [ret(widened(cx.L, read(cx, o, arm.shapeId, m, loc), type, loc), loc)], loc);
    }),
    ret({ ...e, value: u, key: e.key.kind === "strLit" ? e.key : k }, loc),
  ]);
  return { kind: "call", callee, args: [e.value, e.key], type, loc };
}

function rewriteExpr(cx: Cx, r: Node): IrExpr | null {
  const e = r as unknown as IrExpr;
  switch (e.kind) {
    case "unionIsTag":
    case "libCall": {
      const at = presenceRead(cx.dual, e);
      if (at === null || !carries(cx, at.shapeId, at.field)) return null;
      return { kind: "call", callee: presenceHelper(cx.dual, e, at), args: [at.obj], type: BOOL, loc: e.loc };
    }
    case "recordGet":
      return carries(cx, e.shapeId, e.field) ? read(cx, e.obj, e.shapeId, e.field, e.loc) : null;
    case "recordKeyGet":
      return keyed(cx, r as never);
    case "unionKeyGet":
      return unionKeyed(cx, e);
    default:
      return null;
  }
}

function rewriteStmt(cx: Cx, r: Node): IrStmt[] | null {
  const s = r as unknown as IrStmt;
  if (s.kind === "recordSet") {
    if (!carries(cx, s.shapeId, s.field)) return null;
    return [callStmt(s.delete === true ? dropHelper(cx, s) : writer(cx, s), [s.obj, s.value], s.loc)];
  }
  if (s.kind === "recordKeySet" || s.kind === "recordKeyDelete") {
    const call = keyed(cx, r as never);
    return call === null ? null : [{ kind: "exprStmt", expr: call, loc: s.loc }];
  }
  if (s.kind !== "if" || s.else_ !== null || find(s.cond, (n) => n["kind"] === "call" && String(n["callee"]).startsWith("%ti.")) === null) return null;
  // The integrity pass's guard: its operands are bound, so they read free.
  const at = find(s.then, (n) => n["kind"] === "recordSet" && n["delete"] !== true && carries(cx, n["shapeId"] as string, n["field"] as string)) as unknown as RecordSet | null;
  if (at === null) return null;
  cx.raw.add(at).add(s);
  const has = or(holds(cx, at.obj, at.shapeId, getSlot(at.field), s.loc), holds(cx, at.obj, at.shapeId, setSlot(at.field), s.loc), s.loc);
  return [ifThen(has, [callStmt(writer(cx, at), [at.obj, at.value], s.loc)], s.loc, [s])];
}

/** An inspect helper's entry for a carried member: its label by the slots
 * held, else the entry it had. */
function labelled(cx: Cx, r: Node): IrStmt[] | null {
  const s = r as unknown as IrStmt;
  if (s.kind !== "exprStmt" || s.expr.kind !== "libCall" || s.expr.fn !== "insp.entry") return null;
  const at = find(s.expr.args, (n) => n["kind"] === "recordGet" && carries(cx, n["shapeId"] as string, n["field"] as string)) as unknown as Get | null;
  if (at === null) return null;
  cx.raw.add(s);
  const { loc } = s;
  const has = (slot: string): IrExpr => holds(cx, at.obj, at.shapeId, slot, loc);
  const entry = (label: string): IrStmt =>
    ({ kind: "exprStmt", expr: { kind: "libCall", fn: "insp.entry", args: [str(`${inspectKey(at.field)}: [${label}]`, loc), boolLit(false, loc)], type: VOID, loc }, loc });
  return [ifThen(has(getSlot(at.field)), [ifThen(has(setSlot(at.field)), [entry("Getter/Setter")], loc, [entry("Getter")])], loc,
    [ifThen(has(setSlot(at.field)), [entry("Setter")], loc, [s])])];
}

/** The field reads an order note makes to ask whether the key is new. */
function noteReads(cx: Cx, functions: readonly IrFunction[]): void {
  const notes = new Set([...cx.carried.keys()].flatMap((id) => cx.L.retagHelpers.get(`ord.w:${id}`) ?? []));
  if (notes.size === 0) return;
  find(functions.map((f) => f.body), (n) => {
    const asked = n["kind"] === "call" && notes.has(n["callee"] as string) ? (n["args"] as unknown[])[3] : null;
    if (isNode(asked)) cx.fieldOnly.add(asked);
    return false;
  });
}

type Rules = { stmt: (cx: Cx, r: Node) => IrStmt[] | null; expr: ((cx: Cx, r: Node) => IrExpr | null) | null };

function rulesOf(name: string): Rules | null {
  if (RAW.test(name)) return null;
  if (INSPECT.test(name)) return { stmt: labelled, expr: null };
  return { stmt: rewriteStmt, expr: rewriteExpr };
}

export function rewriteCarriedUses(L: Lowerer, functions: readonly IrFunction[], carried: Carried): void {
  const cx: Cx = { L, carried, dual: { L, duals: new Map(), strict: new Map(), reported: new Set() }, raw: new WeakSet(), fieldOnly: new WeakSet() };
  noteReads(cx, functions);
  const seen = new Set<object>();
  const visit = (n: unknown, rules: Rules): void => {
    if (n === null || typeof n !== "object" || seen.has(n) || cx.fieldOnly.has(n)) return;
    seen.add(n);
    for (const key of Object.keys(n)) {
      if (key === "type" || key === "loc") continue;
      const child = (n as Node)[key];
      if (!isNode(child) || cx.raw.has(child) || cx.fieldOnly.has(child)) {
        visit(child, rules);
        continue;
      }
      const stmts = rules.stmt(cx, child);
      if (stmts !== null) (n as Node)[key] = stmts[0];
      else {
        const rep = rules.expr?.(cx, child) ?? null;
        if (rep !== null) (n as Node)[key] = rep;
      }
      visit((n as Node)[key], rules);
    }
  };
  for (const fn of functions) {
    const rules = rulesOf(fn.name);
    if (rules?.expr === rewriteExpr) readOnce(fn, (n) => {
      if (n["kind"] === "recordGet") return carries(cx, n["shapeId"] as string, n["field"] as string);
      if (n["kind"] === "recordKeyGet") return cx.carried.has(n["shapeId"] as string);
      return n["kind"] === "unionKeyGet" && (L.unions.get(n["unionId"] as string)?.arms ?? []).some((a) => a.kind === "record" && cx.carried.has(a.shapeId));
    }, (n) => cx.fieldOnly.has(n) || presenceRead(cx.dual, n as unknown as IrExpr) !== null);
    if (rules !== null) visit(fn.body, rules);
  }
}
