/* The IR GH #132's own-key order bookkeeping is built from: the
 * expression and statement shorthands, a record field read, the order
 * vector and high-water-mark slot reads and writes, a hybrid's added-key
 * lists (GH #227), the order vector's marker for an added key, a
 * may-be-an-index-key test, and an empty order vector. */
import {
  BOOL,
  F64,
  STRING,
  arrayOf,
  type IrExpr,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";

export const NUMS: IrType = arrayOf(F64);

export type Field = IrRecordShape["fields"][number];

export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

export const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });

export const isUndef = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "isUndef", operand: e, type: BOOL, loc });

export const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });

export const or = (a: IrExpr, b: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc });

export const bin = (op: "<" | ">" | ">=" | "!==" | "===" | "+" | "-", left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op, left, right, type: op === "+" || op === "-" ? F64 : BOOL, loc });

export const ifThen = (cond: IrExpr, then: IrStmt[], loc: SrcLoc, else_: IrStmt[] | null = null): IrStmt => ({ kind: "if", cond, then, else_, loc });

/** `body`, run only where the record `o` (a pure read) is there. A slot
 * typed as a record can hold undefined (`m[id]` of a missing key, `xs[i]!`,
 * SEMANTICS.md S119): it has no order slot to read and, as a source of a
 * spread or of Object.assign, no keys to give. */
export const whenHeld = (o: IrExpr, body: IrStmt[], loc: SrcLoc): IrStmt => ifThen(not(isUndef(o, loc), loc), body, loc);

export const arrLen = (a: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc });

export const push = (a: IrExpr, v: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: a, args: [v], type: F64, loc }, loc });

export const at = (a: IrExpr, i: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrayGet", arr: a, index: i, type: F64, loc });

export const setAt = (a: IrExpr, i: IrExpr, v: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "arraySet", arr: a, index: i, value: v, loc });

export const assign = (localId: string, value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "assign", localId, value, loc });

export const decl = (localId: string, init: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "varDecl", localId, init, loc });

export const ret = (value: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });

export const whileLoop = (cond: IrExpr, body: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "while", cond, body, loc });

export const getF = (o: IrExpr, shapeId: string, f: Field, loc: SrcLoc): IrExpr => ({ kind: "recordGet", obj: o, shapeId, field: f.name, type: f.type, loc });

export const ordOf = (o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr => ({ kind: "recordOrder", obj: o, shapeId, type: NUMS, loc });

export const STRS: IrType = arrayOf(STRING);

/** GH #227: a hybrid record's non-index added keys, in insertion order —
 * what its order vector's markers (-1) stand for. */
export const namedKeysOf = (o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr => ({ kind: "recordOvfKeys", obj: o, shapeId, part: "named", type: STRS, loc } as IrExpr);

export const indexKeysOf = (o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr => ({ kind: "recordOvfKeys", obj: o, shapeId, part: "index", type: STRS, loc } as IrExpr);

/** The order vector's marker for "the next non-index added key". */
export const MARKER = -1;

/** May string `k` be an array-index key? (A leading digit: every index key
 * has one; the precise test is the overflow's own.) */
export const digitLead = (k: IrExpr, loc: SrcLoc): IrExpr => {
  const c0: IrExpr = { kind: "strIntrinsic", method: "charCodeAt", receiver: k, args: [num(0, loc)], type: F64, loc } as IrExpr;
  return { kind: "logical", op: "&&", left: bin(">=", c0, num(48, loc), loc), right: bin("<", c0, num(58, loc), loc), type: BOOL, loc } as IrExpr;
};

export const hiOf = (o: IrExpr, shapeId: string, loc: SrcLoc): IrExpr => ({ kind: "recordOrder", obj: o, shapeId, hi: true, type: F64, loc });

export const setOrd = (o: IrExpr, shapeId: string, v: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "recordOrderSet", obj: o, shapeId, value: v, loc });

export const setHi = (o: IrExpr, shapeId: string, v: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "recordOrderSet", obj: o, shapeId, value: v, hi: true, loc });

/** An order vector with every presence flag 0 and no keys. */
export const emptyOrder = (n: number, loc: SrcLoc): IrExpr => ({ kind: "arrayLit", elems: Array.from({ length: n }, () => num(0, loc)), type: NUMS, loc });
