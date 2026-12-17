/* `===` / `!==` over union-typed operands whose arms don't line up: two
 * different unions (`(x ?? opt) === opt`), a union beside a plain value it
 * has no arm for, and a union listing a class beside its own ancestor.
 *
 * One value can sit under different arms of the two sides (a `D` instance
 * in `B | string` and in `D | undefined`), so equality is asked arm by arm:
 * an interned helper takes both operands, finds the arm each holds, and
 * compares the payloads of every pair of arms that can hold the same
 * JavaScript value. The call evaluates each operand once, left to right.
 *
 * armPair decides each pair. "never" is an answer only where no value can
 * be held by both arms at once. Two record shapes, or an array of records
 * and one of wider records, can: the second is then a COPY of the first
 * (SEMANTICS.md S125). The width-copy pass reads the helper's name and takes
 * every arm of both operands as compared by identity, so a program that
 * makes such a copy refuses to build rather than answering false here. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { BOOL, DYN_HANDLE_KINDS, isUnitType, typeEquals, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { BUILTIN_ARMS, isOrBelow } from "../lower-class-unions.js";
import { isUndefExpr } from "./undef-values.js";

type Pair = "never" | "same";

/** Immutable values: equal only to a value of their own kind. */
const PRIMITIVES = new Set<IrType["kind"]>(["f64", "string", "bool", "bigint", "symbol"]);

/** Kinds no static equality answers for (the dynamic world's, and void). */
const DYNAMIC = new Set<IrType["kind"]>(["dyn", "jsval", "caught", "void"]);

/** Kinds the `bin` node compares (by value, or by reference), given equal
 * types: the rest go through `unionEq`. */
const BIN_KINDS = new Set<IrType["kind"]>(["f64", "bool", "array", "map", "set", "record", "symbol", "bytes", "arraybuffer", "regex", "promise"]);

/** A class and its ancestors, as far as the lowering knows them; null when
 * some ancestor is not modelled (its values could then be anything). */
function classChain(L: Lowerer, className: string): ClassInfo[] | null {
  const chain: ClassInfo[] = [];
  for (let c = L.classes.get(className) ?? null; c; c = c.base) {
    const declaresBase = c.decl?.heritageClauses?.some((h) => h.token === ts.SyntaxKind.ExtendsKeyword) ?? false;
    if (declaresBase && c.base === null) return null;
    chain.push(c);
  }
  return chain.length === 0 ? null : chain;
}

const related = (L: Lowerer, a: string, b: string): boolean => isOrBelow(L, a, b) || isOrBelow(L, b, a);

function classPair(L: Lowerer, a: string, b: string): Pair | null {
  if (related(L, a, b)) return "same";
  const ca = classChain(L, a);
  const cb = classChain(L, b);
  if (ca === null || cb === null) return null;
  // Two instantiations of one generic class are one class in JavaScript.
  const families = new Set(ca.flatMap((c) => (c.genericInstance ? [c.genericInstance.family] : [])));
  return cb.some((c) => c.genericInstance !== undefined && families.has(c.genericInstance.family)) ? null : "never";
}

/** Can a value of type `a` and one of type `b` (neither a unit) be `===`?
 * "same": compare the payloads; "never": they cannot; null: the
 * representations don't answer it. */
function armPair(L: Lowerer, a: IrType, b: IrType): Pair | null {
  if (DYNAMIC.has(a.kind) || DYNAMIC.has(b.kind)) return null;
  if (a.kind === "object" && b.kind === "object") return classPair(L, a.className, b.className);
  if (typeEquals(a, b)) return "same";
  if (PRIMITIVES.has(a.kind) || PRIMITIVES.has(b.kind)) return "never";
  if (a.kind === b.kind) {
    switch (a.kind) {
      // One closure whatever the static signature, one object per class.
      case "func":
      case "classval":
        return "same";
      case "record":
      case "bytes":
        return "never";
      // (`any[]` shares its elements with the dynamic world.)
      case "array":
        return DYNAMIC.has(a.elem.kind) || DYNAMIC.has((b as typeof a).elem.kind) ? null : "never";
      default:
        return null;
    }
  }
  if (BUILTIN_ARMS.has(a.kind) && BUILTIN_ARMS.has(b.kind)) return "never";
  const [x, y] = a.kind === "object" || (a.kind === "record" && b.kind !== "object") ? [a, b] : [b, a];
  if (x.kind === "object") {
    return (y.kind === "record" || BUILTIN_ARMS.has(y.kind)) && classChain(L, x.className) !== null ? "never" : null;
  }
  // A record beside an array: a tuple, copied into one (S125).
  return x.kind === "record" && y.kind === "array" ? "never" : null;
}

/** An operand as the arms it may hold: a plain value is its one arm. */
function armsOf(L: Lowerer, t: IrType): readonly IrType[] {
  return t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
}

/** `value === value` of one type, or of two classes one of which is the
 * other's ancestor, or of two functions or class values. */
function samePayload(L: Lowerer, left: IrExpr, right: IrExpr, union: IrType & { kind: "union" }, loc: SrcLoc): IrExpr {
  const t = left.type;
  if (t.kind === "string") return { kind: "strEq", negated: false, left, right, type: BOOL, loc };
  if (t.kind === "object" && right.type.kind === "object") {
    const up = isOrBelow(L, t.className, right.type.className) ? right.type.className : t.className;
    return { kind: "bin", op: "===", left: L.upcastTo(left, up), right: L.upcastTo(right, up), type: BOOL, loc };
  }
  if (BIN_KINDS.has(t.kind) || DYN_HANDLE_KINDS.has(t.kind) || t.kind === "func" || t.kind === "classval") {
    return { kind: "bin", op: "===", left, right, type: BOOL, loc };
  }
  const wrap = (value: IrExpr): IrExpr => ({ kind: "unionWrap", unionId: union.unionId, tag: L.armTag(union.unionId, t), value, type: union, loc });
  return { kind: "unionEq", unionId: union.unionId, negated: false, sameValue: false, left: wrap(left), right: wrap(right), type: BOOL, loc };
}

/** `%union.same.<n>(l, r)`:
 *
 *   if (l is undefined) return r is undefined;   // every slot can hold it (S119)
 *   if (r is undefined) return false;
 *   if (l holds arm i) { if (r holds arm j) return l.i === r.j; … return false; }   // per arm of l
 *   return false;
 *
 * Null when some pair of arms has no sound answer. */
function sameHelper(L: Lowerer, lt: IrType, rt: IrType, loc: SrcLoc): string | null {
  const key = `same:${typeKey(lt)}:${typeKey(rt)}`;
  const existing = L.retagHelpers.get(key);
  if (existing !== undefined) return existing;
  const union = (lt.kind === "union" ? lt : rt) as IrType & { kind: "union" };
  const l: IrExpr = { kind: "varRef", localId: "l.0", type: lt, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: rt, loc };
  const answer = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  const atArm = (side: IrExpr, tag: number, then: IrStmt[]): IrStmt[] =>
    side.type.kind === "union"
      ? [{ kind: "if", cond: { kind: "unionIsTag", unionId: side.type.unionId, tag, negated: false, value: side, type: BOOL, loc }, then, else_: null, loc }]
      : then;
  const payload = (side: IrExpr, tag: number, type: IrType): IrExpr =>
    side.type.kind === "union" ? { kind: "unionNarrow", unionId: side.type.unionId, tag, value: side, type, loc } : side;
  const body: IrStmt[] = [
    { kind: "if", cond: isUndefExpr(l, false, loc), then: [answer(isUndefExpr(r, false, loc))], else_: null, loc },
    { kind: "if", cond: isUndefExpr(r, false, loc), then: [answer(no)], else_: null, loc },
  ];
  const right = armsOf(L, rt);
  for (const [i, a] of armsOf(L, lt).entries()) {
    if (a.kind === "undefinedT") continue;
    const hits: IrStmt[] = [];
    for (const [j, b] of right.entries()) {
      if (b.kind === "undefinedT") continue;
      if (isUnitType(a) || isUnitType(b)) {
        // A dynamic arm could hold the null itself.
        if (DYNAMIC.has(a.kind) || DYNAMIC.has(b.kind)) return null;
        if (a.kind === b.kind) hits.push(...atArm(r, j, [answer({ kind: "boolLit", value: true, type: BOOL, loc })]));
        continue;
      }
      const pair = armPair(L, a, b);
      if (pair === null) return null;
      if (pair === "same") hits.push(...atArm(r, j, [answer(samePayload(L, payload(l, i, a), payload(r, j, b), union, loc))]));
    }
    if (hits.length === 0) continue;
    body.push(...atArm(l, i, rt.kind === "union" ? [...hits, answer(no)] : hits));
  }
  if (body.at(-1)!.kind !== "return") body.push(answer(no));
  const name = `%union.same.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: [{ localId: "l.0", name: "l", type: lt }, { localId: "r.0", name: "r", type: rt }],
    returnType: BOOL,
    locals: [{ id: "l.0", name: "l", type: lt, mutable: false }, { id: "r.0", name: "r", type: rt, mutable: false }],
    body,
    loc,
  });
  return name;
}

/** Does equality over the one union `t` (beside `plain`, or beside itself)
 * leave `unionEq`, which holds one tag per value? It does where `plain` has
 * no arm of its own, and where an instance can sit under two arms, a class
 * beside its ancestor. */
function tagsMiss(L: Lowerer, t: IrType, plain: IrType | null): boolean {
  const arms = armsOf(L, t);
  const classes = arms.flatMap((a) => (a.kind === "object" ? [a.className] : []));
  if (plain?.kind === "object") {
    const near = classes.filter((c) => related(L, c, plain.className));
    return near.length !== 1 || !isOrBelow(L, plain.className, near[0]!);
  }
  if (plain !== null) return !isUnitType(plain) && plain.kind !== "void" && !arms.some((a) => typeEquals(a, plain));
  return classes.some((c, i) => classes.some((d, j) => i < j && related(L, c, d)));
}

/** `left === right` (`!==` when `negated`), at least one of them a union,
 * where the arms don't line up one to one; null where they do (the caller's
 * `unionEq`), or where some pair of arms has no sound answer. */
export function lowerUnionEquality(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc): IrExpr | null {
  const both = left.type.kind === "union" && right.type.kind === "union";
  const [union, other] = left.type.kind === "union" ? [left.type, right.type] : [right.type, left.type];
  if (both ? typeEquals(left.type, right.type) && !tagsMiss(L, union, null) : !tagsMiss(L, union, other)) return null;
  const helper = sameHelper(L, left.type, right.type, loc);
  if (helper === null) return null;
  const same: IrExpr = { kind: "call", callee: helper, args: [left, right], type: BOOL, loc };
  return negated ? { kind: "unary", op: "!", operand: same, type: BOOL, loc } : same;
}
