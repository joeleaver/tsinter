/* Own enumerable keys of an array-extending interface's value: Node's
 * order is the integer indices ascending, then the named members in the
 * order they were added (the table's own key order). `Object.keys(v)`
 * answers them as a fresh string array; `for (k in v)` walks the same
 * snapshot, re-checking each index against the live length so an element
 * popped before its turn is skipped (Node's HasProperty, as for-in over a
 * plain array does: stmts/for-in.ts). A named member cannot be deleted
 * (`delete` on one is not lowered), so it needs no re-check. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, DYN, F64, STRING, arrayOf, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { alreadyMapped } from "../../types/remembered-types.js";
import type { Lowerer } from "../lowerer.js";
import { tupleArity } from "../tuple-length.js";
import { holeFencedArray } from "../exprs/holes.js";
import { presentObject } from "../exprs/present.js";
import { emptyArrayOf, undefElse } from "../exprs/undef-values.js";
import { arrayIfaceOfType } from "./members.js";
import { at, bindLocal, coreValue, tableOf } from "./table.js";

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const lt = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op: "<", left, right, type: BOOL, loc });
const inc = (id: string, loc: SrcLoc): IrStmt => ({
  kind: "assign",
  localId: id,
  value: { kind: "bin", op: "+", left: ref(id, F64, loc), right: num(1, loc), type: F64, loc },
  loc,
});

/** The element count of the core value `v` (a local reference). */
function lengthOf(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr {
  if (v.type.kind === "array") return { kind: "arrIntrinsic", method: "length", receiver: v, args: [], type: F64, loc };
  if (v.type.kind !== "record") throw new Error("lowerer bug: array-extras keys over a non-core value");
  const shape = L.shapes.get(v.type.shapeId);
  if (shape === undefined) throw new Error(`lowerer bug: unknown shape ${v.type.shapeId}`);
  return tupleArity(L, v, loc);
}

const keysHelpers = new WeakMap<Lowerer, Map<string, string>>();

/** `%xkeys.N(v)`: the keys array of a core value, one interned lifted
 * function per core type (the loops are statements, which an expression
 * cannot hold). */
function keysOf(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr {
  const keysT = arrayOf(STRING);
  const coreT = v.type;
  let helpers = keysHelpers.get(L);
  if (helpers === undefined) keysHelpers.set(L, (helpers = new Map()));
  const key = typeKey(coreT);
  let name = helpers.get(key);
  if (name === undefined) {
    name = `%xkeys.${helpers.size}`;
    helpers.set(key, name);
    const JSV: IrType = { kind: "jsval" };
    const vRef = (): IrExpr => ref("v.0", coreT, loc);
    const outRef = (): IrExpr => ref("out.0", keysT, loc);
    const push = (value: IrExpr): IrStmt => ({
      kind: "exprStmt",
      expr: { kind: "arrIntrinsic", method: "push", receiver: outRef(), args: [value], type: F64, loc },
      loc,
    });
    const namesLen: IrExpr = {
      kind: "dynCheck",
      value: { kind: "dynKeyGet", key: { kind: "strLit", value: "length", type: STRING, loc }, value: ref("n.0", DYN, loc), type: DYN, loc },
      type: F64,
      loc,
    };
    const name_: IrExpr = {
      kind: "dynCheck",
      value: { kind: "dynKeyGet", key: { kind: "toString", operand: ref("j.0", F64, loc), type: STRING, loc }, value: ref("n.0", DYN, loc), type: DYN, loc },
      type: STRING,
      loc,
    } as IrExpr;
    L.liftedFns.push({
      name,
      params: [{ localId: "v.0", name: "v", type: coreT }],
      returnType: keysT,
      locals: [
        { id: "v.0", name: "v", type: coreT, mutable: false },
        { id: "out.0", name: "out", type: keysT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "t.0", name: "t", type: JSV, mutable: false },
        { id: "n.0", name: "n", type: DYN, mutable: false },
        { id: "j.0", name: "j", type: F64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: keysT, loc }, loc },
        { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
        {
          kind: "while",
          cond: lt(ref("i.0", F64, loc), lengthOf(L, vRef(), loc), loc),
          body: [push({ kind: "toString", operand: ref("i.0", F64, loc), type: STRING, loc } as IrExpr), inc("i.0", loc)],
          loc,
        },
        { kind: "varDecl", localId: "t.0", init: tableOf(vRef(), loc), loc },
        {
          kind: "if",
          cond: { kind: "jsOp", op: "truthy", args: [ref("t.0", JSV, loc)], type: BOOL, loc } as IrExpr,
          then: [
            {
              kind: "varDecl",
              localId: "n.0",
              init: { kind: "libCall", fn: "dyn.objKeys", args: [{ kind: "dynFromJsval", value: ref("t.0", JSV, loc), type: DYN, loc }], type: DYN, loc },
              loc,
            },
            { kind: "varDecl", localId: "j.0", init: num(0, loc), loc },
            { kind: "while", cond: lt(ref("j.0", F64, loc), namesLen, loc), body: [push(name_), inc("j.0", loc)], loc },
          ],
          else_: null,
          loc,
        },
        { kind: "return", value: outRef(), loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [v], type: keysT, loc };
}

/** The lowered receiver when `node` may hold named members: an
 * array-extending interface's value, or a value of a core that some
 * interface's values share (LowererMode.extrasLive: a plain `number[]` or
 * tuple binding can hold the same value), else null. The value may be
 * missing. */
function extrasReceiver(L: Lowerer, node: ts.Expression): IrExpr | null {
  if (!L.sharedDynamic) return null;
  const tsT = L.typeOf(node);
  if (arrayIfaceOfType(L, tsT) === null) {
    const t = L.extrasLive.mapped(() => alreadyMapped(tsT, L.typeCtx), () => L.mapTypeOf(tsT));
    if (t === null || !L.extrasLive.has(t)) return null;
  }
  const v = L.lowerExpr(node);
  return coreValue(L, v) ? v : null;
}

/** The receiver as Object.keys, values and entries read it: a missing one
 * throws. Every walk of the elements skips holes in Node, and this tier
 * stores a hole as the element's undefined, so an array passes through the
 * hole fence (SEMANTICS.md S119) under `what`: once the program has made a
 * hole and the array holds an undefined element, the walk stops by name
 * instead of listing it. */
export function extrasObject(L: Lowerer, node: ts.Expression, what: string): IrExpr | null {
  const v = extrasReceiver(L, node);
  return v === null ? null : holeFencedArray(L, presentObject(L, v), what, at(node));
}

/** `Object.keys(v)` over an array-extending interface's value. */
export function lowerArrayExtrasKeys(L: Lowerer, arg: ts.Expression): IrExpr | null {
  const v = extrasObject(L, arg, "Object.keys");
  if (v === null) return null;
  const loc = at(arg);
  return keysOf(L, v, loc);
}

/** `for (k in v)` over an array-extending interface's value: the
 * receiver's binding, the key snapshot, and the per-visit re-check. */
export function arrayExtrasForIn(
  L: Lowerer,
  stmt: ts.ForInStatement,
): { decl: IrStmt; keys: IrExpr; guard: ((k: IrExpr) => IrExpr) | undefined } | null {
  const v = extrasReceiver(L, stmt.expression);
  if (v === null) return null;
  const loc = at(stmt);
  const [decl, get] = bindLocal(L, v, "%xkv");
  // (a missing receiver has no keys)
  const keys = undefElse(L, get(), loc, emptyArrayOf(loc), (read) => keysOf(L, holeFencedArray(L, read, "for-in", at(stmt.expression)), loc));
  if (get().type.kind !== "array") return { decl, keys, guard: undefined };
  // an index at or past the live length was popped: skipped. A named
  // member parses to NaN, which is never >= the length.
  const guard = (k: IrExpr): IrExpr => ({
    kind: "unary",
    op: "!",
    operand: {
      kind: "bin",
      op: ">=",
      left: { kind: "libCall", fn: "num.parseFloat", args: [k], type: F64, loc },
      right: lengthOf(L, get(), loc),
      type: BOOL,
      loc,
    },
    type: BOOL,
    loc,
  } as IrExpr);
  return { decl, keys, guard };
}
