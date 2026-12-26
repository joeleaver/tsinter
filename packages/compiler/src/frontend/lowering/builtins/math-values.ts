/* A `Math` method read as a function value (GH #1105): `const sqrt =
 * Math.sqrt`, an export, an object's member, an argument of the program's
 * own function.
 *
 * Two functions stand for one method:
 *  - the FUNCTION itself (`%math.<name>`), over dynamic parameters: it
 *    converts what it reads with ToNumber, takes a missing argument as
 *    undefined and never sees a surplus one. Its box in an `any` reports
 *    Node's name, length and text (IrFunction.builtin), whatever binding
 *    or type it came through;
 *  - its typed VIEW (`%math.<name>.view.impl`), at the signature lib.d.ts
 *    declares, whose body is the operation itself. It is the compiler's
 *    adapter of the function (IrFunction.adapterOf), so every identity
 *    question, and a box made from it, answers for the function.
 *
 * The variadic max, min and hypot have no value: a const the program only
 * calls needs none (builtins/math-consts.ts), any other use is refused. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, type IrExpr, type IrStmt, type IrType, type SrcLoc, funcOf } from "../../../ir/nodes.js";
import { adapterFactory } from "../fn-adapter-factory.js";
import { mathConvert, staticMathOf } from "../island/method-calls.js";
import { own } from "../own.js";
import { calledMathConst, isModuleConst, mathConstCheck, plainConstNamed, runsAfterConst } from "./math-consts.js";
import { STATIC_MATH_FNS } from "../surfaces/math-number.js";

type FuncT = IrType & { kind: "func" };

const BUILTIN_LOC: SrcLoc = { file: "<builtin>", start: 0, end: 0 };

/** `Math.<name>` as a value, or null for a member that has none. */
export function mathFnValue(L: Lowerer, name: string, loc: SrcLoc): IrExpr | null {
  const entry = own(STATIC_MATH_FNS, name);
  if (entry === undefined || entry.variadic === true) return null;
  const params = (t: IrType) => Array.from({ length: entry.arity }, (_, i) => ({ localId: `a.${i}`, name: `a${i}`, type: t }));
  const body = (t: IrType) => {
    const args = params(t).map((p) => mathConvert(L, { kind: "varRef", localId: p.localId, type: t, loc: BUILTIN_LOC }));
    return [{ kind: "return" as const, value: staticMathOf(L, name, entry.fn, args, BUILTIN_LOC), loc: BUILTIN_LOC }];
  };
  const locals = (t: IrType) => params(t).map((p) => ({ id: p.localId, name: p.name, type: t, mutable: false }));
  const fnName = `%math.${name}`;
  const fnT = funcOf(params(DYN).map((p) => p.type), F64) as FuncT;
  const viewT = funcOf(params(F64).map((p) => p.type), F64) as FuncT;
  const view = `${fnName}.view`;
  if (!L.liftedFns.some((f) => f.name === fnName)) {
    L.liftedFns.push({ name: fnName, params: params(DYN), returnType: F64, locals: locals(DYN), body: body(DYN), builtin: { name, length: entry.arity }, loc: BUILTIN_LOC });
    L.liftedFns.push({
      name: `${view}.impl`,
      params: params(F64),
      returnType: F64,
      captures: [{ localId: "f.0", name: "f", type: fnT }],
      adapterOf: "f.0",
      locals: [{ id: "f.0", name: "f", type: fnT, mutable: false, boxed: true }, ...locals(F64)],
      body: body(F64),
      loc: BUILTIN_LOC,
    });
    L.liftedFns.push(adapterFactory(view, `${view}.impl`, fnT, viewT, BUILTIN_LOC));
  }
  return { kind: "call", callee: view, args: [{ kind: "closure", fnName, captures: [], type: fnT, loc }], type: viewT, loc };
}

/** The Math method a callee names for good: a `const` without a type of
 * its own, initialized with `Math.<name>` or with another such const,
 * through imports. A call through it is the direct call (calls/call-value.ts).
 * The const may not be initialized yet: at the top of a module the
 * module-TDZ pass owes the read its check, a variadic method's const has
 * its own (`check`), and any other early call goes through the value. */
export function mathMethodOf(L: Lowerer, callee: ts.Expression, loc: SrcLoc): { name: string; check: IrStmt[] } | null {
  let e = callee;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  const d = plainConstNamed(L, e);
  if (d === null) return null;
  const called = calledMathConst(L, d);
  if (called !== null) return { name: called, check: mathConstCheck(L, d, e, loc) };
  if (!isModuleConst(d) && !runsAfterConst(d, e)) return null;
  const name = initMethodOf(L, d.initializer);
  return name === null || own(STATIC_MATH_FNS, name)?.variadic === true ? null : { name, check: [] };
}

function initMethodOf(L: Lowerer, init: ts.Expression, depth = 0): string | null {
  let e = init;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isPropertyAccessExpression(e) && !e.questionDotToken) {
    const name = L.stdlibGlobalMember(e, "Math");
    if (name !== null) return own(STATIC_MATH_FNS, name) !== undefined ? name : null;
  }
  const d = depth > 8 ? null : plainConstNamed(L, e);
  return d === null ? null : initMethodOf(L, d.initializer, depth + 1);
}
