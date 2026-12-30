/* Unit values with effects (GH #163).
 *
 * The IR has no standalone runtime value for `undefined` / `null`: a bare
 * `unitLit` is legal only as the payload of the wrap that gives it one
 * (unionWrap, dynFrom). A comma expression ending in a unit —
 * `(log("s"), undefined)` — lowers to a seqExpr whose result is that
 * literal: a unit-typed value WITH effects. These helpers are the two
 * things a consumer can do with one:
 *
 *  - wrap it: the wrap goes onto the literal, inside the sequence, so the
 *    statements still run first (sinkIntoUnitSeq — coerceToExpected uses
 *    it for every union, `unknown` and `any` slot);
 *  - run it for its effects alone: the statements, without the literal
 *    (unitEffects — throw, Promise.reject, a return into a void channel,
 *    a void concise body, a console argument, a truthiness test, which
 *    folds to false after them).
 *
 * A site that builds an effect-only `exprStmt` or a unionWrap/dynFrom
 * around a unit value needs neither: unit-seq-normalize.ts rewrites those
 * two shapes once, over the finished IR. The helpers are for the sites
 * that FOLD a unit (drop it for a constant) while lowering. */
import { isUnitType, type IrExpr, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { testsAhead } from "./exprs/carried-tests.js";

/** `e` is a unit-typed seqExpr: statements, then (possibly nested) a unit. */
export function isUnitSeq(e: IrExpr): e is Extract<IrExpr, { kind: "seqExpr" }> {
  return e.kind === "seqExpr" && isUnitType(e.type);
}

/** The sequence `e` with `wrap` applied to its innermost result, the
 * statements left in place ahead of it. `e` must satisfy isUnitSeq. */
export function sinkIntoUnitSeq(e: Extract<IrExpr, { kind: "seqExpr" }>, wrap: (unit: IrExpr) => IrExpr): IrExpr {
  const result = isUnitSeq(e.result) ? sinkIntoUnitSeq(e.result, wrap) : wrap(e.result);
  return { ...e, result, type: result.type };
}

/** The unit literal `e` ends in — `e` itself, or the innermost result of a
 * (possibly nested) unit sequence — or null when it ends in some other
 * unit-typed value. */
export function unitLitOf(e: IrExpr): Extract<IrExpr, { kind: "unitLit" }> | null {
  if (e.kind === "unitLit") return e;
  return isUnitSeq(e) ? unitLitOf(e.result) : null;
}

/** The statements that evaluate unit-typed `e` for its effects: the tests it carries for a
 * literal, a sequence's own statements (then its result's), and any
 * other unit-typed value (a call returning undefined) as an expression
 * statement. */
export function unitEffects(e: IrExpr, loc: SrcLoc): IrStmt[] {
  if (e.kind === "unitLit") return testsAhead(e);
  if (isUnitSeq(e)) return [...testsAhead(e), ...e.stmts, ...unitEffects(e.result, loc)];
  return [{ kind: "exprStmt", expr: e, loc }];
}
