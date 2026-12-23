/* The results of `() => void` functions a program reads as values.
 *
 * `const g: () => void = () => o; const v: any = g()` type-checks, and v is
 * o in Node. A void function returns nothing here, so v is undefined (GH
 * #686). A program that develop refuses for its generic functions must not
 * compile into that wrong answer (GH #870, calls/generic-lowering.ts): it
 * stays refused where such a read, or a dynamic one nobody sees, can reach a
 * function that returns something its type drops. The reads:
 *
 *   a conversion   of a void result into the undefined of a union or of
 *                  dynamic code, unless a statement drops that: nothing else
 *                  lowers with a void operand
 *   a crossing     of a void function or promise into a type that gives a
 *                  value (`any`, `() => unknown`, `() => void | number`), or
 *                  of an instance with a void method into dynamic code
 *
 * Asked of no other program, so none that develop builds can change. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, typeEquals, VOID } from "../../../ir/nodes.js";
import { eachNode, type Node } from "./settle-points.js";
import { dropsValue, ends, holdsType, isCall, isDynamic } from "./void-results.js";

/** Notes a void function that returns null: a literal it has nothing to
 * evaluate for, so its body keeps no trace of it. */
export function noteReturnedNull(L: Lowerer, expr: ts.Expression, out: IrExpr): void {
  if (out.type.kind !== "nullT" || L.ctx.returnType.kind !== "void") return;
  const p = expr.parent;
  if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === expr)) L.returnsNull = true;
}

/** The void result `e` makes undefined of, as a union's arm or for dynamic
 * code (oneWorldDynFrom's form, lowererb/boundary.ts); null when none. */
function madeUndefined(e: IrExpr): IrExpr | null {
  if (e.kind === "unionWrap") return e.value.type.kind === "void" ? e.value : null;
  const last = e.kind === "seqExpr" && e.result.kind === "jsOp" && e.result.op === "undefLit" ? e.stmts.at(-1) : undefined;
  return last?.kind === "exprStmt" && last.expr.type.kind === "void" ? last.expr : null;
}

/** Adds the expressions a statement drops the value of with `e`. */
function drop(e: IrExpr, dropped: Set<IrExpr>): void {
  ends(e, (end) => {
    dropped.add(end);
    if (end.kind === "logical") drop(end.right, dropped);
  });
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
  const read = (e: IrExpr): void => ends(e, (end) => {
    if (isCall(end)) starts.push(end);
    // (An intrinsic is `console.log` or the like: undefined in Node too.)
    else if (end.kind !== "intrinsic") unknown = true;
  });
  for (const fn of functions) {
    const dropped = new Set<IrExpr>();
    eachNode(fn.body, (n) => {
      const s = n as unknown as IrStmt;
      if (s.kind === "exprStmt" && !s.gives) drop(s.expr, dropped);
      const e = n as unknown as IrExpr;
      const made = dropped.has(e) ? null : madeUndefined(e);
      if (made !== null) read(made);
      for (const from of crossing(L, n)) {
        const instances = instancesIn(L, from.type);
        starts.push(...voidMethodCalls(instances, from.loc));
        if (from.kind === "closure" && from.type.kind === "func" && from.type.ret.kind === "void") starts.push({ kind: "call", callee: from.fnName, args: [], type: VOID, loc: from.loc });
        else unknown ||= holdsType(L, from.type, givesVoid, true);
      }
    });
  }
  const any = unknown || starts.length > 0;
  if ((any && L.returnsNull) || reaches(starts) || (unknown && (fromDynamic || functions.some(dropsValue)))) L.generics.losesVoid = true;
}

const givesVoid = (t: IrType): boolean => (t.kind === "func" && t.ret.kind === "void") || (t.kind === "promise" && t.inner.kind === "void");
/** (No promise with a value: a void promise never converts to one, that is
 * refused.) */
const givesValue = (t: IrType): boolean => isDynamic(t) || (t.kind === "func" && t.ret.kind !== "void");

/** A helper the lowering made (`%fn.adapt.3`), not a function of the program. */
const HELPER = /^%[\w.]+\.\d+$/;

/** The values whose void results may be read as another type's once `n` has
 * run: the operand of a conversion, or what a conversion's helper is given. */
function crossing(L: Lowerer, n: Node): IrExpr[] {
  const to = n["type"] as IrType | undefined;
  if (to === undefined || !holdsType(L, to, givesValue)) return [];
  const e = n as unknown as IrExpr;
  const from = e.kind === "call" && HELPER.test(e.callee) ? e.args : "value" in e ? [e.value as IrExpr | null] : [];
  return from.filter((v): v is IrExpr => v?.type !== undefined && !typeEquals(v.type, to) && holdsType(L, v.type, (t) => givesVoid(t) || t.kind === "object", true));
}

/** The classes `type` holds instances of, with their bases. (An instance of a
 * subclass crosses in a conversion of its own.) */
function instancesIn(L: Lowerer, type: IrType): ClassInfo[] {
  const seen = new Set<ClassInfo>();
  const add = (c: ClassInfo | null | undefined): void => {
    if (!c || seen.has(c)) return;
    seen.add(c);
    add(c.base);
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
