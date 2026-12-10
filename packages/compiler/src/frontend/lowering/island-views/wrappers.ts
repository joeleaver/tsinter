/* Island forms built around a typed value rather than over it: the
 * wrapper handing the island a compiled function's typed-composite
 * result as its VIEW, and a fresh typed array's shallow island copy. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, JSVAL, typeKey, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { num, ref } from "./shared.js";

/** The interned wrapper factory for a compiled function of type `ft`
 * (typed-composite result) crossing into the island:
 * `%viewret.<n>(f: ft): jsval` hands the island a host function calling
 * `f` and answering its result's VIEW — shared, as in Node. */
export function viewResultFactory(L: Lowerer, ft: IrType & { kind: "func" }, loc: SrcLoc, shallow = false): string {
  const key = `${shallow ? "viewretsh" : "viewret"}:${typeKey(ft)}`;
  const hit = L.jsinHelpers.get(key);
  if (hit) return hit;
  const name = `%viewret.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  const f = (): IrExpr => ref("f.0", ft, loc);
  const capLocal = { id: "f.0", name: "f", type: ft as IrType, mutable: false, boxed: true as const };
  const params = ft.params.map((t, i) => ({ localId: `p.${i}`, name: `p${i}`, type: t }));
  const implT: IrType = { kind: "func", params: ft.params, ret: JSVAL };
  L.liftedFns.push({
    name: `${name}.call`,
    params,
    returnType: JSVAL,
    captures: [{ localId: "f.0", name: "f", type: ft }],
    locals: [capLocal, ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true }))],
    body: [{
      kind: "return",
      value: (shallow && ft.ret.kind === "array" ? shallowArrayLift : (e: IrExpr, l: SrcLoc) => L.jsvalLiftExpr(e, l))(
        { kind: "callValue", callee: f(), args: params.map((p) => ref(p.localId, p.type, loc)), type: ft.ret, loc },
        loc,
        L,
      ),
      loc,
    }],
    loc,
  });
  // The wrapper forwards its arguments to `f`, whose parameters were
  // checked where `f` crossed: its own marshal needs no second check.
  const marshal: IrExpr = { kind: "jsMarshal", value: { kind: "closure", fnName: `${name}.call`, captures: ["f.0"], type: implT, loc }, type: JSVAL, loc };
  L.checkedHostMarshals.add(marshal);
  L.liftedFns.push({
    name,
    params: [{ localId: "f.0", name: "f", type: ft }],
    returnType: JSVAL,
    locals: [capLocal],
    body: [{ kind: "return", value: marshal, loc }],
    loc,
  });
  return name;
}

/** A FRESH typed array's island form: a fresh island array of its
 * elements' lifts (views for typed composites) — the container is not
 * shared with anything, the elements are. */
function shallowArrayLift(e: IrExpr, loc: SrcLoc, L?: Lowerer): IrExpr {
  const l = L!;
  if (e.type.kind !== "array") return l.jsvalLiftExpr(e, loc);
  const key = `shallow:${typeKey(e.type)}`;
  let name = l.jsinHelpers.get(key);
  if (!name) {
    name = `%shallow.${l.jsinHelpers.size}`;
    l.jsinHelpers.set(key, name);
    const at = e.type;
    const x = (): IrExpr => ref("x.0", at, loc);
    const o = (): IrExpr => ref("o.0", JSVAL, loc);
    const j = (): IrExpr => ref("j.0", F64, loc);
    l.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: at }],
      returnType: JSVAL,
      locals: [
        { id: "x.0", name: "x", type: at, mutable: false },
        { id: "o.0", name: "o", type: JSVAL, mutable: true },
        { id: "j.0", name: "j", type: F64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "o.0", init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "j.0", init: num(0, loc), loc },
          cond: { kind: "bin", op: "<", left: j(), right: { kind: "arrIntrinsic", method: "length", receiver: x(), args: [], type: F64, loc }, type: BOOL, loc },
          update: { kind: "assign", localId: "j.0", value: { kind: "bin", op: "+", left: j(), right: num(1, loc), type: F64, loc }, loc },
          body: [{
            kind: "exprStmt",
            expr: {
              kind: "jsOp", op: "callMethod", name: "push",
              args: [o(), l.jsvalLiftExpr({ kind: "arrayGet", arr: x(), index: j(), type: at.elem, loc }, loc)],
              type: JSVAL, loc,
            },
            loc,
          }],
          loc,
        },
        { kind: "return", value: o(), loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [e], type: JSVAL, loc };
}
