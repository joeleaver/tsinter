/* The body of deepEqHelper's walk over two Maps (lower-assert-deep.ts):
 * equal sizes, and every key of one in the other with a deep-equal value. */
import { BOOL, F64, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";

/** `leads` is the side whose entries are gone through; the other's are
 * looked up. `equal` compares a value of `a` with one of `b`. */
export function mapEqualBody(
  L: Lowerer,
  t: IrType & { kind: "map" },
  leads: "a" | "b",
  equal: (x: IrExpr, y: IrExpr) => IrExpr,
  loc: SrcLoc,
): { locals: { id: string; name: string; type: IrType; mutable: boolean }[]; body: IrStmt[] } {
  const follows = leads === "a" ? "b" : "a";
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const lead = (): IrExpr => ref(`${leads}.0`, t);
  const other = (): IrExpr => ref(`${follows}.0`, t);
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const bool = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const not = (operand: IrExpr): IrExpr => ({ kind: "unary", op: "!", operand, type: BOOL, loc });
  const bailIf = (cond: IrExpr): IrStmt => ({ kind: "if", cond, then: [{ kind: "return", value: bool(false), loc }], else_: null, loc });
  const mi = (method: "size" | "iterCount" | "iterLive" | "iterKey" | "iterValue" | "has" | "get", receiver: IrExpr, args: IrExpr[], type: IrType): IrExpr => ({ kind: "mapIntrinsic", method, receiver, args, type, loc });
  const valueT = t.value;
  const hasUndefArm =
    valueT.kind === "union" &&
    (L.unions.get(valueT.unionId)?.arms.some((arm) => arm.kind === "undefinedT") ?? false);
  const getT = hasUndefArm ? valueT : L.withUndefinedArm(valueT);
  const i = (): IrExpr => ref("i.0", F64);
  const k = (): IrExpr => ref("k.0", t.key);
  const leadValue = ref(`${leads}v.0`, valueT);
  // The other side's value: get() answers `V | undefined`; has() already
  // proved presence, so a plain V narrows through the value arm.
  const otherValue: IrExpr =
    getT === valueT
      ? ref(`${follows}v.0`, getT)
      : {
          kind: "unionNarrow",
          unionId: (getT as IrType & { kind: "union" }).unionId,
          tag: L.armTag((getT as IrType & { kind: "union" }).unionId, valueT),
          value: ref(`${follows}v.0`, getT),
          type: valueT,
          loc,
        };
  return {
    locals: [
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "k.0", name: "k", type: t.key, mutable: false },
      { id: `${leads}v.0`, name: `${leads}v`, type: valueT, mutable: false },
      { id: `${follows}v.0`, name: `${follows}v`, type: getT, mutable: false },
    ],
    body: [
      bailIf({ kind: "bin", op: "!==", left: mi("size", ref("a.0", t), [], F64), right: mi("size", ref("b.0", t), [], F64), type: BOOL, loc }),
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: { kind: "bin", op: "<", left: i(), right: mi("iterCount", lead(), [], F64), type: BOOL, loc },
        update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i(), right: num(1), type: F64, loc }, loc },
        body: [
          { kind: "if", cond: not(mi("iterLive", lead(), [i()], BOOL)), then: [{ kind: "continue", loc }], else_: null, loc },
          { kind: "varDecl", localId: "k.0", init: mi("iterKey", lead(), [i()], t.key), loc },
          bailIf(not(mi("has", other(), [k()], BOOL))),
          { kind: "varDecl", localId: `${leads}v.0`, init: mi("iterValue", lead(), [i()], valueT), loc },
          { kind: "varDecl", localId: `${follows}v.0`, init: mi("get", other(), [k()], getT), loc },
          bailIf(not(leads === "a" ? equal(leadValue, otherValue) : equal(otherValue, leadValue))),
        ],
        loc,
      },
      { kind: "return", value: bool(true), loc },
    ],
  };
}
