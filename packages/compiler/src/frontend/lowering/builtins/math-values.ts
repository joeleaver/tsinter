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
 * The variadic max, min and hypot are still refused as values. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, type IrExpr, type IrType, type SrcLoc, funcOf } from "../../../ir/nodes.js";
import { adapterFactory } from "../fn-adapter-factory.js";
import { mathConvert, staticMathOf } from "../island/method-calls.js";
import { own } from "../own.js";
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

/** The Math method an identifier names for good: a `const` without a type
 * of its own, initialized with `Math.<name>` or with another such const,
 * through imports. A call through it is the direct call
 * (calls/call-value.ts); the module-TDZ pass owes the read its check. */
export function mathMethodOf(L: Lowerer, callee: ts.Expression, depth = 0): string | null {
  let e = callee;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isPropertyAccessExpression(e)) {
    const name = depth === 0 || e.questionDotToken ? null : L.stdlibGlobalMember(e, "Math");
    return name !== null && own(STATIC_MATH_FNS, name) !== undefined ? name : null;
  }
  if (!ts.isIdentifier(e) || depth > 8) return null;
  const sym = L.resolveValueSymbol(e);
  const d = sym !== null ? L.checker.valueDeclarationOf(sym) : undefined;
  if (d === undefined || !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name) || d.type !== undefined || d.initializer === undefined) return null;
  if ((ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) === 0) return null;
  return mathMethodOf(L, d.initializer, depth + 1);
}
