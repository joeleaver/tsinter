/* Live views (SEMANTICS.md S115) over a prototype literal's records
 * (S161). The view answers the record's own keys as it always did; the
 * methods live on the literal, which dynamic code never holds:
 *
 *   - reading one through the view (to call it, or as a value) stops by
 *     name (the getter's fences);
 *   - `in` and for-in see them, as Node's prototype walk does: the view's
 *     inh() accessor (VIEW_F5) lists them when the record's prototype is
 *     the literal, in the literal's own order. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, JSVAL, STRING, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { protoIndex, protoRecordType } from "./methods.js";

/** For the view getter of record shape `shapeId` (key `k`, record `x`):
 * one fence per method of each prototype literal whose records have that
 * shape, taken when the key names it and the record's prototype is that
 * literal. */
export function protoMethodReadFences(L: Lowerer, shapeId: string, k: IrExpr, x: IrExpr, loc: SrcLoc): IrStmt[] {
  const out: IrStmt[] = [];
  for (const lit of protoIndex(L)?.all ?? []) {
    if (protoRecordType(L, lit)?.shapeId !== shapeId) continue;
    for (const name of lit.methods.keys()) {
      out.push({
        kind: "if",
        cond: {
          kind: "logical",
          op: "&&",
          left: { kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: name, type: { kind: "string" }, loc }, type: BOOL, loc },
          right: { kind: "recordProto", value: x, proto: lit.id, type: BOOL, loc },
          type: BOOL,
          loc,
        },
        then: [{
          kind: "runtimeFence",
          code: "SC1090",
          message: `Dynamic code reading the prototype-literal method '${lit.iface.name}.${name}' through a value shared from typed code is not supported yet (SEMANTICS.md S161) [SC1090 at a read from dynamic code]`,
          loc,
        }],
        else_: null,
        loc,
      });
    }
  }
  return out;
}

/** The body of the view getter inh() of record shape `shapeId` (record
 * `x`): a JS array of its prototype literal's method names when x's
 * prototype is that literal, else empty; null when no prototype literal's
 * records have that shape (the view gets no VIEW_F5 accessor). */
export function protoInheritedKeysBody(L: Lowerer, shapeId: string, x: IrExpr, loc: SrcLoc): IrStmt[] | null {
  const lits = (protoIndex(L)?.all ?? []).filter((lit) => protoRecordType(L, lit)?.shapeId === shapeId);
  if (lits.length === 0) return null;
  const o: IrExpr = { kind: "varRef", localId: "o.0", type: JSVAL, loc };
  const body: IrStmt[] = [{ kind: "varDecl", localId: "o.0", init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc }];
  for (const lit of lits) {
    body.push({
      kind: "if",
      cond: { kind: "recordProto", value: x, proto: lit.id, type: BOOL, loc },
      then: [...lit.methods.keys()].map((name): IrStmt => ({
        kind: "exprStmt",
        expr: {
          kind: "jsOp",
          op: "callMethod",
          name: "push",
          args: [o, { kind: "jsMarshal", value: { kind: "strLit", value: name, type: STRING, loc }, type: JSVAL, loc }],
          type: JSVAL,
          loc,
        },
        loc,
      })),
      else_: null,
      loc,
    });
  }
  body.push({ kind: "return", value: o, loc });
  return body;
}
