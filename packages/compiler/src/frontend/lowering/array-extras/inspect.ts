/* Printing a value that may carry named members (array-extras/): Node's
 * formatList puts the own non-index keys after the elements (and after
 * "... n more items"), as `key: value` entries of the same list, so the
 * one width and line-break rule lays out both. The printer of a core type
 * a pass found extras on (LowererMode.extrasLive) walks the table's own
 * keys into the frame after its elements (the enumerable string keys,
 * then the enumerable symbol keys, printed `Symbol(desc): value`); every
 * other printer is as it was. */
import { BOOL, DYN, F64, STRING, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

type Local = { id: string; name: string; type: IrType; mutable: boolean };

/** The extras entries of `v` (the printer's operand) for a printer over
 * `t`: the locals they need and the statements, or null when `t` carries
 * none. `entry` pushes one entry; `child` renders a dynamic value one
 * level down. */
export function extrasEntries(
  L: Lowerer,
  t: IrType,
  v: () => IrExpr,
  entry: (s: IrExpr, isNum: IrExpr) => IrStmt,
  child: (value: IrExpr) => IrExpr,
  loc: SrcLoc,
): { locals: Local[]; stmts: IrStmt[]; count: () => IrExpr } | null {
  if (!L.extrasLive.has(typeKey(t))) return null;
  const ref = (id: string, type: IrType): IrExpr => ({ kind: "varRef", localId: id, type, loc });
  const str = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const cat = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
  const locals: Local[] = [
    { id: "xt.0", name: "xt", type: { kind: "jsval" }, mutable: false },
    { id: "xd.0", name: "xd", type: DYN, mutable: false },
    { id: "xks.0", name: "xks", type: DYN, mutable: false },
    { id: "xn.0", name: "xn", type: F64, mutable: true },
    { id: "xi.0", name: "xi", type: F64, mutable: true },
    { id: "xp.0", name: "xp", type: DYN, mutable: false },
    { id: "xk.0", name: "xk", type: STRING, mutable: false },
  ];
  const xt = (): IrExpr => ref("xt.0", { kind: "jsval" });
  const xd = (): IrExpr => ref("xd.0", DYN);
  const xks = (): IrExpr => ref("xks.0", DYN);
  const xi = (): IrExpr => ref("xi.0", F64);
  const xk = (): IrExpr => ref("xk.0", STRING);
  const xp = (): IrExpr => ref("xp.0", DYN);
  const keyGet = (key: IrExpr, from: IrExpr): IrExpr => ({ kind: "dynKeyGet", key, value: from, type: DYN, loc });
  const stmts: IrStmt[] = [
    { kind: "varDecl", localId: "xt.0", init: { kind: "arrExtras", value: v(), type: { kind: "jsval" }, loc }, loc },
    { kind: "varDecl", localId: "xn.0", init: num(0), loc },
    {
      kind: "if",
      cond: { kind: "jsOp", op: "truthy", args: [xt()], type: BOOL, loc } as IrExpr,
      then: [
        { kind: "varDecl", localId: "xd.0", init: { kind: "dynFromJsval", value: xt(), type: DYN, loc }, loc },
        { kind: "varDecl", localId: "xks.0", init: { kind: "libCall", fn: "dyn.objEntriesSym", args: [xd()], type: DYN, loc }, loc },
        { kind: "assign", localId: "xn.0", value: { kind: "dynCheck", value: keyGet(str("length"), xks()), type: F64, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "xi.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: xi(), right: ref("xn.0", F64), type: BOOL, loc },
          update: { kind: "assign", localId: "xi.0", value: { kind: "bin", op: "+", left: xi(), right: num(1), type: F64, loc }, loc },
          body: [
            // the walk's [key, value] pair: a symbol's reserved key is
            // printed (insp.key), never read back through a keyed read
            { kind: "varDecl", localId: "xp.0", init: keyGet({ kind: "toString", operand: xi(), type: STRING, loc }, xks()), loc },
            { kind: "varDecl", localId: "xk.0", init: { kind: "dynCheck", value: keyGet(str("0"), xp()), type: STRING, loc }, loc },
            entry(
              cat(cat({ kind: "libCall", fn: "insp.key", args: [xk()], type: STRING, loc }, str(": ")), child(keyGet(str("1"), xp()))),
              { kind: "boolLit", value: false, type: BOOL, loc },
            ),
          ],
          loc,
        },
      ],
      else_: null,
      loc,
    },
  ];
  return { locals, stmts, count: () => ref("xn.0", F64) };
}

/** "v has no named member" (BOOL) for a printer over a core that may
 * carry them, or null: Node's empty-array shortcut (`[]`) needs both no
 * element and no named member (`[ k: 1 ]` otherwise). */
export function noExtras(L: Lowerer, t: IrType, v: IrExpr, loc: SrcLoc): IrExpr | null {
  if (!L.extrasLive.has(typeKey(t))) return null;
  const tbl: IrExpr = { kind: "arrExtras", value: v, type: { kind: "jsval" }, loc };
  const keys: IrExpr = { kind: "libCall", fn: "dyn.objEntriesSym", args: [{ kind: "dynFromJsval", value: tbl, type: DYN, loc }], type: DYN, loc };
  const len: IrExpr = {
    kind: "dynCheck",
    value: { kind: "dynKeyGet", key: { kind: "strLit", value: "length", type: STRING, loc }, value: keys, type: DYN, loc },
    type: F64,
    loc,
  };
  // objKeys over the undefined table would throw: the length is asked
  // only when the table exists.
  return {
    kind: "logical",
    op: "||",
    left: { kind: "unary", op: "!", operand: { kind: "jsOp", op: "truthy", args: [tbl], type: BOOL, loc } as IrExpr, type: BOOL, loc },
    right: { kind: "bin", op: "===", left: len, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc },
    type: BOOL,
    loc,
  };
}
