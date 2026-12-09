/* flatMap and reduce/reduceRight, and their helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  arrayOf,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { bindOnce, droppableStatic } from "../exprs/operands.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { undefFnArgGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { hofCallbackArg, arrayHofHelper } from "./hof.js";
import { readLenStmt, getElemExpr, presentAt, countedForLoop } from "./loop-builders.js";

/** `a.flatMap(f)` — map plus a one-level flatten. A callback returning
   * `U[]` appends the returned array's elements per receiver element; a
   * callback returning a non-array U doesn't flatten (JS pushes it as-is),
   * which IS map — those calls share map's interned helper. A union return
   * mixing array and non-array arms would need a per-value flatten decision
   * — fenced. */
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
    if (fnRet.kind === "union") {
      const def = L.unions.get(fnRet.unionId);
      if (def?.arms.some((a) => a.kind === "array")) {
        L.unsupported(
          "SC1090",
          argNode,
          "'.flatMap' callbacks returning a union with an array arm (whether one value flattens " +
            "would be a per-element decision — return an array from every path instead)",
        );
      }
    }
    if (fnRet.kind !== "array") {
      // No flatten happens: exactly map's loop, map's helper.
      if (fnRet.kind === "void" || fnRet.kind === "func") L.badType(call, L.typeOf(call));
      const helper = arrayHofHelper(L, "map", elem, fnRet, arity, loc);
      return { kind: "call", callee: helper, args: [receiver, fnArg], type: arrayOf(fnRet), loc };
    }
    const helper = flatMapHelper(L, elem, fnRet, arity, loc);
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: fnRet, loc };
  }

/** The flatMap loop (array-returning callback), from existing IR nodes:
   *
   *   out = []; n = a.length;
   *   for (i = 0; i < n; i++) {
   *     r = f(a[i]); m = r.length;
   *     for (j = 0; j < m; j++) out.push(r[j]);
   *   }
   *   return out;
   */
  function flatMapHelper(L: Lowerer, elem: IrType,
    fnRet: IrType & { kind: "array" },
    arity: number,
    loc: SrcLoc,): string {
    const key = `flatMap:${typeKey(elem)}:${typeKey(fnRet)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.flatMap.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const inner = fnRet.elem;
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const innerLoop: IrStmt = {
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
            receiver: ref("out.0", fnRet),
            args: [{ kind: "arrayGet", arr: ref("r.0", fnRet), index: ref("j.0", F64), type: inner, loc }],
            type: F64,
            loc,
          },
          loc,
        },
      ],
      loc,
    };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: fnRet, loc }, loc },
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
        {
          kind: "varDecl",
          localId: "m.0",
          init: { kind: "arrIntrinsic", method: "length", receiver: ref("r.0", fnRet), args: [], type: F64, loc },
          loc,
        },
        innerLoop,
      ])]),
      { kind: "return", value: ref("out.0", fnRet), loc },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: fnRet,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "out.0", name: "out", type: fnRet, mutable: false },
        { id: "r.0", name: "r", type: fnRet, mutable: false },
        { id: "m.0", name: "m", type: F64, mutable: false },
        { id: "j.0", name: "j", type: F64, mutable: true },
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
    if (!mayHoldSlotUndef(L, fnArg)) return build(fnArg, init);
    if (init === null || droppableStatic(init)) return build(undefFnArgGuard(L, fnArg, loc), init);
    // The receiver evaluates before both arguments (JS order).
    return bindOnce(L, receiver, loc, (rv) => bindOnce(L, fnArg, loc, (f) => bindOnce(L, init, loc, (z) =>
      ({ kind: "call", callee: helper, args: [rv, undefFnArgGuard(L, f, loc), z], type: accT, loc }))));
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
