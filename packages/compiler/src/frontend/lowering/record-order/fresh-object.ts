/* A fresh dynamic object whose keys take an order vector's order: what a
 * spread literal becomes where it crosses into an `any` slot and only the
 * run knows its keys (GH #633). */
import type { Lowerer } from "../lowerer.js";
import { F64, JSVAL, STRING, type IrExpr, type IrRecordShape, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { NUMS, arrLen, assign, at, bin, decl, num, ref, ret, whileLoop } from "./ir.js";
import { dispatch } from "./key-walk.js";
import { lift, orderFields } from "./shape.js";

/** `%ordobj.<n>(order, v0, v1, ...) -> jsval`: a new object holding the
 * fields `order` names, created in its order, each with its value of
 * `values` (by field name; a field without one holds undefined). Nothing
 * else holds the object, and it keeps no type of its own. */
export function freshObjectInOrder(L: Lowerer, shape: IrRecordShape, order: IrExpr, values: ReadonlyMap<string, IrExpr>, loc: SrcLoc): IrExpr {
  const fields = orderFields(shape);
  const js = (op: "objLit" | "objSpread" | "undefLit", args: IrExpr[]): IrExpr => ({ kind: "jsOp", op, args, type: JSVAL, loc });
  const params: { id: string; type: IrType }[] = [{ id: "ks.0", type: NUMS }, ...fields.map((_, i) => ({ id: `v${i}.0`, type: JSVAL }))];
  const helper = lift(L, `ord.obj:${shape.id}`, params, [{ id: "out.0", type: JSVAL }, { id: "k.0", type: F64 }, { id: "f.0", type: F64 }], JSVAL, loc, () => {
    const ks = ref("ks.0", NUMS, loc);
    const out = ref("out.0", JSVAL, loc);
    const k = ref("k.0", F64, loc);
    const f = ref("f.0", F64, loc);
    const put = (i: number): IrExpr =>
      js("objSpread", [out, js("objLit", [{ kind: "jsMarshal", value: { kind: "strLit", value: fields[i]!.name, type: STRING, loc }, type: JSVAL, loc }, ref(`v${i}.0`, JSVAL, loc)])]);
    return [
      decl("out.0", js("objLit", []), loc),
      decl("k.0", num(fields.length, loc), loc),
      whileLoop(bin("<", k, arrLen(ks, loc), loc), [
        assign("f.0", at(ks, k, loc), loc),
        assign("k.0", bin("+", k, num(1, loc), loc), loc),
        ...dispatch(f, fields.length, (i) => [assign("out.0", put(i), loc)], loc),
      ], loc),
      ret(out, loc),
    ];
  }, "%ordobj");
  return { kind: "call", callee: helper, args: [order, ...fields.map((f) => values.get(f.name) ?? js("undefLit", []))], type: JSVAL, loc };
}
