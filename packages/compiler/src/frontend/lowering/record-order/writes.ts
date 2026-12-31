/* GH #132's order notes around a record's writes: a key added to an
 * order vector, the per-shape materialize, high-water-mark and write
 * helpers, and the notes a field write, a run-time keyed write and a
 * `delete` take. */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  STRING,
  VOID,
  isArrayIndexKey,
  isUnitType,
  type IrExpr,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import {
  NUMS,
  num,
  ref,
  isUndef,
  not,
  or,
  bin,
  ifThen,
  arrLen,
  push,
  at,
  setAt,
  assign,
  decl,
  ret,
  whileLoop,
  getF,
  ordOf,
  namedKeysOf,
  MARKER,
  hiOf,
  setOrd,
  setHi,
  emptyOrder,
} from "./ir.js";
import { plainFieldMissing } from "../exprs/holes.js";
import { testable, undefTest, orderedShape, orderFields, fastListed, fastPresent, lift } from "./shape.js";

/** Statements adding field number `i` (an f64 expression, re-readable) to
 * the order vector `a` (a pure read) when it is not an own key yet:
 * flagged and appended, or — for an integer-index field (`ix`, an f64 0/1
 * expression) — inserted among the leading integer keys in ascending
 * place. `c`/`j` name two F64 scratch locals. */
export function addKey(n: number, a: IrExpr, i: IrExpr, ix: IrExpr, c: string, j: string, loc: SrcLoc): IrStmt[] {
  const cRef = ref(c, F64, loc);
  const jRef = ref(j, F64, loc);
  return [ifThen(bin("===", at(a, i, loc), num(0, loc), loc), [
    setAt(a, i, num(1, loc), loc),
    push(a, i, loc),
    ifThen(bin("!==", ix, num(0, loc), loc), [
      // Integer fields number first, ascending: the ones below i that are
      // own keys come before it.
      assign(c, num(0, loc), loc),
      assign(j, num(0, loc), loc),
      whileLoop(bin("<", jRef, i, loc), [
        assign(c, bin("+", cRef, at(a, jRef, loc), loc), loc),
        assign(j, bin("+", jRef, num(1, loc), loc), loc),
      ], loc),
      assign(c, bin("+", cRef, num(n, loc), loc), loc),
      assign(j, bin("-", arrLen(a, loc), num(1, loc), loc), loc),
      whileLoop(bin(">", jRef, cRef, loc), [
        setAt(a, jRef, at(a, bin("-", jRef, num(1, loc), loc), loc), loc),
        assign(j, bin("-", jRef, num(1, loc), loc), loc),
      ], loc),
      setAt(a, cRef, i, loc),
    ], loc),
  ], loc)];
}

/** `%ord.<n>(o) -> number[]`: the record's own keys as the fast path sees
 * them — what an order starts from. */
export function materializeHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  return lift(L, `ord.mat:${shape.id}`, [{ id: "o.0", type: recT }], [{ id: "a.0", type: NUMS }, { id: "n.0", type: F64 }], NUMS, loc, () => {
    const o = ref("o.0", recT, loc);
    const a = ref("a.0", NUMS, loc);
    const fields = orderFields(shape);
    const body: IrStmt[] = [decl("a.0", emptyOrder(fields.length, loc), loc)];
    fields.forEach((f, i) => {
      const put = [setAt(a, num(i, loc), num(1, loc), loc), push(a, num(i, loc), loc)];
      const has = fastListed(f, o, shape.id, loc);
      body.push(...(has === null ? put : [ifThen(has, put, loc)]));
    });
    if (shape.indexValue !== undefined) {
      // GH #227: the fast path lists every added key after the declared
      // fields — one marker each.
      body.push(
        decl("n.0", arrLen(namedKeysOf(o, shape.id, loc), loc), loc),
        whileLoop(bin(">", ref("n.0", F64, loc), num(0, loc), loc), [
          push(a, num(MARKER, loc), loc),
          assign("n.0", bin("-", ref("n.0", F64, loc), num(1, loc), loc), loc),
        ], loc),
      );
    }
    body.push(ret(a, loc));
    return body;
  });
}

/** `%ord.<n>(o) -> number`: the fast path's high-water mark, by one scan:
 * 2 + the highest non-index field number holding its key, else 1. */
function highHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  return lift(L, `ord.hi:${shape.id}`, [{ id: "o.0", type: recT }], [], F64, loc, () => {
    const o = ref("o.0", recT, loc);
    const body: IrStmt[] = [];
    const fields = orderFields(shape);
    for (let i = fields.length - 1; i >= 0; i--) {
      const f = fields[i]!;
      if (isArrayIndexKey(f.name)) break; // the integer fields number first
      const has = fastPresent(f, o, shape.id, loc);
      if (has === null) { body.push(ret(num(i + 2, loc), loc)); return body; }
      body.push(ifThen(has, [ret(num(i + 2, loc), loc)], loc));
    }
    body.push(ret(num(1, loc), loc));
    return body;
  });
}

/** `%ord.<n>(o, i, vUndef, fUndef, ix)`: the one write helper of a shape,
 * called BEFORE a write to optional field number `i` (`vUndef`: the value
 * is undefined; `fUndef`: the field holds undefined now; `ix`: it is an
 * integer-index field) — only off the in-order fast path (the caller's
 * inline test). */
export function writeHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  const n = orderFields(shape).length;
  return lift(L, `ord.w:${shape.id}`,
    [{ id: "o.0", type: recT }, { id: "i.0", type: F64 }, { id: "u.0", type: BOOL }, { id: "f.0", type: BOOL }, { id: "x.0", type: F64 }],
    [{ id: "a.0", type: NUMS }, { id: "h.0", type: F64 }, { id: "c.0", type: F64 }, { id: "j.0", type: F64 }], VOID, loc, () => {
      const o = ref("o.0", recT, loc);
      const i = ref("i.0", F64, loc);
      const vUndef = ref("u.0", BOOL, loc);
      const fUndef = ref("f.0", BOOL, loc);
      const ix = ref("x.0", F64, loc);
      const a = ref("a.0", NUMS, loc);
      const h = ref("h.0", F64, loc);
      const mat: IrExpr = { kind: "call", callee: materializeHelper(L, shape, loc), args: [o], type: NUMS, loc };
      const leave: IrStmt[] = [assign("a.0", mat, loc), ...addKey(n, a, i, ix, "c.0", "j.0", loc), setOrd(o, shape.id, a, loc), ret(null, loc)];
      return [
        // Off the fast path: a key it lacks is added (a key it has keeps
        // its place, whatever the value).
        assign("a.0", ordOf(o, shape.id, loc), loc),
        ifThen(not(isUndef(a, loc), loc), [...addKey(n, a, i, ix, "c.0", "j.0", loc), ret(null, loc)], loc),
        // The field has its key (it holds a value): an explicit undefined
        // keeps it, which the fast path's rule would not.
        ifThen(not(fUndef, loc), [ifThen(vUndef, [setOrd(o, shape.id, mat, loc)], loc), ret(null, loc)], loc),
        // A new key holding undefined: only an order can show it.
        ifThen(vUndef, leave, loc),
        // A new integer key takes its ascending place: no order change.
        ifThen(bin("!==", ix, num(0, loc), loc), [ret(null, loc)], loc),
        // A new key: Node appends it — past every key there is now, which
        // the fast path matches only when no later field has one (and, on a
        // hybrid, no added key exists yet: GH #227).
        ...(shape.indexValue !== undefined
          ? [ifThen(bin(">", arrLen(namedKeysOf(o, shape.id, loc), loc), num(0, loc), loc), leave, loc)]
          : []),
        assign("h.0", hiOf(o, shape.id, loc), loc),
        ifThen(bin("===", h, num(0, loc), loc), [assign("h.0", { kind: "call", callee: highHelper(L, shape, loc), args: [o], type: F64, loc }, loc)], loc),
        ifThen(bin(">", h, bin("+", i, num(2, loc), loc), loc), leave, loc),
        setHi(o, shape.id, bin("+", i, num(2, loc), loc), loc),
      ];
    });
}

/** The statements that keep `o`'s order Node's around a write of `value`
 * to optional field `field` — empty when the shape keeps no order. `o` and
 * `value` must be pure (re-readable) reads. The inline test is the fast
 * path: a record carrying no order, whose field already holds a value,
 * written a value — the updating writes pay one slot read and two undefined
 * tests; filling a field calls the shape's one helper. */
export function orderNoteWrite(L: Lowerer, o: IrExpr, shapeId: string, field: string, value: IrExpr, loc: SrcLoc): IrStmt[] {
  const shape = orderedShape(L, shapeId);
  if (shape === null) return [];
  const fields = orderFields(shape);
  const i = fields.findIndex((x) => x.name === field);
  const f = fields[i];
  if (f === undefined) return [];
  // (#235 review) A REQUIRED field whose key a `delete` removed (the record
  // then carries an order without it) gets its key back, appended as Node
  // appends it. So does one the record was made without (S119 (i)), which it
  // may lack on the fast path too: the order then starts here.
  if (f.optional !== true) {
    const t: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
    const call: IrStmt = {
      kind: "exprStmt",
      expr: { kind: "call", callee: writeHelper(L, shape, loc), args: [o, num(i, loc), t, t, num(isArrayIndexKey(field) ? 1 : 0, loc)], type: VOID, loc },
      loc,
    };
    const off = ifThen(not(isUndef(ordOf(o, shapeId, loc), loc), loc), [call], loc);
    // (A test of its own, which goes where no record of the shape lacks a key:
    // backend/wasm/key-copies.ts.)
    const missing = plainFieldMissing(getF(o, shapeId, f, loc), loc);
    return missing === null ? [off] : [off, ifThen(missing, [call], loc)];
  }
  const vUndef: IrExpr = isUnitType(value.type)
    ? { kind: "boolLit", value: value.type.kind === "undefinedT", type: BOOL, loc }
    : testable(value.type) ? undefTest(value, loc) : { kind: "boolLit", value: false, type: BOOL, loc };
  const fUndef = undefTest(getF(o, shapeId, f, loc), loc);
  const cond = or(or(not(isUndef(ordOf(o, shapeId, loc), loc), loc), fUndef, loc), vUndef, loc);
  const call: IrStmt = {
    kind: "exprStmt",
    expr: { kind: "call", callee: writeHelper(L, shape, loc), args: [o, num(i, loc), vUndef, fUndef, num(isArrayIndexKey(field) ? 1 : 0, loc)], type: VOID, loc },
    loc,
  };
  return [ifThen(cond, [call], loc)];
}

/** (#235 review) After a run-time keyed write `o[k] = v` on an ordered
 * shape with no index signature (`k` a string, `o` and `k` pure reads): a
 * key a `delete` removed comes back, appended as Node appends it. Only an
 * ordered record can lack a declared key; on the fast path every required
 * key is present and an optional one takes the dot write's note. */
export function orderNoteKeyedWrite(L: Lowerer, o: IrExpr, shapeId: string, key: IrExpr, loc: SrcLoc): IrStmt[] {
  const shape = orderedShape(L, shapeId);
  if (shape === null || shape.indexValue !== undefined) return [];
  const fields = orderFields(shape);
  const recT: IrType = { kind: "record", shapeId };
  const n = fields.length;
  const helper = lift(L, `ord.kw:${shapeId}`, [{ id: "o.0", type: recT }, { id: "k.0", type: STRING }], [{ id: "a.0", type: NUMS }, { id: "c.0", type: F64 }, { id: "j.0", type: F64 }], VOID, loc, () => {
    const r = ref("o.0", recT, loc);
    const k = ref("k.0", STRING, loc);
    const a = ref("a.0", NUMS, loc);
    const body: IrStmt[] = [decl("a.0", ordOf(r, shapeId, loc), loc), ifThen(isUndef(a, loc), [ret(null, loc)], loc)];
    fields.forEach((f, i) => {
      const eq: IrExpr = { kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: f.name, type: STRING, loc }, type: BOOL, loc } as IrExpr;
      body.push(ifThen(eq, [...addKey(n, a, num(i, loc), num(isArrayIndexKey(f.name) ? 1 : 0, loc), "c.0", "j.0", loc), ret(null, loc)], loc));
    });
    return body;
  });
  return [{ kind: "exprStmt", expr: { kind: "call", callee: helper, args: [o, key], type: VOID, loc }, loc }];
}

/** `delete o.field` on an ordered record (after the slot write): the key
 * leaves the order — on the fast path the record takes its remaining keys
 * as its order, so printing, which shows every field there, shows Node's. */
export function orderNoteDelete(L: Lowerer, o: IrExpr, shapeId: string, field: string, loc: SrcLoc): IrStmt[] {
  const shape = orderedShape(L, shapeId);
  if (shape === null) return [];
  const fields = orderFields(shape);
  const fi = fields.findIndex((x) => x.name === field);
  if (fi < 0) return [];
  const recT: IrType = { kind: "record", shapeId };
  const n = fields.length;
  const helper = lift(L, `ord.del:${shapeId}`, [{ id: "o.0", type: recT }, { id: "i.0", type: F64 }], [{ id: "a.0", type: NUMS }, { id: "k.0", type: F64 }], VOID, loc, () => {
    const r = ref("o.0", recT, loc);
    const i = ref("i.0", F64, loc);
    const a = ref("a.0", NUMS, loc);
    const k = ref("k.0", F64, loc);
    return [
      decl("a.0", ordOf(r, shapeId, loc), loc),
      // (#235 review) off the fast path for the first time: the record's
      // keys as the fast path sees them — a required field among them —
      // then the deleted key leaves below like any other.
      ifThen(isUndef(a, loc), [
        assign("a.0", { kind: "call", callee: materializeHelper(L, shape, loc), args: [r], type: NUMS, loc }, loc),
        setOrd(r, shapeId, a, loc),
      ], loc),
      ifThen(bin("===", at(a, i, loc), num(0, loc), loc), [ret(null, loc)], loc),
      setAt(a, i, num(0, loc), loc),
      // find i among the keys, then close the gap
      decl("k.0", num(n, loc), loc),
      whileLoop(bin("!==", at(a, k, loc), i, loc), [assign("k.0", bin("+", k, num(1, loc), loc), loc)], loc),
      whileLoop(bin("<", k, bin("-", arrLen(a, loc), num(1, loc), loc), loc), [
        setAt(a, k, at(a, bin("+", k, num(1, loc), loc), loc), loc),
        assign("k.0", bin("+", k, num(1, loc), loc), loc),
      ], loc),
      { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "pop", receiver: a, args: [], type: F64, loc }, loc },
    ];
  });
  return [{ kind: "exprStmt", expr: { kind: "call", callee: helper, args: [o, num(fi, loc)], type: VOID, loc }, loc }];
}
