/* flatMap and reduce/reduceRight, and their helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  arrayOf,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { afterArgs, droppableStatic } from "../exprs/operands.js";
import { holdOperands } from "../exprs/operand-hold.js";
import { holeFencedCall } from "../exprs/holes.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { undefFnArgGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey, type IrRecordShape } from "../../../ir/nodes.js";
import { dynFlatIntoStmt } from "../lower-dyn-walks.js";
import { hofCallbackArg, arrayHofHelper } from "./hof.js";
import { readLenStmt, getElemExpr, presentAt, countedForLoop } from "./loop-builders.js";
import { carriesTests, runTests, untested, withTestBehind } from "../exprs/carried-tests.js";

type Field = IrRecordShape["fields"][number];

/** How the flatMap loop adds one callback result `r` to `out`, and the
 * helper locals that takes. */
export interface FlatMapAppend {
  locals: IrLocal[];
  emit: (out: IrExpr, r: IrExpr) => IrStmt[];
}

/** `a.flatMap(f)` — map plus a one-level flatten. A callback returning
   * `U[]` appends the returned array's elements per receiver element; a
   * callback returning a tuple appends its positions in order (a tuple is
   * an array at run time, so Node flattens it too — GH #553); a callback
   * returning a dynamic value ('any', 'unknown') decides per value, and the
   * call answers a dynamic array (GH #613, dynamicAppend); a callback
   * returning anything else doesn't flatten (JS pushes it as-is), which IS
   * map — those calls share map's interned helper. A union return with an
   * array or tuple arm would need a per-value flatten decision — fenced. */
  export function lowerArrayFlatMapCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    elem: IrType,): IrExpr {
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    const arrT = arrayOf(elem);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const { fnArg, arity } = hofCallbackArg(L, argNode, [elem], arrT);
    const fnRet = fnArg.type.ret;
    checkFlatMapUnionReturn(L, argNode, fnRet);
    if (isDynamicReturn(fnRet)) {
      const helper = flatMapHelper(L, elem, fnRet, DYN, arity, loc, dynamicAppend(L, loc));
      // Fenced here: the wrapped result hides the call from the caller's fence.
      const out: IrExpr = { kind: "call", callee: helper, args: [receiver, fnArg], type: DYN, loc };
      return dynamicResult(holeFencedCall(L, out, "Array.prototype.flatMap", loc), fnRet);
    }
    const tupleFields = flatMapTupleFields(L, argNode, fnRet);
    if (tupleFields !== null) {
      const outT = flatMapTupleOutType(L, call, argNode);
      const helper = flatMapHelper(L, elem, fnRet, outT, arity, loc, tupleAppend(L, argNode, tupleFields, outT, loc));
      return { kind: "call", callee: helper, args: [receiver, fnArg], type: outT, loc };
    }
    if (fnRet.kind !== "array") {
      // No flatten happens: exactly map's loop, map's helper.
      if (fnRet.kind === "void" || fnRet.kind === "func") L.badType(call, L.typeOf(call));
      const helper = arrayHofHelper(L, "map", elem, fnRet, arity, loc);
      return { kind: "call", callee: helper, args: [receiver, fnArg], type: arrayOf(fnRet), loc };
    }
    const helper = flatMapHelper(L, elem, fnRet, fnRet, arity, loc, arrayAppend(fnRet, loc));
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: fnRet, loc };
  }

/** Whether a flatMap callback's result is a dynamic value, whose flattening
 * only the value itself decides. */
export function isDynamicReturn(fnRet: IrType): boolean {
  return fnRet.kind === "jsval" || fnRet.kind === "dyn";
}

/** Appends a dynamic value to a dynamic array: its elements when it is an
 * array, the value itself otherwise. */
export function dynamicAppend(L: Lowerer, loc: SrcLoc): FlatMapAppend {
  return { locals: [], emit: (out, r) => [dynFlatIntoStmt(L, out, r, loc)] };
}

/** The dynamic output array as the value an `any[]`/`unknown[]` is: an
 * island value where the callback's result is one. */
export function dynamicResult(out: IrExpr, fnRet: IrType): IrExpr {
  return fnRet.kind === "jsval" ? { kind: "jsMarshal", value: out, type: JSVAL, loc: out.loc } : out;
}

/** Refuses a flatMap callback whose return is a union with an array or
 * tuple arm: whether one value flattens would be a per-element decision. */
export function checkFlatMapUnionReturn(L: Lowerer, argNode: ts.Expression, fnRet: IrType): void {
  if (fnRet.kind !== "union") return;
  const arms = L.unions.get(fnRet.unionId)?.arms ?? [];
  if (arms.some((a) => a.kind === "array" || isTupleRecord(L, a))) {
    L.unsupported(
      "SC1090",
      argNode,
      "'.flatMap' callbacks returning a union with an array or tuple arm (whether one value flattens " +
        "would be a per-element decision — return an array from every path instead)",
    );
  }
}

function isTupleRecord(L: Lowerer, t: IrType): boolean {
  return t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true;
}

/** A flatMap callback's tuple return: its positions in index order, or
 * null when the return is no tuple. A tuple with optional or rest positions
 * lowers to a dynamic value, which the caller flattens per value before
 * asking here (isDynamicReturn); any other tuple type that is no fixed
 * record is refused by name, since pushing it whole would keep it nested
 * where Node flattens it. */
export function flatMapTupleFields(L: Lowerer, argNode: ts.Expression, fnRet: IrType): { shapeId: string; fields: Field[] } | null {
  const shape = fnRet.kind === "record" ? L.shapes.get(fnRet.shapeId) : undefined;
  if (fnRet.kind !== "record" || shape?.tuple !== true) {
    if (fnRet.kind !== "array" && callbackReturnsTuple(L, argNode)) {
      L.unsupported("SC1090", argNode, "'.flatMap' callbacks returning this tuple type (it has no fixed form to flatten position by position)");
    }
    return null;
  }
  if (shape.fields.length === 0 || shape.fields.some((f) => f.optional === true)) {
    L.unsupported("SC1090", argNode, "'.flatMap' callbacks returning this tuple type (it has no fixed form to flatten position by position)");
  }
  const byIndex = [...shape.fields].sort((x, y) => Number(x.name) - Number(y.name));
  if (byIndex.some((f, k) => f.name !== String(k))) {
    L.unsupported("SC1090", argNode, "'.flatMap' callbacks returning this tuple shape");
  }
  return { shapeId: fnRet.shapeId, fields: byIndex };
}

/** Whether the callback's declared return type is, or has an arm that
 * is, a tuple. */
function callbackReturnsTuple(L: Lowerer, argNode: ts.Expression): boolean {
  const sigs = L.checker.getCallSignatures(L.typeOf(argNode));
  return sigs.some((sig) => {
    const ret = L.checker.getReturnTypeOfSignature(sig);
    const parts: readonly ts.Type[] = ret.isUnionType() ? ret.getTypes() : [ret];
    return parts.some((p) => L.checker.isTupleType(p));
  });
}

/** The array type a tuple-returning flatMap call produces: the call's own
 * checked result (`U[]`, U the positions' types). */
export function flatMapTupleOutType(L: Lowerer, call: ts.CallExpression, argNode: ts.Expression): IrType & { kind: "array" } {
  const outT = L.irTypeOf(call);
  if (outT.kind !== "array") L.badType(argNode, L.typeOf(call));
  return outT;
}

/** Appends a tuple value's positions, in index order, each converted to
 * the output's element type. */
export function tupleAppend(L: Lowerer, argNode: ts.Expression, tuple: { shapeId: string; fields: Field[] },
  outT: IrType & { kind: "array" }, loc: SrcLoc): FlatMapAppend {
  return { locals: [], emit: (out, r) => tuple.fields.map((f): IrStmt => {
    const v: IrExpr = { kind: "recordGet", obj: r, shapeId: tuple.shapeId, field: f.name, type: f.type, loc };
    const value = typeEquals(f.type, outT.elem) ? v : L.coerceInto(argNode, v, outT.elem);
    return { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: out, args: [value], type: F64, loc }, loc };
  }) };
}

/** Appends an array value's elements: `m = r.length; for (j = 0; j < m; j++) out.push(r[j])`. */
function arrayAppend(fnRet: IrType & { kind: "array" }, loc: SrcLoc): FlatMapAppend {
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const locals: IrLocal[] = [
    { id: "m.0", name: "m", type: F64, mutable: false },
    { id: "j.0", name: "j", type: F64, mutable: true },
  ];
  return { locals, emit: (out, r) => [
    {
      kind: "varDecl",
      localId: "m.0",
      init: { kind: "arrIntrinsic", method: "length", receiver: r, args: [], type: F64, loc },
      loc,
    },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "j.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: ref("j.0", F64), right: ref("m.0", F64), type: BOOL, loc },
      update: {
        kind: "assign",
        localId: "j.0",
        value: { kind: "bin", op: "+", left: ref("j.0", F64), right: num(1), type: F64, loc },
        loc,
      },
      body: [
        {
          kind: "exprStmt",
          expr: {
            kind: "arrIntrinsic",
            method: "push",
            receiver: out,
            args: [{ kind: "arrayGet", arr: r, index: ref("j.0", F64), type: fnRet.elem, loc }],
            type: F64,
            loc,
          },
          loc,
        },
      ],
      loc,
    },
  ] };
}

/** The flatMap loop, from existing IR nodes; `append` adds one callback
   * result's values to `out` (an array's elements, a tuple's positions, or
   * whichever a dynamic value turns out to need):
   *
   *   out = []; n = a.length;
   *   for (i = 0; i < n; i++) { r = f(a[i]); append(out, r); }
   *   return out;
   */
  function flatMapHelper(L: Lowerer, elem: IrType,
    fnRet: IrType,
    outT: IrType,
    arity: number,
    loc: SrcLoc,
    append: FlatMapAppend,): string {
    const key = `flatMap:${typeKey(elem)}:${typeKey(fnRet)}:${typeKey(outT)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.flatMap.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: outT.kind === "dyn" ? "dynArrLit" : "arrayLit", elems: [], type: outT, loc }, loc },
      readLenStmt(arrT, loc),
      countedForLoop(loc, [presentAt(arrT, loc, ref("i.0", F64), [
        {
          kind: "varDecl",
          localId: "r.0",
          init: {
            kind: "callValue",
            callee: ref("f.0", fnT),
            args: [getElemExpr(arrT, elem, loc), ref("i.0", F64), ref("a.0", arrT)].slice(0, arity),
            type: fnRet,
            loc,
          },
          loc,
        },
        ...append.emit(ref("out.0", outT), ref("r.0", fnRet)),
      ])]),
      { kind: "return", value: ref("out.0", outT), loc },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: outT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "r.0", name: "r", type: fnRet, mutable: false },
        ...append.locals,
      ],
      body,
      loc,
    });
    return name;
  }

/** `a.reduce(f)` / `a.reduce(f, init)` and reduceRight — both declared
   * forms. The accumulator type is the call's own checked result: U with an
   * initial value, the element type without one. The callback may declare
   * any prefix of (acc, element, index, array). Without an initial value an
   * empty receiver throws Node's exact TypeError at runtime. */
  export function lowerArrayReduceCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    method: "reduce" | "reduceRight",
    elem: IrType,): IrExpr {
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    const arrT = arrayOf(elem);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const hasInit = call.arguments.length === 2;
    const accT = hasInit ? L.irTypeOf(call) : elem;
    if (accT.kind === "void" || accT.kind === "func") L.badType(call, L.typeOf(call));
    // The callable check runs after the initial value evaluated (V8's
    // reduce reads both arguments first).
    const { fnArg, arity } = hofCallbackArg(L, argNode, [accT, elem], arrT, false);
    if (!typeEquals(fnArg.type.ret, accT)) L.badType(argNode, L.typeOf(argNode));
    const helper = reduceHelper(L, method, elem, accT, arity, hasInit, loc);
    const init = hasInit ? L.lowerExprExpecting(call.arguments[1]!, accT) : null;
    const build = (f: IrExpr, z: IrExpr | null): IrExpr => ({ kind: "call", callee: helper, args: z === null ? [receiver, f] : [receiver, f, z], type: accT, loc });
    if (!mayHoldSlotUndef(fnArg)) return build(fnArg, init);
    if (init === null || droppableStatic(init)) {
      // (The function is looked at once both are evaluated.)
      const f = init !== null && carriesTests(init) ? withTestBehind(L, fnArg, () => runTests(init)) : fnArg;
      return build(undefFnArgGuard(L, f, loc), untested(init));
    }
    // The receiver evaluates before both arguments (JS order).
    const { stmts, values: [rv, f, z] } = holdOperands(L, [receiver, fnArg, init], "%undef", loc);
    return afterArgs(stmts, { kind: "call", callee: helper, args: [rv!, undefFnArgGuard(L, f!, loc), z!], type: accT, loc }, loc);
  }

/** The reduce/reduceRight loops, from existing IR nodes:
   *
   *   with init:    acc = z; n = a.length; for (...) acc = f(acc, a[i]); return acc;
   *   without init: n = a.length;
   *                 if (n === 0) throw new TypeError("Reduce of empty array with no initial value");
   *                 acc = a[<first>]; for (<rest>) acc = f(acc, a[i]); return acc;
   *
   * reduce walks 0→n-1, reduceRight n-1→0; the seed without an initial
   * value is a[0] / a[n-1] and the loop starts one past it. The empty-array
   * TypeError message is Node's, byte for byte. */
  function reduceHelper(L: Lowerer, method: "reduce" | "reduceRight",
    elem: IrType,
    accT: IrType,
    arity: number,
    hasInit: boolean,
    loc: SrcLoc,): string {
    const key = `${method}:${typeKey(elem)}:${typeKey(accT)}:${arity}:${hasInit ? "init" : "seed"}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const fnT = funcOf([accT, elem, F64, arrT].slice(0, arity), accT);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const n = ref("n.0", F64);
    const i = ref("i.0", F64);
    const right = method === "reduceRight";
    const at = (index: IrExpr): IrExpr => ({ kind: "arrayGet", arr: ref("a.0", arrT), index, type: elem, loc });
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: arrT, mutable: true },
      { id: "f.0", name: "f", type: fnT, mutable: true },
      ...(hasInit ? [{ id: "z.0", name: "z", type: accT, mutable: true } as IrLocal] : []),
      { id: "acc.0", name: "acc", type: accT, mutable: true },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ];
    const params: IrParam[] = [
      { localId: "a.0", name: "a", type: arrT },
      { localId: "f.0", name: "f", type: fnT },
      ...(hasInit ? [{ localId: "z.0", name: "z", type: accT }] : []),
    ];
    const seedStmts: IrStmt[] = hasInit
      ? [{ kind: "varDecl", localId: "acc.0", init: ref("z.0", accT), loc }]
      : [
          {
            kind: "if",
            cond: { kind: "bin", op: "===", left: n, right: num(0), type: BOOL, loc },
            then: [
              {
                kind: "throw",
                value: {
                  kind: "libCall",
                  fn: "error.new",
                  args: [
                    {
                      kind: "strLit",
                      value: "Reduce of empty array with no initial value",
                      type: STRING,
                      loc,
                    },
                  ],
                  type: { kind: "object", className: "%TypeError" },
                  loc,
                },
                loc,
              },
            ],
            else_: null,
            loc,
          },
          {
            kind: "varDecl",
            localId: "acc.0",
            init: at(right ? { kind: "bin", op: "-", left: n, right: num(1), type: F64, loc } : num(0)),
            loc,
          },
        ];
    // Loop bounds: with init the walk covers every index; the seeded form
    // starts one past the seed. reduce ascends, reduceRight descends.
    const start: IrExpr = right
      ? { kind: "bin", op: "-", left: n, right: num(hasInit ? 1 : 2), type: F64, loc }
      : num(hasInit ? 0 : 1);
    const loop: IrStmt = {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: start, loc },
      cond: right
        ? { kind: "bin", op: ">=", left: i, right: num(0), type: BOOL, loc }
        : { kind: "bin", op: "<", left: i, right: n, type: BOOL, loc },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: right ? "-" : "+", left: i, right: num(1), type: F64, loc },
        loc,
      },
      body: [
        presentAt(arrT, loc, i, [
          {
            kind: "assign",
            localId: "acc.0",
            value: {
              kind: "callValue",
              callee: ref("f.0", fnT),
              args: [ref("acc.0", accT), at(i), i, ref("a.0", arrT)].slice(0, arity),
              type: accT,
              loc,
            },
            loc,
          },
        ]),
      ],
      loc,
    };
    const body: IrStmt[] = [
      readLenStmt(arrT, loc),
      ...seedStmts,
      loop,
      { kind: "return", value: ref("acc.0", accT), loc },
    ];
    L.liftedFns.push({ name, params, returnType: accT, locals, body, loc });
    return name;
  }
