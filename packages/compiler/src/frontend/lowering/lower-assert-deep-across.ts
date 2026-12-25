/* Strict deep equality of two values held under two different arms of one
 * union (GH #1025): Node compares the values, and their static types say
 * nothing. `number[] | [number, number]` holds one array as either, and
 * `{ a: number } | { a: number; b?: string }` two records with equal keys and
 * values. lower-assert-deep.ts compares two values of one type.
 *
 * Kinds of value that have no representation-independent comparison stay
 * different here, as every two arms were before: two function types (GH
 * #697), and records with accessors or internal fields. */
import { BOOL, F64, type IrExpr, type IrStmt, type IrType, type SrcLoc, accessorSlotProp, isOpaqueBuiltinShape, isUnitType, typeEquals, typeKey } from "../../ir/nodes.js";
import { recordFieldOwnTest } from "./calls/has-own.js";
import { holeFenceStmt } from "./exprs/holes.js";
import { type DeepLocal, deepEqHelper, pushDeepHelper } from "./lower-assert-deep.js";
import type { Lowerer } from "./lowerer.js";
import { tupleOverArray } from "./tuple-pairs.js";

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** The elements of an array or a tuple: one type, or one per position. */
function listOf(L: Lowerer, t: IrType): { elem: IrType } | { fields: readonly { name: string; type: IrType }[] } | null {
  if (t.kind === "array") return { elem: t.elem };
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (shape?.tuple !== true) return null;
  // Such a tuple can be an array whose length has changed (S164): compared as
  // that array, which has the length it has now.
  const over = L.tupleArms.cautious ? null : tupleOverArray(L, t);
  return over !== null ? { elem: over.elem } : { fields: shape.fields };
}

/** The fields of a record that is nothing but its own data keys, or null. */
function dataFields(L: Lowerer, t: IrType): readonly { name: string; type: IrType; optional?: boolean; internal?: boolean }[] | null {
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (shape === undefined || shape.tuple === true || shape.indexValue !== undefined || isOpaqueBuiltinShape(shape)) return null;
  return shape.fields.some((f) => f.internal === true || accessorSlotProp(f.name) !== null) ? null : shape.fields;
}

/** Can a value of type `ta` and one of the other type `tb` be deeply equal? */
export function canAgree(L: Lowerer, ta: IrType, tb: IrType, open: ReadonlySet<string> = new Set()): boolean {
  if (typeEquals(ta, tb)) return true;
  const key = `${typeKey(ta)}|${typeKey(tb)}`;
  if (open.has(key)) return true;
  const inner = new Set([...open, key]);
  const agree = (x: IrType, y: IrType): boolean => canAgree(L, x, y, inner);
  if (ta.kind === "union" || tb.kind === "union") return armsOf(L, ta).some((x) => armsOf(L, tb).some((y) => agree(x, y)));
  if ((ta.kind === "map" && tb.kind === "map") || (ta.kind === "set" && tb.kind === "set")) return true; // two empty ones
  const la = listOf(L, ta);
  const lb = listOf(L, tb);
  if (la !== null && lb !== null) {
    // Two tuples of different lengths are one only as an array's.
    const [na, nb] = [ta, tb].map((t) => (t.kind === "record" ? L.shapes.get(t.shapeId)!.fields.length : null));
    if (na !== null && nb !== null && na !== nb) return false;
    if ("fields" in la) return la.fields.every((f, i) => agree(f.type, "fields" in lb ? lb.fields[i]!.type : lb.elem));
    return !("fields" in lb) || lb.fields.every((f) => agree(la.elem, f.type));
  }
  const fa = dataFields(L, ta);
  const fb = dataFields(L, tb);
  if (fa === null || fb === null) return false;
  const matched = (xs: typeof fa, ys: typeof fa): boolean =>
    xs.every((f) => {
      const other = ys.find((g) => g.name === f.name);
      return other === undefined ? f.optional === true : agree(f.type, other.type);
    });
  return matched(fa, fb) && matched(fb, fa);
}

/** `%assert.deq.<n>(a: ta, b: tb)` for two types `canAgree` pairs. */
export function deepEqAcross(L: Lowerer, ta: IrType, tb: IrType, loc: SrcLoc): string {
  if (typeEquals(ta, tb)) return deepEqHelper(L, ta, loc);
  const key = `assert.deq:${typeKey(ta)}|${typeKey(tb)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.deq.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const a = ref("a.0", ta);
  const b = ref("b.0", tb);
  const i = ref("i.0", F64);
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const bool = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const when = (cond: IrExpr, then: IrStmt): IrStmt => ({ kind: "if", cond, then: [then], else_: null, loc });
  const bailIf = (cond: IrExpr): IrStmt => when(cond, ret(bool(false)));
  const neq = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "bin", op: "!==", left, right, type: BOOL, loc });
  const eq = (x: IrExpr, y: IrExpr): IrExpr =>
    !canAgree(L, x.type, y.type) ? bool(false)
      : isUnitType(x.type) && isUnitType(y.type) ? bool(true)
      : { kind: "call", callee: deepEqAcross(L, x.type, y.type, loc), args: [x, y], type: BOOL, loc };
  const bailUnlessEqual = (x: IrExpr, y: IrExpr): IrStmt => bailIf({ kind: "unary", op: "!", operand: eq(x, y), type: BOOL, loc });
  const field = (obj: IrExpr, f: { name: string; type: IrType }): IrExpr =>
    ({ kind: "recordGet", obj, shapeId: (obj.type as IrType & { kind: "record" }).shapeId, field: f.name, type: f.type, loc });

  const locals: DeepLocal[] = [
    { id: "a.0", name: "a", type: ta, mutable: false },
    { id: "b.0", name: "b", type: tb, mutable: false },
  ];
  const body: IrStmt[] = [];
  const la = listOf(L, ta);
  const lb = listOf(L, tb);
  if (ta.kind === "union" || tb.kind === "union") {
    // Each side as the arm it holds.
    const under = (side: IrExpr, then: (value: IrExpr) => IrStmt[]): IrStmt[] => {
      const t = side.type;
      if (t.kind !== "union") return then(side);
      return armsOf(L, t).flatMap((arm, tag) => {
        const inside = then({ kind: "unionNarrow", unionId: t.unionId, tag, value: side, type: arm, loc });
        return inside.length === 0 ? [] : [{ kind: "if", cond: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: side, type: BOOL, loc }, then: inside, else_: null, loc } satisfies IrStmt];
      });
    };
    body.push(...under(a, (x) => under(b, (y) => (canAgree(L, x.type, y.type) ? [ret(eq(x, y))] : []))));
    if (body.at(-1)?.kind !== "return") body.push(ret(bool(false)));
  } else if (la !== null && lb !== null) {
    const asArray = (side: IrExpr, list: NonNullable<typeof la>): IrExpr =>
      side.type.kind === "record" && "elem" in list ? L.coerceToExpected(side, { kind: "array", elem: list.elem }) : side;
    const x = asArray(a, la);
    const y = asArray(b, lb);
    const len = (arr: IrExpr): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: arr, args: [], type: F64, loc });
    const at = (arr: IrExpr, index: IrExpr): IrExpr => ({ kind: "arrayGet", arr, index, type: (arr.type as IrType & { kind: "array" }).elem, loc });
    if (x !== a || y !== b) {
      L.tupleArms.risked = true;
      body.push(ret(eq(x, y)));
    } else {
      for (const side of [a, b]) if (side.type.kind === "array") body.push(holeFenceStmt(side, "a strict deep comparison", loc));
      if ("fields" in la || "fields" in lb) {
        const n = "fields" in la ? la.fields.length : (lb as { fields: readonly unknown[] }).fields.length;
        const elem = (side: IrExpr, list: NonNullable<typeof la>, k: number): IrExpr => ("fields" in list ? field(side, list.fields[k]!) : at(side, num(k)));
        for (const side of [a, b]) if (side.type.kind === "array") body.push(bailIf(neq(len(side), num(n))));
        for (let k = 0; k < n; k++) body.push(bailUnlessEqual(elem(a, la, k), elem(b, lb, k)));
      } else {
        locals.push({ id: "i.0", name: "i", type: F64, mutable: true });
        body.push(bailIf(neq(len(a), len(b))), {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: i, right: len(a), type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: num(1), type: F64, loc }, loc },
          body: [bailUnlessEqual(at(a, i), at(b, i))],
          loc,
        });
      }
      body.push(ret(bool(true)));
    }
  } else if (ta.kind === "record" && tb.kind === "record") {
    const fa = dataFields(L, ta)!;
    const fb = dataFields(L, tb)!;
    // Own keys first, as for one type (lower-assert-deep.ts).
    for (const f of fa) {
      const g = fb.find((o) => o.name === f.name);
      const has = recordFieldOwnTest(L, a, ta.shapeId, f, loc) ?? bool(true);
      const other = g === undefined ? bool(false) : recordFieldOwnTest(L, b, tb.shapeId, g, loc) ?? bool(true);
      if (has.kind !== "boolLit" || other.kind !== "boolLit") body.push(bailIf(neq(has, other)));
    }
    for (const g of fb) if (!fa.some((f) => f.name === g.name)) body.push(bailIf(recordFieldOwnTest(L, b, tb.shapeId, g, loc) ?? bool(true)));
    for (const f of fa) {
      const g = fb.find((o) => o.name === f.name);
      if (g !== undefined) body.push(bailUnlessEqual(field(a, f), field(b, g)));
    }
    body.push(ret(bool(true)));
  } else if (ta.kind === "map" && tb.kind === "map") {
    const count = (m: IrExpr): IrExpr => ({ kind: "mapIntrinsic", method: "size", receiver: m, args: [], type: F64, loc });
    body.push(bailIf(neq(count(a), count(b))));
    if (typeEquals(ta.key, tb.key) && canAgree(L, ta.value, tb.value)) sameKeys(ta, tb);
    // Keys of two types: equal only where there are none.
    else body.push(ret({ kind: "bin", op: "===", left: count(a), right: num(0), type: BOOL, loc }));
  } else {
    // Two Sets of scalars of two types (deepUnsupportedReason takes no other).
    const count = (s: IrExpr): IrExpr => ({ kind: "setIntrinsic", method: "size", receiver: s, args: [], type: F64, loc });
    body.push(bailIf(neq(count(a), count(b))), ret({ kind: "bin", op: "===", left: count(a), right: num(0), type: BOOL, loc }));
  }

  /** Every key of `a` is one of `b`, with an equal value. */
  function sameKeys(ma: IrType & { kind: "map" }, mb: IrType & { kind: "map" }): void {
    const op = (method: "iterCount" | "iterLive" | "iterKey" | "iterValue" | "has" | "get", receiver: IrExpr, args: IrExpr[], type: IrType): IrExpr =>
      ({ kind: "mapIntrinsic", method, receiver, args, type, loc });
    const found = L.withUndefinedArm(mb.value);
    const k = ref("k.0", ma.key);
    const got = ref("bv.0", found);
    locals.push(
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "k.0", name: "k", type: ma.key, mutable: false },
      { id: "bv.0", name: "bv", type: found, mutable: false },
    );
    const value: IrExpr = found.kind !== "union" || typeEquals(found, mb.value) ? got
      : mb.value.kind === "union" ? got // the arms of `mb.value` and undefined: compared as those
      : { kind: "unionNarrow", unionId: found.unionId, tag: L.armTag(found.unionId, mb.value), value: got, type: mb.value, loc };
    body.push({
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: i, right: op("iterCount", a, [], F64), type: BOOL, loc },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: num(1), type: F64, loc }, loc },
      body: [
        { kind: "if", cond: { kind: "unary", op: "!", operand: op("iterLive", a, [i], BOOL), type: BOOL, loc }, then: [{ kind: "continue", loc }], else_: null, loc },
        { kind: "varDecl", localId: "k.0", init: op("iterKey", a, [i], ma.key), loc },
        bailIf({ kind: "unary", op: "!", operand: op("has", b, [k], BOOL), type: BOOL, loc }),
        { kind: "varDecl", localId: "bv.0", init: op("get", b, [k], found), loc },
        bailUnlessEqual(op("iterValue", a, [i], ma.value), value),
      ],
      loc,
    }, ret(bool(true)));
  }

  pushDeepHelper(L, name, ta, tb, locals, body, loc);
  return name;
}
