/* The key surfaces' side of GH #132: a key surface's per-field walk in
 * the record's own order (the fast walk, or the stored field numbers
 * through a balanced dispatch), and an own-key presence test. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, STRING, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import {
  NUMS,
  type Field,
  num,
  ref,
  isUndef,
  bin,
  ifThen,
  arrLen,
  at,
  assign,
  whileLoop,
  ordOf,
  STRS,
  namedKeysOf,
  indexKeysOf,
  digitLead,
} from "./ir.js";
import { orderedShape, orderFields } from "./shape.js";
import { noteUndecided } from "./undecided.js";

/** A balanced dispatch on field number `v` (an f64 read) over 0..n-1:
 * `body(i)` runs for v === i, in log n compares. */
export function dispatch(v: IrExpr, n: number, body: (i: number) => IrStmt[], loc: SrcLoc): IrStmt[] {
  const build = (lo: number, hi: number): IrStmt[] => {
    if (lo >= hi) return [];
    if (hi - lo === 1) return body(lo);
    const mid = (lo + hi) >> 1;
    const left = build(lo, mid);
    const right = build(mid, hi);
    return [ifThen(bin("<", v, num(mid, loc), loc), left, loc, right.length > 0 ? right : null)];
  };
  return build(0, n);
}

/** A key surface's per-field walk over record `o` (a pure read): `fast`
 * is the walk it always emits (declared order, S091 presence); `each(f)`
 * is one field's body WITHOUT a presence test — off the fast path the
 * stored order decides both presence and position. `local(name, type)`
 * declares a scratch local in the surface's function and answers its id. */
export function orderedFieldStmts(
  L: Lowerer,
  o: IrExpr,
  shapeId: string,
  fast: IrStmt[],
  each: (f: Field) => IrStmt[],
  local: (name: string, type: IrType) => string,
  loc: SrcLoc,
  /** GH #227: a hybrid's added-key body (the key, a string read): the walk
   * then lists EVERY own key — index added keys first, then declared fields
   * and added keys interleaved as created. Without it, a hybrid's walk lists
   * only its declared fields (the caller appends the added keys). */
  ovf?: (key: IrExpr) => IrStmt[],
  /** false: skip the index added keys (a key list that needs no order). */
  withIndexKeys = true,
): IrStmt[] {
  noteUndecided(L, shapeId, null, loc);
  const shape = orderedShape(L, shapeId);
  if (shape === null) return fast;
  const fields = orderFields(shape);
  const ordId = local("%ord", NUMS);
  const kId = local("%ordi", F64);
  const vId = local("%ordk", F64);
  const ord = ref(ordId, NUMS, loc);
  const k = ref(kId, F64, loc);
  const v = ref(vId, F64, loc);
  const merged = shape.indexValue !== undefined && ovf !== undefined;
  // the added keys: the index prefix, then the named ones a cursor walks
  const ixId = merged ? local("%ordix", STRS) : "";
  const nkId = merged ? local("%ordnk", STRS) : "";
  const cId = merged ? local("%ordc", F64) : "";
  const ix = ref(ixId, STRS, loc);
  const nk = ref(nkId, STRS, loc);
  const cur = ref(cId, F64, loc);
  const keyAt = (a: IrExpr, i: IrExpr): IrExpr => ({ kind: "arrayGet", arr: a, index: i, type: STRING, loc });
  const nextNamed: IrStmt[] = merged
    ? [ifThen(bin("<", cur, arrLen(nk, loc), loc), [...ovf!(keyAt(nk, cur)), assign(cId, bin("+", cur, num(1, loc), loc), loc)], loc)]
    : [];
  const slow: IrStmt[] = [
    assign(kId, num(fields.length, loc), loc),
    whileLoop(bin("<", k, arrLen(ord, loc), loc), [
      assign(vId, at(ord, k, loc), loc),
      assign(kId, bin("+", k, num(1, loc), loc), loc),
      // a marker: the next added key (skipped by a declared-only walk)
      ifThen(bin("<", v, num(0, loc), loc), nextNamed, loc, dispatch(v, fields.length, (i) => each(fields[i]!), loc)),
    ], loc),
  ];
  if (!merged) {
    return [
      assign(ordId, ordOf(o, shapeId, loc), loc),
      ifThen(isUndef(ord, loc), fast, loc, slow),
    ];
  }
  const restNamed: IrStmt[] = [
    whileLoop(bin("<", cur, arrLen(nk, loc), loc), [
      ...ovf!(keyAt(nk, cur)),
      assign(cId, bin("+", cur, num(1, loc), loc), loc),
    ], loc),
  ];
  // The fast path holds no index added key (one leaves it: kpostHelper,
  // the literal and capture notes), so its keys are the declared fields,
  // then every added key — one key snapshot, the walk it always had.
  const allId = local("%ordks", STRS);
  const all = ref(allId, STRS, loc);
  const fastBranch: IrStmt[] = [
    ...fast,
    assign(allId, { kind: "recordOvfKeys", obj: o, shapeId, type: STRS, loc } as IrExpr, loc),
    assign(cId, num(0, loc), loc),
    whileLoop(bin("<", cur, arrLen(all, loc), loc), [
      ...ovf!(keyAt(all, cur)),
      assign(cId, bin("+", cur, num(1, loc), loc), loc),
    ], loc),
  ];
  const slowBranch: IrStmt[] = [
    // one key snapshot; the index/named split only when its first key (the
    // index keys come first) may be an index key
    assign(allId, { kind: "recordOvfKeys", obj: o, shapeId, type: STRS, loc } as IrExpr, loc),
    ifThen({ kind: "logical", op: "&&", left: bin(">", arrLen(all, loc), num(0, loc), loc), right: digitLead(keyAt(all, num(0, loc)), loc), type: BOOL, loc } as IrExpr,
      [assign(ixId, indexKeysOf(o, shapeId, loc), loc), assign(nkId, namedKeysOf(o, shapeId, loc), loc)], loc,
      [assign(ixId, { kind: "arrayLit", elems: [], type: STRS, loc }, loc), assign(nkId, all, loc)]),
    // index added keys first (JS lists every integer key ahead)
    assign(cId, num(0, loc), loc),
    ...(withIndexKeys ? [whileLoop(bin("<", cur, arrLen(ix, loc), loc), [
      ...ovf!(keyAt(ix, cur)),
      assign(cId, bin("+", cur, num(1, loc), loc), loc),
    ], loc)] : []),
    assign(cId, num(0, loc), loc),
    ...slow,
    // the named added keys not yet listed
    ...restNamed,
  ];
  return [
    assign(ordId, ordOf(o, shapeId, loc), loc),
    ifThen(isUndef(ord, loc), fastBranch, loc, slowBranch),
  ];
}

/** Off the fast path, is `field` an own key of `o` (a pure read)? Answers
 * `fastTest` on the fast path and the presence flag off it; `fastTest`
 * unchanged when the shape keeps no order. */
export function orderedPresence(L: Lowerer, o: IrExpr, shapeId: string, field: string, fastTest: IrExpr, loc: SrcLoc): IrExpr {
  noteUndecided(L, shapeId, field, loc);
  const shape = orderedShape(L, shapeId);
  if (shape === null) return fastTest;
  const i = orderFields(shape).findIndex((f) => f.name === field);
  if (i < 0) return fastTest;
  const ord = ordOf(o, shapeId, loc);
  return {
    kind: "ternary",
    cond: isUndef(ord, loc),
    then: fastTest,
    else_: bin("!==", at(ord, num(i, loc), loc), num(0, loc), loc),
    type: BOOL,
    loc,
  };
}
