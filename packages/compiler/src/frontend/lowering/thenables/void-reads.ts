/* The results of `() => void` functions a program reads as values.
 *
 * `const g: () => void = () => o; const v: any = g()` type-checks, and v is
 * o in Node. A void function returns nothing here, so v is undefined (GH
 * #686). A program that develop refuses for its generic functions must not
 * compile into that wrong answer (GH #870, calls/generic-lowering.ts): it
 * stays refused where such a read, or a dynamic one nobody sees, can reach a
 * function that returns something its type drops. The reads:
 *
 *   an expression  of type void, or an array, a Map, … of void, anywhere but
 *                  where its value is dropped or is the enclosing void
 *                  function's own result
 *   a crossing     of a void function, a void promise or an instance with a
 *                  void method into dynamic code, which may call it and read
 *                  the result
 *
 * Asked of no other program, so none that develop builds can change. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { type IrExpr, type IrFunction, type IrType, type SrcLoc, typeEquals, VOID } from "../../../ir/nodes.js";
import { eachNode, type Node } from "./settle-points.js";
import { dropsValue, holdsType, isDynamic, tails } from "./void-results.js";

/** Records `out`, what `expr` lowered to, where it is a void result read as
 * a value. */
export function noteVoidRead(L: Lowerer, expr: ts.Expression, out: IrExpr): void {
  if (!L.generics.values || !L.generics.mayStop) return;
  if ((out.type.kind === "void" || holdsVoid(L, L.typeOf(expr), 0)) && isRead(L, expr)) L.voidReads.push(out);
}

/** Is `t` void, a union with it, or a container of it? A promise is none:
 * what it was fulfilled with is read from the `await`. */
function holdsVoid(L: Lowerer, t: ts.Type, depth: number): boolean {
  if ((t.flags & ts.TypeFlags.Void) !== 0) return true;
  if (depth > 3) return false;
  if (t.isUnionType()) return t.getTypes().some((p) => holdsVoid(L, p, depth + 1));
  if ((t.flags & ts.TypeFlags.Object) === 0 || t.getSymbol()?.name === "Promise") return false;
  if (((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) === 0) return false;
  return L.checker.getTypeArguments(t as ts.TypeReference).some((a) => holdsVoid(L, a, depth + 1));
}

/** Does something read the value of `expr`? */
function isRead(L: Lowerer, expr: ts.Expression): boolean {
  for (let n: ts.Node = expr; ; n = n.parent) {
    const p = n.parent;
    if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return false;
    if (ts.isForStatement(p)) return p.condition === n;
    // The enclosing function's own result: read where that is called.
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === n)) return L.ctx.returnType.kind !== "void" || Boolean(L.ctx.inferReturn);
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.CommaToken && p.left === n) return false;
      const passes = op === ts.SyntaxKind.CommaToken || op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken;
      if (!passes || p.left === n) return true;
    } else if (ts.isConditionalExpression(p)) {
      if (p.condition === n) return true;
    } else if (
      !ts.isParenthesizedExpression(p) && !ts.isAsExpression(p) && !ts.isTypeAssertion(p) &&
      !ts.isNonNullExpression(p) && !ts.isSatisfiesExpression(p) && !ts.isAwaitExpression(p)
    ) return true;
  }
}

/** Tells `L.generics` whether a void result this pass's program reads can be
 * a value. `reaches`: can a call at the end of one of these reach a void
 * function that returns one? `fromDynamic`: may a void function be dynamic
 * code's own? */
export function noteLostReads(L: Lowerer, functions: readonly IrFunction[], reaches: (starts: readonly IrExpr[]) => boolean, fromDynamic: boolean): void {
  if (!L.generics.values || !L.generics.mayStop) return;
  const starts: IrExpr[] = [];
  // A result whose call is not at hand (awaited, kept in a variable).
  let unknown = false;
  for (const e of L.voidReads) {
    let calls = false;
    tails(e, () => (calls = true));
    if (calls) starts.push(e);
    else unknown = true;
  }
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      for (const from of crossing(L, n)) {
        const instances = instancesIn(L, from.type);
        starts.push(...voidMethodCalls(instances, from.loc));
        if (from.kind === "closure") starts.push({ kind: "call", callee: from.fnName, args: [], type: VOID, loc: from.loc });
        else unknown ||= holdsType(L, from.type, givesVoid) || instances.some((c) => c.def.fields.some((f) => holdsType(L, f.type, givesVoid)));
      }
    });
  }
  if (reaches(starts) || (unknown && (fromDynamic || functions.some(dropsValue)))) L.generics.losesVoid = true;
}

const givesVoid = (t: IrType): boolean => (t.kind === "func" && t.ret.kind === "void") || (t.kind === "promise" && t.inner.kind === "void");
const answersDynamic = (t: IrType): boolean => isDynamic(t) || (t.kind === "func" && isDynamic(t.ret));

/** A helper the lowering made (`%fn.adapt.3`), not a function of the program. */
const HELPER = /^%[\w.]+\.\d+$/;

/** The values whose void results dynamic code may read once `n` has run: the
 * operand of a conversion, or what a conversion's helper is given. */
function crossing(L: Lowerer, n: Node): IrExpr[] {
  const to = n["type"] as IrType | undefined;
  if (to === undefined || !holdsType(L, to, answersDynamic)) return [];
  const e = n as unknown as IrExpr;
  const from = e.kind === "call" && HELPER.test(e.callee) ? e.args : "value" in e ? [e.value as IrExpr | null] : [];
  return from.filter((v): v is IrExpr => v?.type !== undefined && !typeEquals(v.type, to) && holdsType(L, v.type, (t) => givesVoid(t) || t.kind === "object"));
}

/** The classes `type` holds instances of, with their bases and subclasses. */
function instancesIn(L: Lowerer, type: IrType): ClassInfo[] {
  const seen = new Set<ClassInfo>();
  const add = (c: ClassInfo | null | undefined): void => {
    if (!c || seen.has(c)) return;
    seen.add(c);
    add(c.base);
    c.subclasses.forEach(add);
  };
  holdsType(L, type, (t) => {
    if (t.kind === "object") add(L.classes.get(t.className));
    return false;
  });
  return [...seen];
}

/** A call of each void method of `classes`. */
function voidMethodCalls(classes: readonly ClassInfo[], loc: SrcLoc): IrExpr[] {
  return classes.flatMap((c) => [...c.methods].filter(([, m]) => m.ret.kind === "void")
    .map(([method]): IrExpr => ({ kind: "virtualCall", className: c.def.name, method, args: [], type: VOID, loc })));
}
