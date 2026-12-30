/* indexOf / includes over a union-element array: an interned search loop
 * that compares with the IR's Node-exact union `===` (unionEq). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, SrcLoc, typeKey } from "../../../ir/nodes.js";
import { holeFencedCall } from "../exprs/holes.js";
import { lowerDynNeedleSearch } from "./dyn-needle-search.js";
import { countedForLoop, getElemExpr, readLenStmt } from "./loop-builders.js";

type UnionT = IrType & { kind: "union" };

/** `a.indexOf(x)` / `a.includes(x)` where `a`'s element is a union. The
 * needle coerces into the element union (a plain arm value wraps, which
 * keeps payload identity), and each element compares by unionEq: f64 arms
 * by value (+0 === -0), strings by bytes, ref arms by identity, different
 * tags never equal. indexOf is strict equality, so NaN is never found;
 * includes is SameValueZero, so a NaN needle finds a NaN element. A union
 * with an arm that has no static equality (dyn, caught, jsval) refuses by
 * name, as `===` on it does. Holes (S119) are fenced: Node's indexOf skips
 * them and includes reads them as undefined, and this tier cannot tell a
 * hole from its slot's undefined. A dynamic needle is told apart by kind
 * first (dyn-needle-search.ts), the only one a `fromIndex` comes with: the
 * method arity fence refuses any other (SC2020). */
export function lowerUnionSearch(L: Lowerer, call: ts.CallExpression, name: "indexOf" | "includes", receiver: IrExpr, elem: UnionT, loc: SrcLoc): IrExpr {
  if (!L.eqComparableUnion(elem.unionId)) {
    L.unsupported(
      "SC1090",
      call,
      `'.${name}()' on an array of '${L.fmt(elem)}' (an arm without static equality — narrow the elements first)`,
    );
  }
  const argNode = call.arguments[0]!;
  const raw = L.lowerExpr(argNode);
  const dynamic = lowerDynNeedleSearch(L, call, name, receiver, elem, raw, (a, x, missing) => search(L, name, a, elem, x, name === "indexOf" && missing, loc), loc);
  if (dynamic !== null) return dynamic;
  const needle = L.coerceInto(argNode, raw, elem);
  if (needle.type.kind !== "union" || needle.type.unionId !== elem.unionId) L.badType(argNode, L.typeOf(argNode));
  return search(L, name, receiver, elem, needle, true, loc);
}

/** The search itself; `fenced`: a hole could change its answer. */
function search(L: Lowerer, name: "indexOf" | "includes", receiver: IrExpr, elem: UnionT, needle: IrExpr, fenced: boolean, loc: SrcLoc): IrExpr {
  const helper = unionSearchHelper(L, name, elem, receiver.type, loc);
  const result: IrExpr = { kind: "call", callee: helper, args: [receiver, needle], type: name === "indexOf" ? F64 : BOOL, loc };
  return !fenced ? result : holeFencedCall(L, result, `Array.prototype.${name}`, loc);
}

/** The interned loop:
 *
 *   indexOf:  n = a.length; for (i = 0; i < n; i++) if (a[i] === x) return i; return -1;
 *   includes: nan = x !== x; n = a.length;
 *             for (i = 0; i < n; i++) { v = a[i]; if (v === x || (nan && v !== v)) return true; }
 *             return false;
 *
 * A value is `!==` itself only when it is NaN, so `nan && v !== v` is
 * SameValueZero's one difference from `===`. */
function unionSearchHelper(L: Lowerer, name: "indexOf" | "includes", elem: UnionT, arrT: IrType, loc: SrcLoc): string {
  const key = `union-${name}:${typeKey(elem)}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const fn = `%arr.${name}.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, fn);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const eq = (left: IrExpr, right: IrExpr, negated: boolean): IrExpr => ({
    kind: "unionEq",
    unionId: elem.unionId,
    negated,
    sameValue: false,
    left,
    right,
    type: BOOL,
    loc,
  });
  const x = ref("x.0", elem);
  const v = ref("v.0", elem);
  const isIndexOf = name === "indexOf";
  const found: IrExpr = isIndexOf ? ref("i.0", F64) : { kind: "boolLit", value: true, type: BOOL, loc };
  const missing: IrExpr = isIndexOf ? { kind: "numLit", value: -1, type: F64, loc } : { kind: "boolLit", value: false, type: BOOL, loc };
  const hit: IrExpr = isIndexOf
    ? eq(v, x, false)
    : {
        kind: "logical",
        op: "||",
        left: eq(v, x, false),
        right: { kind: "logical", op: "&&", left: ref("nan.0", BOOL), right: eq(v, v, true), type: BOOL, loc },
        type: BOOL,
        loc,
      };
  const body: IrStmt[] = [
    ...(isIndexOf ? [] : [{ kind: "varDecl", localId: "nan.0", init: eq(x, x, true), loc } as IrStmt]),
    readLenStmt(arrT, loc),
    countedForLoop(loc, [
      { kind: "varDecl", localId: "v.0", init: getElemExpr(arrT, elem, loc), loc },
      { kind: "if", cond: hit, then: [{ kind: "return", value: found, loc }], else_: null, loc },
    ]),
    { kind: "return", value: missing, loc },
  ];
  L.liftedFns.push({
    name: fn,
    params: [
      { localId: "a.0", name: "a", type: arrT },
      { localId: "x.0", name: "x", type: elem },
    ],
    returnType: isIndexOf ? F64 : BOOL,
    locals: [
      { id: "a.0", name: "a", type: arrT, mutable: false },
      { id: "x.0", name: "x", type: elem, mutable: false },
      ...(isIndexOf ? [] : [{ id: "nan.0", name: "nan", type: BOOL, mutable: false }]),
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "v.0", name: "v", type: elem, mutable: false },
    ],
    body,
    loc,
  });
  return fn;
}
