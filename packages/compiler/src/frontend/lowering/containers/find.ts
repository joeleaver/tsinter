/* find, findLast, findIndex, findLastIndex, some and every, and their helper
 * functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { hofCallbackArg } from "./hof.js";
import { readLenStmt, getElemExpr, presentAt, countedForLoop, reverseCountedForLoop } from "./loop-builders.js";

/** `a.find(f)` / `a.findIndex(f)` / `a.findLast(f)` / `a.findLastIndex(f)`
   * / `a.some(f)` / `a.every(f)` — the early-return HOFs, same
   * desugar-to-loop machinery. some/every return bool from a short-circuit
   * loop; findIndex/findLastIndex return the first matching index or -1
   * (plain f64 — no union). find/findLast return `T | undefined` — the
   * checker's own result union —
   * with the found element wrapped into its arm and the miss producing the
   * undefined unit arm (for REF elements that arm is the unit instance, the
   * standard union machinery). The Last pair is the SAME loop walked
   * backwards (`i = n - 1; i >= 0; i--`), exactly the es2023 spec's
   * descending index walk. All require a bool-returning callback
   * (JS's ToBoolean of arbitrary predicate results has no lowering). */
  export function lowerArrayFindLikeCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    method: "find" | "findIndex" | "findLast" | "findLastIndex" | "some" | "every",
    elem: IrType,): IrExpr {
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    const arrT = arrayOf(elem);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const { fnArg, arity } = hofCallbackArg(L, argNode, [elem], arrT);
    // JS takes the ToBoolean of the predicate's result — allowed wherever
    // that ToBoolean has a static answer (bool passes through; f64/string
    // by value; a truthy-answerable union by its arm — the
    // `packages.some((p) => p.scripts[name])` idiom, whose callback
    // returns the index read's `string | undefined`).
    const fnRet = fnArg.type.ret;
    const truthyRet =
      fnRet.kind === "bool" || fnRet.kind === "f64" || fnRet.kind === "string" ||
      (fnRet.kind === "union" &&
        (L.unions.get(fnRet.unionId)?.arms ?? []).every((a) => a.kind !== "dyn" && a.kind !== "caught" && a.kind !== "jsval"));
    if (!truthyRet) L.badType(argNode, L.typeOf(argNode));
    const last = method === "findLast" || method === "findLastIndex";
    if (method === "some" || method === "every" || method === "findIndex" || method === "findLastIndex") {
      const helper =
        method === "findIndex" || method === "findLastIndex"
          ? findIndexHelper(L, elem, fnRet, arity, last, loc)
          : someEveryHelper(L, method, elem, fnRet, arity, loc);
      return {
        kind: "call",
        callee: helper,
        args: [receiver, fnArg],
        type: method === "findIndex" || method === "findLastIndex" ? F64 : BOOL,
        loc,
      };
    }
    // find: the result is the checker's `T | undefined` union. When the
    // element type IS that union already (it carries an undefined arm), the
    // found element passes through untouched; otherwise it wraps into its
    // arm. A union element whose result union differs would need the
    // union-into-union re-tag that doesn't exist — fenced.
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
          `'.${method}' on '${L.fmt(elem)}'-element arrays (the found element would need a union ` +
            "re-tag that is not supported yet — loop and test instead)",
        );
      }
    }
    const helper = findHelper(L, elem, resultT, foundTag, undefTag, fnRet, arity, last, loc);
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: resultT, loc };
  }

/** ToBoolean of a predicate result inside a synthesized HOF helper — the
   * ensureBool subset the find-like path admits (bool through; f64/string/
   * truthy-answerable unions via toBool). */
  function predToBool(e: IrExpr): IrExpr {
    if (e.type.kind === "bool") return e;
    return { kind: "toBool", operand: e, type: BOOL, loc: e.loc };
  }

/** The find loop, from existing IR nodes:
   *
   *   n = a.length;
   *   for (i = 0; i < n; i++) { v = a[i]; if (f(v)) return <v as result arm>; }
   *   return <undefined arm>;
   */
  function findHelper(L: Lowerer, elem: IrType,
    resultT: IrType & { kind: "union" },
    foundTag: number | null,
    undefTag: number,
    fnRet: IrType,
    arity: number,
    last: boolean,
    loc: SrcLoc,): string {
    const method = last ? "findLast" : "find";
    const key = `${method}:${typeKey(elem)}:${typeKey(resultT)}:${typeKey(fnRet)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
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
    const body: IrStmt[] = [
      readLenStmt(arrT, loc),
      (last ? reverseCountedForLoop : countedForLoop)(loc, [
        { kind: "varDecl", localId: "v.0", init: getElemExpr(arrT, elem, loc), loc },
        {
          kind: "if",
          cond: predToBool({
            kind: "callValue",
            callee: ref("f.0", fnT),
            args: [v, ref("i.0", F64), ref("a.0", arrT)].slice(0, arity),
            type: fnRet,
            loc,
          }),
          then: [{ kind: "return", value: found, loc }],
          else_: null,
          loc,
        },
      ]),
      { kind: "return", value: miss, loc },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: resultT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "v.0", name: "v", type: elem, mutable: false },
      ],
      body,
      loc,
    });
    return name;
  }

/** The findIndex/findLastIndex loop — find's index-returning sibling, no
   * union; findLastIndex is the identical loop walked backwards:
   *
   *   n = a.length; for (...) if (f(a[i], i, a)) return i;  return -1;
   */
  function findIndexHelper(L: Lowerer, elem: IrType, fnRet: IrType, arity: number, last: boolean, loc: SrcLoc): string {
    const method = last ? "findLastIndex" : "findIndex";
    const key = `${method}:${typeKey(elem)}:${typeKey(fnRet)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const body: IrStmt[] = [
      readLenStmt(arrT, loc),
      (last ? reverseCountedForLoop : countedForLoop)(loc, [
        {
          kind: "if",
          cond: predToBool({
            kind: "callValue",
            callee: ref("f.0", fnT),
            args: [getElemExpr(arrT, elem, loc), ref("i.0", F64), ref("a.0", arrT)].slice(0, arity),
            type: fnRet,
            loc,
          }),
          then: [{ kind: "return", value: ref("i.0", F64), loc }],
          else_: null,
          loc,
        },
      ]),
      { kind: "return", value: { kind: "numLit", value: -1, type: F64, loc }, loc },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: F64,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body,
      loc,
    });
    return name;
  }

/** The some/every loops — short-circuit early returns, JS-exact:
   *
   *   some:  n = a.length; for (...) if (f(a[i])) return true;  return false;
   *   every: n = a.length; for (...) if (!f(a[i])) return false; return true;
   */
  function someEveryHelper(L: Lowerer, method: "some" | "every",
    elem: IrType,
    fnRet: IrType,
    arity: number,
    loc: SrcLoc,): string {
    const key = `${method}:${typeKey(elem)}:${typeKey(fnRet)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const bool = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
    const callF: IrExpr = predToBool({
      kind: "callValue",
      callee: ref("f.0", fnT),
      args: [getElemExpr(arrT, elem, loc), ref("i.0", F64), ref("a.0", arrT)].slice(0, arity),
      type: fnRet,
      loc,
    });
    const body: IrStmt[] = [
      readLenStmt(arrT, loc),
      countedForLoop(loc, [
        presentAt(arrT, loc, ref("i.0", F64), [
          {
            kind: "if",
            cond: method === "some" ? callF : { kind: "unary", op: "!", operand: callF, type: BOOL, loc },
            then: [{ kind: "return", value: bool(method === "some"), loc }],
            else_: null,
            loc,
          },
        ]),
      ]),
      { kind: "return", value: bool(method !== "some"), loc },
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: BOOL,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body,
      loc,
    });
    return name;
  }
