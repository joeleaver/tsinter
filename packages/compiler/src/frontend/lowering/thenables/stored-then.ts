/* Whether an object JavaScript would take for a thenable is stored in a type
 * that is no PromiseLike slot: what a record's field or a class's member
 * named `then` holds, or, for a copy made for a type without one, what the
 * original's does (copy-origins.ts). `whenThen` asks it, at the moment a
 * promise is resolved with the value. */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { BOOL, CAUGHT, type IrExpr, type IrStmt, type IrType, JSVAL, STRING, typeEquals, typeKey, UNDEFINED_T } from "../../../ir/nodes.js";
import { defineHelper } from "./helper-fn.js";

type Read = (v: IrExpr) => IrExpr;

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
const holdsFunction = (L: Lowerer, t: IrType): boolean =>
  armsOf(L, t).some((a) => a.kind === "func" || (L.sharedDynamic && (a.kind === "dyn" || a.kind === "jsval")));

/** What a getter named `then` of `t` gives, or null: JavaScript runs it. */
function getterOf(L: Lowerer, t: IrType): { type: IrType; read: Read } | null {
  if (t.kind === "object") {
    const getter = L.findMethodOn(L.classes.get(t.className) ?? null, "get:then");
    if (!getter) return null;
    const type = getter.sig.ret;
    return { type, read: (obj) => L.accessorCall(t.className, "get:then", obj, [], type, obj.loc) };
  }
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  const slot = shape?.fields.find((f) => f.name === "%get:then")?.type;
  if (t.kind !== "record" || slot === undefined) return null;
  // (A dual member: dual-pass.ts makes the field's read run the getter.)
  const field = shape!.fields.find((f) => f.name === "then")?.type;
  if (field !== undefined) return { type: field, read: (obj) => ({ kind: "recordGet", obj, shapeId: t.shapeId, field: "then", type: field, loc: obj.loc }) };
  const fn = armsOf(L, slot).find((a) => a.kind === "func");
  if (fn?.kind !== "func" || slot.kind !== "func") return null;
  return {
    type: fn.ret,
    read: (obj) => ({ kind: "callValue", callee: { kind: "recordGet", obj, shapeId: t.shapeId, field: "%get:then", type: slot, loc: obj.loc }, args: [], type: fn.ret, loc: obj.loc }),
  };
}

/** Runs the getter once, and answers whether it gave a function. Its throw,
 * which would reject the promise being resolved, ends the program by name. */
function getterGives(L: Lowerer, getter: { type: IrType; read: Read }, v: IrExpr): IrExpr {
  const { loc } = v;
  const is = (value: boolean): IrStmt => ({ kind: "return", value: { kind: "boolLit", value, type: BOOL, loc }, loc });
  const callee = defineHelper(L, `thenable.getter:${typeKey(v.type)}`, loc, { params: [v.type], ret: BOOL }, (fn, obj) => {
    const e = fn.local("e", CAUGHT);
    const then = getter.type.kind === "void" ? null : fn.local("then", getter.type);
    const init = getter.read(obj!);
    return [
      {
        kind: "tryCatch",
        tryBody: then === null ? [{ kind: "exprStmt", expr: init, loc }]
          : [{ kind: "varDecl", localId: then.id, init, loc }, ...whenHeld(L, fn.ref(then), () => [is(true)])],
        catchBody: [{ kind: "runtimeFence", code: "SC1090", message: `resolving a promise with a '${L.fmt(v.type)}' whose 'then' getter threw is not supported yet [SC1090]`, loc }],
        catchLocalId: e.id,
        finallyBody: null,
        loc,
      },
      is(false),
    ];
  });
  return { kind: "call", callee, args: [v], type: BOOL, loc };
}

/** A value of `t` always has a `then` to call. */
export function alwaysThen(L: Lowerer, t: IrType): boolean {
  if (t.kind === "record") return L.shapes.get(t.shapeId)?.fields.find((f) => f.name === "then")?.type.kind === "func";
  if (t.kind !== "object") return false;
  const info = L.classes.get(t.className) ?? null;
  return L.findMethodOn(info, "then") !== null || findGenericMethodOn(L, info, "then") !== null || getterOf(L, t)?.type.kind === "func" ||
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

/** Whether `t` shows a `then` that may be one to call, or that a getter
 * gives. */
export const storesThen = (L: Lowerer, t: IrType): boolean => alwaysThen(L, t) || getterOf(L, t) !== null || maybeThen(L, t) !== null;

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

/** What a hidden slot of a copy says it was made from: an object of type
 * `from`, which the copy points at; or (null) a literal, whose dropped `then`
 * held a function; or a class's statics, whose `then` `live` reads. */
export type CopySource = { n: number; from: IrType | null; live?: IrExpr };

/** `then`: a promise asks it. (An object rest may ask others, for the fields
 * a copy lost: lost-fields/rest-over-copy.ts.) */
type Noted = CopySource & { then: boolean };

const registry = new WeakMap<Lowerer, Map<string, Noted[]>>();

/** What an object of `t` may be a copy of, for a promise that asks it. */
export function sourcesOf(L: Lowerer, t: IrType): readonly CopySource[] {
  return notedOf(L, t).filter((s) => s.then);
}

const notedOf = (L: Lowerer, t: IrType): readonly Noted[] => registry.get(L)?.get(markKey(L, t) ?? "") ?? [];

/** Notes that an object of `t` may be a copy of that, which a promise asks
 * for its `then`; answers its number. */
export const noteSource = (L: Lowerer, t: IrType, from: IrType | null, live?: IrExpr & { kind: "varRef" }): number => note(L, t, from, true, live);

/** Notes that an object of `t` may be a copy of one of type `from`, which
 * something else asks; answers its number. */
export const noteOriginal = (L: Lowerer, t: IrType, from: IrType): number => note(L, t, from, false);

/** The number of the source `from` of `t`, or null where nothing noted it. */
export const numberOfOriginal = (L: Lowerer, t: IrType, from: IrType): number | null =>
  notedOf(L, t).find((s) => s.from !== null && typeEquals(s.from, from))?.n ?? null;

function note(L: Lowerer, t: IrType, from: IrType | null, then: boolean, live?: IrExpr & { kind: "varRef" }): number {
  let all = registry.get(L);
  if (all === undefined) registry.set(L, (all = new Map()));
  const key = markKey(L, t)!;
  const own = all.get(key) ?? [];
  all.set(key, own);
  const known = own.find((s) => (s.from === null ? from === null : from !== null && typeEquals(s.from, from)) && (s.live as typeof live)?.localId === live?.localId);
  if (known !== undefined) {
    known.then ||= then;
    return known.n;
  }
  own.push({ n: own.length + 1, from, then, ...(live !== undefined ? { live } : {}) });
  return own.length;
}

/** The representation that carries a copy's hidden slots: a record shape, or the
 * whole class hierarchy of an instance. Null for any other type. */
export function markKey(L: Lowerer | null, t: IrType): string | null {
  if (t.kind === "record") return `r:${t.shapeId}`;
  if (t.kind !== "object") return null;
  let info = L?.classes.get(t.className);
  while (info?.base) info = info.base;
  return `c:${info?.def.name ?? t.className}`;
}

/** Whether a promise resolved with a value of `t` has to ask it. */
export const mayHaveThen = (L: Lowerer, t: IrType): boolean => storesThen(L, t) || hiddenThens(L, t).length > 0 || sourcesOf(L, t).length > 0;

const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc: cond.loc });

/** `copyOrigin`: whether `value` was made from source `n`. */
export const isCopyOf = (value: IrExpr, n: number): IrExpr => ({ kind: "copyOrigin", op: "is", value, n, type: BOOL, loc: value.loc });

/** The original of `value`, a copy of an object of type `from`. */
export const originalOf = (value: IrExpr, n: number, from: IrType): IrExpr => ({ kind: "copyOrigin", op: "get", value, n, type: from, loc: value.loc });

/** Whether `v`, of no union type, has a `then` to call: one function a
 * type, so that a copy of a copy, and a type that holds itself, end. */
export function asksThen(L: Lowerer, v: IrExpr): IrExpr {
  const { loc } = v;
  const is = (value: boolean): IrStmt => ({ kind: "return", value: { kind: "boolLit", value, type: BOOL, loc }, loc });
  const callee = defineHelper(L, `thenable.asks:${typeKey(v.type)}`, loc, { params: [v.type], ret: BOOL }, (_, obj) => [...whenThen(L, obj!, () => [is(true)]), is(false)]);
  return { kind: "call", callee, args: [v], type: BOOL, loc };
}

/** `found(type, lost)` where `v`, of no union type, has a `then` to call;
 * `type` names the object, and `lost` says `v` is a copy without it. */
export function whenThen(L: Lowerer, v: IrExpr, found: (type: IrType, lost: boolean) => IrStmt[]): IrStmt[] {
  const { loc } = v;
  const asked = [
    ...sourcesOf(L, v.type).map(({ n, from, live }) => when(isCopyOf(v, n),
      from !== null ? [when(asksThen(L, originalOf(v, n, from)), found(v.type, true))]
        : live !== undefined ? whenHeld(L, live, () => found(v.type, true)) : found(v.type, true))),
    ...ownThen(L, v, (type) => found(type, false)),
  ];
  // (A typed slot may hold its undefined, which has nothing to read.)
  return asked.length === 0 ? [] : [when({ kind: "unary", op: "!", operand: { kind: "isUndef", operand: v, type: BOOL, loc }, type: BOOL, loc }, asked)];
}

/** The same for a `then` of `v`'s own, or of its subclass's. */
function ownThen(L: Lowerer, v: IrExpr, found: (type: IrType) => IrStmt[]): IrStmt[] {
  const { loc } = v;
  if (alwaysThen(L, v.type)) return found(v.type);
  const getter = getterOf(L, v.type);
  if (getter !== null) return [when(getterGives(L, getter, v), found(v.type))];
  const read = maybeThen(L, v.type);
  if (read !== null) return whenHeld(L, read(v), () => found(v.type));
  return hiddenThens(L, v.type).map((sub) =>
    when({ kind: "instanceOf", value: v, className: sub.className, type: BOOL, loc }, ownThen(L, { kind: "downcast", value: v, type: sub, loc }, found)));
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
