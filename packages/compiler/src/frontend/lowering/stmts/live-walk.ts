/* for-of over a value the IR's array `forOf` does not walk itself, but
 * whose elements read by position: a tuple (GH #119) and a union of arrays
 * (for-of-array-union.ts). The iterable dispatch (for-of.ts) is handed an
 * empty placeholder array, which carries the element type the loop variable
 * binds at; the finished `forOf` over it becomes a counted loop whose body
 * opens by reading position i of the source, evaluated once at loop entry:
 * ArrayIterator's own walk, the length and each element read live. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, arrayOf, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";

export interface LiveWalk {
  source: IrExpr;
  /** Statements ahead of the loop, over the evaluated source. */
  check?: (source: IrExpr) => IrStmt[];
  /** The walk's length, read before every step: a tuple source's arity,
   * 0 for a walk of nothing. */
  length: number | ((source: IrExpr) => IrExpr);
  readAt: (source: IrExpr, i: IrExpr) => IrExpr;
}

const liveWalks = new WeakMap<IrExpr, LiveWalk>();

/** The placeholder iterable standing for `walk`, its elements of `elem`. */
export function liveWalkPlaceholder(walk: LiveWalk, elem: IrType, loc: SrcLoc): IrExpr {
  const placeholder: IrExpr = { kind: "arrayLit", elems: [], type: arrayOf(elem), loc };
  liveWalks.set(placeholder, walk);
  return placeholder;
}

/** `s`, or the counted loop it stands for when it is a `forOf` over a
 * placeholder. */
export function finishLiveWalk(L: Lowerer, s: IrStmt): IrStmt {
  if (s.kind !== "forOf") return s;
  const live = liveWalks.get(s.iterable);
  if (live === undefined) return s;
  const loc = s.loc;
  if (live.length === 0) return { kind: "block", body: [{ kind: "exprStmt", expr: live.source, loc }, s], loc };
  const src = L.declareHiddenLocal("%walk", live.source.type);
  const i = L.declareHiddenLocal("%walkidx", F64);
  i.mutable = true;
  const iRef: IrExpr = { kind: "varRef", localId: i.id, type: F64, loc };
  const sRef: IrExpr = { kind: "varRef", localId: src.id, type: live.source.type, loc };
  const length: IrExpr = typeof live.length === "number" ? { kind: "tupleLength", tuple: sRef, arity: live.length, dropped: true, fromType: true, type: F64, loc } : live.length(sRef);
  const loop: IrStmt = {
    kind: "for",
    init: { kind: "varDecl", localId: i.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
    cond: { kind: "bin", op: "<", left: iRef, right: length, type: BOOL, loc },
    update: { kind: "assign", localId: i.id, value: { kind: "bin", op: "+", left: iRef, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc }, loc },
    body: [{ kind: "varDecl", localId: s.localId, init: live.readAt(sRef, iRef), loc }, ...s.body],
    ...(s.labels && { labels: s.labels }),
    loc,
  };
  return { kind: "block", body: [{ kind: "varDecl", localId: src.id, init: live.source, loc }, ...(live.check?.(sRef) ?? []), loop], loc };
}
