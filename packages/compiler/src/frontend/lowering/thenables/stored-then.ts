/* Whether an object JavaScript would take for a thenable is stored in a type
 * that is no PromiseLike slot: what a record's field or a class's member
 * named `then` holds. */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, JSVAL, STRING, typeEquals, typeKey, UNDEFINED_T } from "../../../ir/nodes.js";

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

/** `found(type)` where `v`, of no union type, has a `then` to call; `type`
 * names the object. */
export function whenThen(L: Lowerer, v: IrExpr, found: (type: IrType) => IrStmt[]): IrStmt[] {
  const { loc } = v;
  if (alwaysThen(L, v.type)) return found(v.type);
  const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
  const read = maybeThen(L, v.type)?.(v);
  if (read === undefined) {
    return hiddenThens(L, v.type).map((own) =>
      when({ kind: "instanceOf", value: v, className: own.className, type: BOOL, loc }, whenThen(L, { kind: "downcast", value: v, type: own, loc }, found)));
  }
  return armsOf(L, read.type).flatMap((arm) => {
    if (arm.kind === "func" && read.type.kind === "union") {
      return [when({ kind: "unionIsTag", unionId: read.type.unionId, tag: L.armTag(read.type.unionId, arm), negated: false, value: read, type: BOOL, loc }, found(v.type))];
    }
    if (arm.kind !== "dyn" && arm.kind !== "jsval") return [];
    const held: IrExpr = typeEquals(read.type, arm) || read.type.kind !== "union" ? read
      : { kind: "unionNarrow", unionId: read.type.unionId, tag: L.armTag(read.type.unionId, arm), value: read, type: arm, loc };
    const value: IrExpr = arm.kind === "dyn" ? { kind: "jsMarshal", value: held, type: JSVAL, loc } : held;
    const isFunction: IrStmt = when({
      kind: "strEq",
      negated: false,
      left: { kind: "jsOp", op: "typeof", args: [value], type: STRING, loc },
      right: { kind: "strLit", value: "function", type: STRING, loc },
      type: BOOL,
      loc,
    }, found(v.type));
    if (read.type.kind !== "union") return [isFunction];
    return [when({ kind: "unionIsTag", unionId: read.type.unionId, tag: L.armTag(read.type.unionId, arm), negated: false, value: read, type: BOOL, loc }, [isFunction])];
  });
}
