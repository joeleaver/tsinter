/* GH #227: a record's own non-index keys as a list in Node's order, and a
 * fresh hybrid record's order taken from such a list. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, STRING, VOID, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import {
  NUMS,
  type Field,
  num,
  ref,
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
  STRS,
  namedKeysOf,
  indexKeysOf,
  MARKER,
  setOrd,
  emptyOrder,
} from "./ir.js";
import { orderedFieldStmts } from "./key-walk.js";
import { orderedShape, orderFields, fastPresent, lift } from "./shape.js";

/* ── GH #227: an own-key list, and an order taken from one ─────────────── */

/** `%ord.keys:<S>(o) -> string[]`: record `o`'s own NON-INDEX keys in
 * Node's order (index keys need no order: JS lists them first) — a hybrid's
 * merged walk, a pure index-signature shape's named overflow keys, a plain
 * record's present fields in its order. */
export function ownKeysHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string {
  const shape = L.shapes.get(shapeId)!;
  const recT: IrType = { kind: "record", shapeId };
  const extra: { id: string; type: IrType }[] = [];
  const name = lift(L, `ord.keys:${shapeId}`, [{ id: "o.0", type: recT }], [{ id: "out.0", type: STRS }], STRS, loc, () => {
    const o = ref("o.0", recT, loc);
    const out = ref("out.0", STRS, loc);
    const pushK = (k: IrExpr): IrStmt => push(out, k, loc);
    const body: IrStmt[] = [decl("out.0", { kind: "arrayLit", elems: [], type: STRS, loc }, loc)];
    const fields = orderFields(shape);
    if (fields.length === 0 && shape.indexValue !== undefined) {
      body.push(assign("out.0", namedKeysOf(o, shapeId, loc), loc), ret(out, loc));
      return body;
    }
    const name = (f: Field): IrExpr => ({ kind: "strLit", value: f.name, type: STRING, loc });
    const fast: IrStmt[] = fields.map((f) => {
      const has = fastPresent(L, f, o, shapeId, loc);
      return has === null ? pushK(name(f)) : ifThen(has, [pushK(name(f))], loc);
    });
    body.push(...orderedFieldStmts(L, o, shapeId, fast, (f) => [pushK(name(f))], (n0, type) => {
      const id = `${n0.slice(1)}.0`;
      extra.push({ id, type });
      return id;
    }, loc, shape.indexValue !== undefined ? (k) => [pushK(k)] : undefined, false));
    if (shape.indexValue !== undefined && orderedShape(L, shapeId) === null) {
      // (an unordered hybrid lists its added keys after its fields)
      body.push(decl("ks.0", namedKeysOf(o, shapeId, loc), loc));
      extra.push({ id: "ks.0", type: STRS }, { id: "i.0", type: F64 });
      body.push(decl("i.0", num(0, loc), loc), whileLoop(bin("<", ref("i.0", F64, loc), arrLen(ref("ks.0", STRS, loc), loc), loc), [
        pushK({ kind: "arrayGet", arr: ref("ks.0", STRS, loc), index: ref("i.0", F64, loc), type: STRING, loc }),
        assign("i.0", bin("+", ref("i.0", F64, loc), num(1, loc), loc), loc),
      ], loc));
    }
    body.push(ret(out, loc));
    return body;
  });
  // (the walk's scratch locals, declared as it built)
  const fn = L.liftedFns.find((x) => x.name === name);
  for (const e of extra) if (fn && !fn.locals.some((l) => l.id === e.id)) fn.locals.push({ id: e.id, name: e.id.split(".")[0]!, type: e.type, mutable: true });
  return name;
}

/** The statements giving fresh hybrid record `out` (shape `toId`, a pure
 * read) the own-key order of the key list `keys` (a string[] expression,
 * Node's order of the value it was copied from): set only when that order
 * is not the fast path's. Empty when the shape keeps no order. */
export function orderFromKeys(L: Lowerer, out: IrExpr, toId: string, keys: IrExpr, loc: SrcLoc): IrStmt[] {
  const shape = orderedShape(L, toId);
  if (shape === null || shape.indexValue === undefined) return [];
  const fields = orderFields(shape);
  const nf = fields.length;
  const recT: IrType = { kind: "record", shapeId: toId };
  const helper = lift(L, `ord.fromKeys:${toId}`, [{ id: "t.0", type: recT }, { id: "ks.0", type: STRS }],
    [{ id: "a.0", type: NUMS }, { id: "i.0", type: F64 }, { id: "k.0", type: STRING }, { id: "s.0", type: BOOL }, { id: "r.0", type: BOOL }, { id: "l.0", type: F64 }],
    VOID, loc, () => {
      const t = ref("t.0", recT, loc);
      const ks = ref("ks.0", STRS, loc);
      const a = ref("a.0", NUMS, loc);
      const i = ref("i.0", F64, loc);
      const k = ref("k.0", STRING, loc);
      const saw = ref("s.0", BOOL, loc);
      const re = ref("r.0", BOOL, loc);
      const last = ref("l.0", F64, loc);
      const t_ = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
      const perKey: IrStmt[] = [assign("k.0", { kind: "arrayGet", arr: ks, index: i, type: STRING, loc }, loc)];
      // a declared key: flag, append, note a reorder; else a marker (the
      // list holds no index key)
      let chain: IrStmt[] = [push(a, num(MARKER, loc), loc), assign("s.0", t_(true), loc)];
      for (let j = nf - 1; j >= 0; j--) {
        const f = fields[j]!;
        chain = [ifThen({ kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: f.name, type: STRING, loc }, type: BOOL, loc } as IrExpr, [
          ifThen(bin("===", at(a, num(j, loc), loc), num(0, loc), loc), [
            setAt(a, num(j, loc), num(1, loc), loc),
            push(a, num(j, loc), loc),
            ifThen(or(saw, bin(">", last, num(j, loc), loc), loc), [assign("r.0", t_(true), loc)], loc),
            assign("l.0", num(j, loc), loc),
          ], loc),
        ], loc, chain)];
      }
      perKey.push(...chain, assign("i.0", bin("+", i, num(1, loc), loc), loc));
      return [
        decl("a.0", emptyOrder(nf, loc), loc),
        decl("i.0", num(0, loc), loc),
        decl("s.0", t_(false), loc),
        decl("r.0", t_(false), loc),
        decl("l.0", num(-1, loc), loc),
        whileLoop(bin("<", i, arrLen(ks, loc), loc), perKey, loc),
        // (the fast path holds no index added key)
        ifThen(bin(">", arrLen(indexKeysOf(t, toId, loc), loc), num(0, loc), loc), [assign("r.0", t_(true), loc)], loc),
        ifThen(re, [setOrd(t, toId, a, loc)], loc),
      ];
    });
  return [{ kind: "exprStmt", expr: { kind: "call", callee: helper, args: [out, keys], type: VOID, loc }, loc }];
}
