/* Whether an object JavaScript would take for a thenable is stored in a type
 * that is no PromiseLike slot: what a record's field or a class's member
 * named `then` holds. */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, JSVAL, STRING, typeKey, UNDEFINED_T } from "../../../ir/nodes.js";

type Read = (v: IrExpr) => IrExpr;

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
const holdsFunction = (L: Lowerer, t: IrType): boolean =>
  armsOf(L, t).some((a) => a.kind === "func" || (L.sharedDynamic && (a.kind === "dyn" || a.kind === "jsval")));

/** A value of `t` always has a `then` to call. */
export function alwaysThen(L: Lowerer, t: IrType): boolean {
  if (t.kind === "record") return L.shapes.get(t.shapeId)?.fields.find((f) => f.name === "then")?.type.kind === "func";
  if (t.kind !== "object") return false;
  const info = L.classes.get(t.className) ?? null;
  return L.findMethodOn(info, "then") !== null || findGenericMethodOn(L, info, "then") !== null || L.findMethodOn(info, "get:then") !== null ||
    info?.fields.get("then")?.kind === "func";
}

/** The read of the `then` that a value of `t` may have: a field that may
 * hold a function (`then?: () => void`, `number | (() => void)`), or a key
 * of an index signature. Null where it has none, or always one. */
export function maybeThen(L: Lowerer, t: IrType): Read | null {
  if (t.kind === "object") {
    const type = L.classes.get(t.className)?.fields.get("then");
    if (type === undefined || type.kind === "func" || !holdsFunction(L, type)) return null;
    return (obj) => ({ kind: "fieldGet", obj, className: t.className, field: "then", type, loc: obj.loc });
  }
  if (t.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  const type = shape?.fields.find((f) => f.name === "then")?.type;
  if (type !== undefined) {
    if (type.kind === "func" || !holdsFunction(L, type)) return null;
    return (obj) => ({ kind: "recordGet", obj, shapeId: t.shapeId, field: "then", type, loc: obj.loc });
  }
  const value = shape?.indexValue;
  if (value === undefined || !holdsFunction(L, value)) return null;
  const arms = armsOf(L, value);
  const read: IrType = value.kind === "dyn" || value.kind === "jsval" || arms.some((a) => a.kind === "undefinedT") ? value
    : { kind: "union", unionId: L.unions.intern([...arms, UNDEFINED_T].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1))) };
  return (obj) => ({ kind: "recordKeyGet", obj, shapeId: t.shapeId, key: { kind: "strLit", value: "then", type: STRING, loc: obj.loc }, overflowOnly: true, type: read, loc: obj.loc });
}

/** Whether a value of `t` may have a `then` to call that `t` shows. */
export const storesThen = (L: Lowerer, t: IrType): boolean => alwaysThen(L, t) || maybeThen(L, t) !== null;

/** The topmost classes with a `then` strictly below the class `t` names,
 * where `t` itself has none. */
export function hiddenThens(L: Lowerer, t: IrType): (IrType & { kind: "object" })[] {
  if (t.kind !== "object" || storesThen(L, t)) return [];
  const below = (c: ClassInfo): (IrType & { kind: "object" })[] => c.subclasses.flatMap((s) => {
    const own = { kind: "object", className: s.def.name } as const;
    return storesThen(L, own) ? [own] : below(s);
  });
  const info = L.classes.get(t.className);
  return info === undefined ? [] : below(info);
}

const found = new WeakMap<Lowerer, Set<string>>();

/** The types (markKey) of the copies that may have lost a `then`: what
 * lost-thens.ts found. */
export function losingTypes(L: Lowerer): Set<string> {
  let types = found.get(L);
  if (types === undefined) found.set(L, (types = new Set()));
  return types;
}

/** The representation that carries a copy's mark: a record shape, or the
 * whole class hierarchy of an instance. Null for any other type. */
export function markKey(L: Lowerer | null, t: IrType): string | null {
  if (t.kind === "record") return `r:${t.shapeId}`;
  if (t.kind !== "object") return null;
  let info = L?.classes.get(t.className);
  while (info?.base) info = info.base;
  return `c:${info?.def.name ?? t.className}`;
}

/** Whether a value of `t` may be a copy that lost a `then`. */
export function mayLoseThen(L: Lowerer, t: IrType): boolean {
  const types = losingTypes(L);
  return types.size > 0 && types.has(markKey(L, t) ?? "");
}

const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc: cond.loc });

/** `found(type, lost)` where `v`, of no union type, has a `then` to call;
 * `type` names the object, and `lost` says `v` is a copy without it. With
 * `own` false, only a lost `then` counts. */
export function whenThen(L: Lowerer, v: IrExpr, found: (type: IrType, lost: boolean) => IrStmt[], own = true): IrStmt[] {
  const { loc } = v;
  if (own && alwaysThen(L, v.type)) return found(v.type, false);
  const read = own ? maybeThen(L, v.type)?.(v) : undefined;
  const asked = [
    ...(mayLoseThen(L, v.type) ? [when({ kind: "lostThen", value: v, type: BOOL, loc }, found(v.type, true))] : []),
    ...(read !== undefined ? whenHeld(L, read, () => found(v.type, false)) : []),
  ];
  // (A typed slot may hold its undefined, which has nothing to read.)
  return [
    ...(asked.length > 0 ? [when({ kind: "unary", op: "!", operand: { kind: "isUndef", operand: v, type: BOOL, loc }, type: BOOL, loc }, asked)] : []),
    ...(own ? hiddenThens(L, v.type) : []).map((sub) =>
      when({ kind: "instanceOf", value: v, className: sub.className, type: BOOL, loc }, whenThen(L, { kind: "downcast", value: v, type: sub, loc }, found))),
  ];
}

/** `found()` where `then`, what a member of that name holds, is a function. */
export function whenHeld(L: Lowerer, then: IrExpr, found: () => IrStmt[]): IrStmt[] {
  const { type, loc } = then;
  if (type.kind === "func") return found();
  return armsOf(L, type).flatMap((arm) => {
    const ofArm = (stmts: IrStmt[]): IrStmt[] => type.kind !== "union" ? stmts
      : [when({ kind: "unionIsTag", unionId: type.unionId, tag: L.armTag(type.unionId, arm), negated: false, value: then, type: BOOL, loc }, stmts)];
    if (arm.kind === "func") return ofArm(found());
    if (!L.sharedDynamic || (arm.kind !== "dyn" && arm.kind !== "jsval")) return [];
    const held: IrExpr = type.kind !== "union" ? then
      : { kind: "unionNarrow", unionId: type.unionId, tag: L.armTag(type.unionId, arm), value: then, type: arm, loc };
    return ofArm([when({
      kind: "strEq",
      negated: false,
      left: { kind: "jsOp", op: "typeof", args: [arm.kind === "dyn" ? { kind: "jsMarshal", value: held, type: JSVAL, loc } : held], type: STRING, loc },
      right: { kind: "strLit", value: "function", type: STRING, loc },
      type: BOOL,
      loc,
    }, found())]);
  });
}
