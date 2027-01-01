/* `Object.values(v)` and `Object.entries(v)` over a value that may carry
 * named members (array-extras/): Node's own enumerable string keys are the
 * indices ascending, then the named members in the order they were added,
 * so the answer is the elements (with their index keys, for entries), then
 * the table's enumerable members. One lifted function per core type and
 * result type builds it.
 *
 * The result's element type is the checker's (`E` for a ReadonlyArray<E>
 * interface or a plain array, the element union for a tuple). A named
 * member whose DECLARED type does not fit it refuses at build time (an
 * optional member's `undefined` aside); a
 * member the declaration does not know (one Object.defineProperty added
 * under a run-time key, or dynamic code through the value's view) is
 * checked when it is read here, as every static read of a named member is
 * (SEMANTICS.md S159), and stops by name if it does not fit. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, DYN, F64, JSVAL, STRING, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { markWritten } from "../../../ir/copied-keys.js";
import { newFnCtx } from "../fn-ctx.js";
import type { Lowerer } from "../lowerer.js";
import { crossesAsOwnView, ownViewExit } from "../ambient-own-view.js";
import { arrayIfaceOfType } from "./members.js";
import { extrasObject } from "./keys.js";
import { at, tableOf } from "./table.js";

const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const lt = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op: "<", left, right, type: BOOL, loc });
const inc = (id: string, loc: SrcLoc): IrStmt => ({
  kind: "assign",
  localId: id,
  value: { kind: "bin", op: "+", left: ref(id, F64, loc), right: num(1, loc), type: F64, loc },
  loc,
});

/** Does a value of static type `vt` fit the element type `elemT`? */
function fits(L: Lowerer, vt: IrType, elemT: IrType): boolean {
  if (typeKey(vt) === typeKey(elemT)) return true;
  if (elemT.kind !== "union") return false;
  if (vt.kind === "union") return (L.unions.get(vt.unionId)?.arms ?? []).every((a) => L.armTag(elemT.unionId, a) >= 0);
  return L.armTag(elemT.unionId, vt) >= 0;
}

/** Does every value a member declared `mt` can hold fit `elemT`? An
 * optional member's `undefined` is left to the read's own check: an absent
 * member is not listed, and one holding undefined stops by name there. */
function memberFits(L: Lowerer, mt: IrType, elemT: IrType): boolean {
  if (fits(L, mt, elemT)) return true;
  if (mt.kind !== "union") return false;
  return (L.unions.get(mt.unionId)?.arms ?? []).every((a) => a.kind === "undefinedT" || fits(L, a, elemT));
}

/** `value` (static type `vt`, which fits) as an `elemT`. */
function widen(L: Lowerer, value: IrExpr, vt: IrType, elemT: IrType): IrExpr {
  if (typeKey(vt) === typeKey(elemT)) return value;
  return L.coerceToExpected(value, elemT);
}

/** A jsval member value as an `elemT`, checked (extraGet's exit). */
function exitAs(L: Lowerer, raw: IrExpr, elemT: IrType): IrExpr {
  return crossesAsOwnView(L, elemT) ? ownViewExit(L, raw, elemT) : L.coerceToExpected(raw, elemT);
}

const helpersOf = new WeakMap<Lowerer, Map<string, string>>();

/** The Object.values / Object.entries hook (object-static-keys.ts, beside the
 * keys hook): null when `arg` cannot carry named members. */
export function lowerArrayExtrasValues(L: Lowerer, call: ts.CallExpression, member: string, arg: ts.Expression): IrExpr | null {
  if (member !== "values" && member !== "entries") return null;
  const v = extrasObject(L, arg, `Object.${member}`);
  if (v === null) return null;
  const loc = at(call);
  const resultT = L.irTypeOf(call);
  if (resultT.kind !== "array") L.badType(call, L.typeOf(call));
  let elemT: IrType = resultT.elem;
  let pairT: (IrType & { kind: "record" }) | null = null;
  if (member === "entries") {
    const pt = resultT.elem;
    const ps = pt.kind === "record" ? L.shapes.get(pt.shapeId) : undefined;
    if (pt.kind !== "record" || ps?.tuple !== true || ps.fields.length !== 2) return L.badType(call, L.typeOf(call));
    pairT = pt;
    elemT = ps.fields.find((f) => f.name === "1")!.type;
  }
  const what = `Object.${member} over an array with named members`;
  // The elements' static types, and the declared members' types.
  const coreT = v.type;
  const tuple = coreT.kind === "record" ? L.shapes.get(coreT.shapeId) : undefined;
  const elemTypes: IrType[] = coreT.kind === "array" ? [coreT.elem] : (tuple?.fields ?? []).map((f) => f.type);
  for (const et of elemTypes) {
    if (!fits(L, et, elemT)) L.unsupported("SC1090", call, `${what} whose element type '${L.fmt(et)}' does not fit the result's '${L.fmt(elemT)}'`);
  }
  const iface = arrayIfaceOfType(L, L.typeOf(arg));
  for (const [name, sym] of iface?.extras ?? []) {
    const mt = L.mapTypeOf(L.checker.getTypeOfSymbol(sym));
    if (mt === null || !memberFits(L, mt, elemT)) {
      L.unsupported("SC1090", call, `${what}: the member '${name}' is declared '${mt === null ? "?" : L.fmt(mt)}', which the result's element type '${L.fmt(elemT)}' does not hold`);
    }
  }
  let helpers = helpersOf.get(L);
  if (helpers === undefined) helpersOf.set(L, (helpers = new Map()));
  const hkey = `${member}:${typeKey(coreT)}:${typeKey(resultT)}`;
  let name = helpers.get(hkey);
  if (name === undefined) {
    name = `%xvals.${helpers.size}`;
    helpers.set(hkey, name);
    // The helper's own function context: the member exits declare their
    // hidden locals into it.
    L.fnStack.push(newFnCtx(false, null, null, resultT));
    try {
      L.liftedFns.push(valuesHelper(L, name, coreT, resultT, elemT, pairT, loc));
    } finally {
      L.fnStack.pop();
    }
  }
  return { kind: "call", callee: name, args: [v], type: resultT, loc };
}

/** The helper's function, built in its own (pushed) context. */
function valuesHelper(
  L: Lowerer,
  name: string,
  coreT: IrType,
  resultT: IrType,
  elemT: IrType,
  pairT: (IrType & { kind: "record" }) | null,
  loc: SrcLoc,
): IrFunction {
  const local = (n: string, t: IrType, mutable = false): string =>
    (mutable ? L.declareHiddenMutableLocal(n, t) : L.declareHiddenLocal(n, t)).id;
  const vId = local("v", coreT);
  const outId = local("out", resultT);
  const iId = local("i", F64, true);
  const tId = local("t", JSVAL);
  const nId = local("n", DYN);
  const jId = local("j", F64, true);
  const kId = local("k", STRING, true);
  const vRef = (): IrExpr => ref(vId, coreT, loc);
  const outRef = (): IrExpr => ref(outId, resultT, loc);
  const push = (key: IrExpr, value: IrExpr): IrStmt => {
    const pushed: IrExpr = pairT === null
      ? value
      : { kind: "recordLit", fields: [{ name: "0", value: key }, { name: "1", value: markWritten(value) }], type: pairT, loc };
    return { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: outRef(), args: [pushed], type: F64, loc }, loc };
  };
  const idxStr = (i: IrExpr): IrExpr => ({ kind: "toString", operand: i, type: STRING, loc }) as IrExpr;
  const elems: IrStmt[] = [];
  if (coreT.kind === "array") {
    const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: vRef(), args: [], type: F64, loc };
    const elem: IrExpr = { kind: "arrayGet", arr: vRef(), index: ref(iId, F64, loc), type: coreT.elem, loc };
    elems.push(
      { kind: "varDecl", localId: iId, init: num(0, loc), loc },
      { kind: "while", cond: lt(ref(iId, F64, loc), len, loc), body: [push(idxStr(ref(iId, F64, loc)), widen(L, elem, coreT.elem, elemT)), inc(iId, loc)], loc },
    );
  } else if (coreT.kind === "record") {
    for (const f of L.shapes.get(coreT.shapeId)?.fields ?? []) {
      const get: IrExpr = { kind: "recordGet", obj: vRef(), shapeId: coreT.shapeId, field: f.name, type: f.type, loc };
      elems.push(push({ kind: "strLit", value: f.name, type: STRING, loc }, widen(L, get, f.type, elemT)));
    }
  }
  const tRef = (): IrExpr => ref(tId, JSVAL, loc);
  const nRef = (): IrExpr => ref(nId, DYN, loc);
  const keyAt: IrExpr = {
    kind: "dynCheck",
    value: { kind: "dynKeyGet", key: idxStr(ref(jId, F64, loc)), value: nRef(), type: DYN, loc },
    type: STRING,
    loc,
  } as IrExpr;
  const namesLen: IrExpr = {
    kind: "dynCheck",
    value: { kind: "dynKeyGet", key: { kind: "strLit", value: "length", type: STRING, loc }, value: nRef(), type: DYN, loc },
    type: F64,
    loc,
  } as IrExpr;
  const raw: IrExpr = {
    kind: "jsOp",
    op: "getIdx",
    args: [tRef(), { kind: "jsMarshal", value: ref(kId, STRING, loc), type: JSVAL, loc } as IrExpr],
    type: JSVAL,
    loc,
  } as IrExpr;
  const memberValue = exitAs(L, raw, elemT);
  const body: IrStmt[] = [
    { kind: "varDecl", localId: outId, init: { kind: "arrayLit", elems: [], type: resultT, loc }, loc },
    ...elems,
    { kind: "varDecl", localId: tId, init: tableOf(vRef(), loc), loc },
    {
      kind: "if",
      cond: { kind: "jsOp", op: "truthy", args: [tRef()], type: BOOL, loc } as IrExpr,
      then: [
        {
          kind: "varDecl",
          localId: nId,
          init: { kind: "libCall", fn: "dyn.objKeys", args: [{ kind: "dynFromJsval", value: tRef(), type: DYN, loc }], type: DYN, loc },
          loc,
        },
        { kind: "varDecl", localId: jId, init: num(0, loc), loc },
        { kind: "varDecl", localId: kId, init: { kind: "strLit", value: "", type: STRING, loc }, loc },
        {
          kind: "while",
          cond: lt(ref(jId, F64, loc), namesLen, loc),
          body: [{ kind: "assign", localId: kId, value: keyAt, loc }, push(ref(kId, STRING, loc), memberValue), inc(jId, loc)],
          loc,
        },
      ],
      else_: null,
      loc,
    },
    { kind: "return", value: outRef(), loc },
  ];
  return { name, params: [{ localId: vId, name: "v", type: coreT }], returnType: resultT, locals: L.ctx.locals, body, loc };
}
