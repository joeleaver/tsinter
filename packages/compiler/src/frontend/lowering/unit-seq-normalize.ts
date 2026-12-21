/* The IR-shape half of GH #163 / #797: unit values with effects in the
 * two positions where the IR has a place for a unit.
 *
 * A bare `unitLit` is legal only as the payload of the wrap that gives it
 * a runtime value (unionWrap, dynFrom). A comma expression ending in a
 * unit — `(log("s"), undefined)` — lowers to a seqExpr whose result is
 * that literal, and every lowering site that handles "a unit-typed value"
 * builds one of two shapes around it:
 *
 *  - an effect-only statement, `exprStmt(v)` (evaluate for effect: a
 *    call's arguments evaluated first, a `throw`, a dropped operand);
 *  - a wrap, `unionWrap(v)` / `dynFrom(v)` (a union, `unknown` or `any`
 *    slot).
 *
 * Built around a unit sequence, both leave its literal bare, and the
 * validator refuses the program (SC9001 "bare unitLit … outside a
 * unionWrap"). Hundreds of sites build these shapes, so instead of each
 * site knowing about sequences, this pass rewrites the finished IR once:
 *
 *  - exprStmt(seq(stmts, unit)) → block(stmts) — the unit result is
 *    dropped, its statements run where the expression did;
 *  - wrap(seq(stmts, unit)) → seq(stmts, wrap(unit)) — the wrap moves
 *    onto the literal inside the sequence.
 *
 * Both rewrites are local: the statements stay at the position the
 * expression held, in their order, so nothing evaluated before or after
 * the expression moves past them (a short-circuit's or a loop
 * condition's sequence stays inside it). Folds that drop a unit value
 * during lowering are not shapes this pass can see; those sites keep the
 * effects themselves (unit-values.ts). */
import type { IrExpr, IrFunction, IrStmt, SrcLoc } from "../../ir/nodes.js";
import { isUnitSeq, sinkIntoUnitSeq, unitEffects } from "./unit-values.js";

type Rec = Record<string, unknown> & { kind?: unknown };

/** The rewritten node for `rec`, or `rec` itself (its children are
 * already rewritten). */
function rewrite(rec: Rec): unknown {
  if (rec.kind === "exprStmt") {
    const expr = rec["expr"] as IrExpr;
    if (expr.kind === "unitLit" || isUnitSeq(expr)) {
      const loc = rec["loc"] as SrcLoc;
      return { kind: "block", body: unitEffects(expr, loc), loc } satisfies IrStmt;
    }
    return rec;
  }
  if (rec.kind === "unionWrap" || rec.kind === "dynFrom") {
    const value = rec["value"] as IrExpr;
    if (isUnitSeq(value)) return sinkIntoUnitSeq(value, (unit) => ({ ...(rec as unknown as IrExpr), value: unit }) as IrExpr);
  }
  return rec;
}

/** Rewrite every function body of `functions` in place. A node reached
 * twice (lowering shares subtrees by reference) is rewritten once, and
 * every reference gets the same replacement. */
export function normalizeUnitSeqs(functions: readonly IrFunction[]): void {
  const done = new Map<object, unknown>();
  const visit = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    const prior = done.get(v);
    if (prior !== undefined) return prior;
    done.set(v, v);
    let out: unknown = v;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = visit(v[i]);
    } else {
      const rec = v as Rec;
      // Types and source spans hold no statements or expressions.
      for (const key of Object.keys(rec)) if (key !== "type" && key !== "loc") rec[key] = visit(rec[key]);
      out = rewrite(rec);
    }
    done.set(v, out);
    return out;
  };
  for (const fn of functions) fn.body = visit(fn.body) as IrStmt[];
}
