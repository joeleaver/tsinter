/* IR building blocks for the synthesized helper functions: the length read,
 * element reads, hole tests and counted loops. */
import { BOOL, F64, IrExpr, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";

/** `n = a.length` — the once-up-front length read every array HOF loop
   * starts with (locals a.0/n.0 by convention). */
  export function readLenStmt(arrT: IrType, loc: SrcLoc): IrStmt {
    return {
      kind: "varDecl",
      localId: "n.0",
      init: {
        kind: "arrIntrinsic",
        method: "length",
        receiver: { kind: "varRef", localId: "a.0", type: arrT, loc },
        args: [],
        type: F64,
        loc,
      },
      loc,
    };
  }

/** `a[i]` inside a HOF loop (locals a.0/i.0 by convention). */
  export function getElemExpr(arrT: IrType, elem: IrType, loc: SrcLoc): IrExpr {
    return {
      kind: "arrayGet",
      arr: { kind: "varRef", localId: "a.0", type: arrT, loc },
      index: { kind: "varRef", localId: "i.0", type: F64, loc },
      type: elem,
      loc,
    };
  }

/** The callback HOFs' per-index HasProperty test (forEach, map, filter,
   * some, every, flatMap, reduce, reduceRight — not the find family, which
   * reads every index): Node fixes the walk's length at entry but calls
   * the callback only for an index the array still has, so a callback
   * that shrinks its array (pop, shift, splice) is not called for the
   * indices it removed. A dense array has index i exactly while
   * i < its current length (holes are the hole fence's business — S119).
   * `absent` runs instead for a missing index. */
  export function presentAt(arrT: IrType, loc: SrcLoc, i: IrExpr, body: IrStmt[], absent: IrStmt[] | null = null): IrStmt {
    const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: { kind: "varRef", localId: "a.0", type: arrT, loc }, args: [], type: F64, loc };
    return { kind: "if", cond: { kind: "bin", op: "<", left: i, right: len, type: BOOL, loc }, then: body, else_: absent, loc };
  }

/** `for (i = 0; i < n; i++) { ...body }` over the conventional locals. */
  export function countedForLoop(loc: SrcLoc, body: IrStmt[]): IrStmt {
    const i: IrExpr = { kind: "varRef", localId: "i.0", type: F64, loc };
    return {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
      cond: {
        kind: "bin",
        op: "<",
        left: i,
        right: { kind: "varRef", localId: "n.0", type: F64, loc },
        type: BOOL,
        loc,
      },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
        loc,
      },
      body,
      loc,
    };
  }

/** `for (i = n - 1; i >= 0; i--) { ...body }` over the conventional locals
   * — countedForLoop walked backwards (the findLast pair's descending
   * index walk). */
  export function reverseCountedForLoop(loc: SrcLoc, body: IrStmt[]): IrStmt {
    const i: IrExpr = { kind: "varRef", localId: "i.0", type: F64, loc };
    const one: IrExpr = { kind: "numLit", value: 1, type: F64, loc };
    return {
      kind: "for",
      init: {
        kind: "varDecl",
        localId: "i.0",
        init: { kind: "bin", op: "-", left: { kind: "varRef", localId: "n.0", type: F64, loc }, right: one, type: F64, loc },
        loc,
      },
      cond: {
        kind: "bin",
        op: ">=",
        left: i,
        right: { kind: "numLit", value: 0, type: F64, loc },
        type: BOOL,
        loc,
      },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "-", left: i, right: one, type: F64, loc },
        loc,
      },
      body,
      loc,
    };
  }
