/* The suspension shapes the resumable lowering accepts (statemachine.ts):
 * await, await-union and yield nodes, their classification, and the
 * value slot a suspension sits in. */
import type { IrExpr, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";
import { hasSuspension } from "./predicates.js";

/* ── the suspension shapes the pass accepts ────────────────────────────── */

export type AwaitNode = Extract<IrExpr, { kind: "awaitExpr" }>;
export type AwaitUnionNode = Extract<IrExpr, { kind: "awaitUnionExpr" }>;
export type YieldNode = Extract<IrExpr, { kind: "yieldExpr" }>;

/** One suspension in a slot the pass can split at. `hop` covers the
 * frontend's `await <non-thenable>` lowering, which is a seqExpr around a
 * zero-argument `async.hop` libCall — in two spellings: the void operand
 * puts the hop in RESULT position (there is no value to carry), everything
 * else parks the operand in a `%awaited.N` local first and the hop lands
 * in the statement list. */
export type Suspension =
  | { form: "await"; node: AwaitNode }
  | { form: "awaitUnion"; node: AwaitUnionNode }
  | { form: "hop"; before: IrStmt[]; result: IrExpr | null; type: IrType }
  /** `module.await(dep)` — void-valued, and only half a suspension (see
   * the header): `dep` is the dependency's evaluation promise. */
  | { form: "moduleAwait"; dep: IrExpr; loc: SrcLoc }
  /** `yield e` (or bare `yield;`, `node.value === null`) — a generator's
   * OWN suspension root, never present in an async body (yieldExpr is
   * frontend-fenced to generator bodies). */
  | { form: "yield"; node: YieldNode };

export function isHopCall(e: IrExpr): boolean {
  return e.kind === "libCall" && e.fn === "async.hop";
}

/** Recognize a root-position suspension, or null when the expression
 * merely CONTAINS one somewhere the pass cannot split. */
export function classifySuspension(e: IrExpr): Suspension | null {
  if (e.kind === "intrinsic" && e.name === "module.await") {
    const dep = e.args[0];
    if (dep === undefined || hasSuspension(dep)) return null;
    return { form: "moduleAwait", dep, loc: e.loc };
  }
  if (e.kind === "awaitExpr") {
    return hasSuspension(e.value) ? null : { form: "await", node: e };
  }
  if (e.kind === "awaitUnionExpr") {
    return hasSuspension(e.value) ? null : { form: "awaitUnion", node: e };
  }
  if (e.kind === "yieldExpr") {
    // hasSuspension(null) is false (anyNode's own null guard) — the bare
    // `yield;` case (e.value === null) needs no special handling here.
    return hasSuspension(e.value) ? null : { form: "yield", node: e };
  }
  if (e.kind !== "seqExpr") return null;
  const at = e.stmts.findIndex((st) => st.kind === "exprStmt" && isHopCall(st.expr));
  if (at >= 0) {
    const before = e.stmts.slice(0, at);
    const after = e.stmts.slice(at + 1);
    if (after.length > 0 || hasSuspension(before) || hasSuspension(e.result)) return null;
    return { form: "hop", before, result: e.result, type: e.type };
  }
  if (isHopCall(e.result)) {
    if (hasSuspension(e.stmts)) return null;
    return { form: "hop", before: e.stmts, result: null, type: e.type };
  }
  return null;
}

/** The value slot a suspension was found in (checkPositions proved there
 * is exactly one, at the root). */
export function rootOf(s: IrStmt): IrExpr {
  switch (s.kind) {
    case "varDecl":
      return s.init!;
    case "assign":
      return s.value;
    case "exprStmt":
      return s.expr;
    case "return":
      return s.value!;
    default:
      throw new Error(`async lowering: no value slot on ${s.kind}`);
  }
}
