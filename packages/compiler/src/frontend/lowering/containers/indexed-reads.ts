/* Indexed element reads: --npm-static's out-of-bounds-safe `xs[i]`, and
 * `Array.prototype.at`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, SrcLoc, UNDEFINED_T, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { readLenStmt } from "./loop-builders.js";

/** The OOB-SAFE indexed read for --npm-static package files: `xs[i]`
   * answers the interned `elem | undefined` union — the element when `i`
   * is an integer in [0, len), JS's property-miss undefined otherwise —
   * instead of the trap divergence 4 documents for program code.
   * Package JS is inference-typed, guard-style code (`registeredArguments
   * .slice(-1)[0]`, commander's last-element probe), and the trap would
   * fire on working Node idioms; program files keep the documented trap
   * (their annotations can prove bounds). Null when the element is
   * union-typed (the re-tag has no story here) — the caller keeps the
   * ordinary read. */
  export function lowerNpmStaticSafeIndexRead(
    L: Lowerer,
    arr: IrExpr & { type: { kind: "array" } },
    index: IrExpr,
    loc: SrcLoc,
  ): IrExpr | null {
    const elem = (arr.type as IrType & { kind: "array" }).elem;
    if (elem.kind === "union" || elem.kind === "void" || elem.kind === "dyn") return null;
    const resultT = L.withUndefinedArm(elem);
    if (resultT.kind !== "union") return null;
    const undefTag = L.armTag(resultT.unionId, UNDEFINED_T);
    const foundTag = L.armTag(resultT.unionId, elem);
    if (undefTag < 0 || foundTag < 0) return null;
    const arrT = arr.type;
    const key = `idxOr:${typeKey(elem)}`;
    let name = L.arrHofHelpers.get(key);
    if (!name) {
      name = `%arr.idxOr.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, name);
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const i = ref("i.0", F64);
      const n = ref("n.0", F64);
      const v = ref("v.0", elem);
      const lt = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "bin", op: "<", left: l, right: r, type: BOOL, loc });
      const miss: IrExpr = {
        kind: "unionWrap",
        unionId: resultT.unionId,
        tag: undefTag,
        value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
        type: resultT,
        loc,
      };
      const body: IrStmt[] = [
        readLenStmt(arrT, loc),
        { kind: "if", cond: lt(i, num(0)), then: [{ kind: "return", value: miss, loc }], else_: null, loc },
        { kind: "if", cond: { kind: "bin", op: ">=", left: i, right: n, type: BOOL, loc }, then: [{ kind: "return", value: miss, loc }], else_: null, loc },
        // A fractional index is a property miss too (floor(i) < i exactly
        // when i has a fraction; negatives already returned above).
        {
          kind: "if",
          cond: lt({ kind: "libCall", fn: "math.floor", args: [i], type: F64, loc }, i),
          then: [{ kind: "return", value: miss, loc }],
          else_: null,
          loc,
        },
        { kind: "varDecl", localId: "v.0", init: { kind: "arrayGet", arr: ref("a.0", arrT), index: i, type: elem, loc }, loc },
        {
          kind: "return",
          value: { kind: "unionWrap", unionId: resultT.unionId, tag: foundTag, value: v, type: resultT, loc },
          loc,
        },
      ];
      L.liftedFns.push({
        name,
        params: [
          { localId: "a.0", name: "a", type: arrT },
          { localId: "i.0", name: "i", type: F64 },
        ],
        returnType: resultT,
        locals: [
          { id: "a.0", name: "a", type: arrT, mutable: true },
          { id: "i.0", name: "i", type: F64, mutable: true },
          { id: "n.0", name: "n", type: F64, mutable: false },
          { id: "v.0", name: "v", type: elem, mutable: false },
        ],
        body,
        loc,
      });
    }
    return { kind: "call", callee: name, args: [arr, index], type: resultT, loc };
  }

/** `a.at(i)` — the es2022 relative-index read. Desugars to an interned
   * helper over existing IR nodes, ToIntegerOrInfinity-exact: the index
   * truncates toward zero (floor for non-negatives, mirrored floor for
   * negatives, NaN → 0), negatives wrap by the length once, and anything
   * still outside [0, n) answers the undefined arm — never a bounds throw.
   * The result is the checker's own `T | undefined` union, the find
   * machinery's wrap rules (an undefined-armed element type passes
   * through). */
  export function lowerArrayAtCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    elem: IrType,): IrExpr {
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    const index = L.lowerExprExpecting(call.arguments[0]!, F64);
    const resultT = L.irTypeOf(call);
    if (resultT.kind !== "union") L.badType(call, L.typeOf(call)); // defensive: T | undefined always maps to a union
    const undefTag = L.armTag(resultT.unionId, UNDEFINED_T);
    if (undefTag < 0) L.badType(call, L.typeOf(call));
    let foundTag: number | null = null;
    if (!typeEquals(resultT, elem)) {
      foundTag = L.armTag(resultT.unionId, elem);
      if (foundTag < 0) {
        L.unsupported(
          "SC1090",
          call,
          `'.at' on '${L.fmt(elem)}'-element arrays (the element would need a union ` +
            "re-tag that is not supported yet — index and test instead)",
        );
      }
    }
    const key = `at:${typeKey(elem)}:${typeKey(resultT)}`;
    let name = L.arrHofHelpers.get(key);
    if (!name) {
      name = `%arr.at.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, name);
      const arrT = arrayOf(elem);
      const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
      const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
      const t = ref("t.0", F64);
      const i = ref("i.0", F64);
      const n = ref("n.0", F64);
      const v = ref("v.0", elem);
      const found: IrExpr =
        foundTag === null
          ? v
          : { kind: "unionWrap", unionId: resultT.unionId, tag: foundTag, value: v, type: resultT, loc };
      const miss: IrExpr = {
        kind: "unionWrap",
        unionId: resultT.unionId,
        tag: undefTag,
        value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
        type: resultT,
        loc,
      };
      const floorOf = (e: IrExpr): IrExpr => ({ kind: "libCall", fn: "math.floor", args: [e], type: F64, loc });
      const lt = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "bin", op: "<", left: l, right: r, type: BOOL, loc });
      const body: IrStmt[] = [
        readLenStmt(arrT, loc),
        // ToIntegerOrInfinity: floor is trunc for i >= 0; negatives mirror
        // (trunc(i) = -floor(-i)); NaN becomes 0. ±Infinity floors to
        // itself and falls out of range below, exactly the spec.
        { kind: "varDecl", localId: "t.0", init: floorOf(i), loc },
        {
          kind: "if",
          cond: lt(i, num(0)),
          then: [{ kind: "assign", localId: "t.0", value: { kind: "bin", op: "-", left: num(0), right: floorOf({ kind: "bin", op: "-", left: num(0), right: i, type: F64, loc }), type: F64, loc }, loc }],
          else_: null,
          loc,
        },
        {
          kind: "if",
          cond: { kind: "libCall", fn: "num.isNaN", args: [i], type: BOOL, loc },
          then: [{ kind: "assign", localId: "t.0", value: num(0), loc }],
          else_: null,
          loc,
        },
        {
          kind: "if",
          cond: lt(t, num(0)),
          then: [{ kind: "assign", localId: "t.0", value: { kind: "bin", op: "+", left: t, right: n, type: F64, loc }, loc }],
          else_: null,
          loc,
        },
        {
          kind: "if",
          cond: lt(t, num(0)),
          then: [{ kind: "return", value: miss, loc }],
          else_: null,
          loc,
        },
        {
          kind: "if",
          cond: { kind: "bin", op: ">=", left: t, right: n, type: BOOL, loc },
          then: [{ kind: "return", value: miss, loc }],
          else_: null,
          loc,
        },
        {
          kind: "varDecl",
          localId: "v.0",
          init: { kind: "arrayGet", arr: ref("a.0", arrT), index: t, type: elem, loc },
          loc,
        },
        { kind: "return", value: found, loc },
      ];
      L.liftedFns.push({
        name,
        params: [
          { localId: "a.0", name: "a", type: arrT },
          { localId: "i.0", name: "i", type: F64 },
        ],
        returnType: resultT,
        locals: [
          { id: "a.0", name: "a", type: arrT, mutable: true },
          { id: "i.0", name: "i", type: F64, mutable: true },
          { id: "n.0", name: "n", type: F64, mutable: false },
          { id: "t.0", name: "t", type: F64, mutable: true },
          { id: "v.0", name: "v", type: elem, mutable: false },
        ],
        body,
        loc,
      });
    }
    return { kind: "call", callee: name, args: [receiver, index], type: resultT, loc };
  }
