/* The shape of an adoption: an async function resolving its own promise
 * with another one, `return p` (Lowerer.adoptPromise). It takes `p` into a
 * local, spends the turn of the thenable job, then awaits the local. Taking
 * `p` is the `return` statement's part; the rest is the resolution, which
 * happens once the function's body is over (leave.ts). */
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { BOOL, VOID } from "../../../ir/nodes.js";
import { undefinedOf } from "./conditional.js";
import { VOID_DONE } from "./frame-names.js";
import { HOIST_SLOTS } from "./hoist-slots.js";
import { isHopCall } from "./suspensions.js";

type Ref = Extract<IrExpr, { kind: "varRef" }>;
type Seq = Extract<IrExpr, { kind: "seqExpr" }>;
type Decl = Extract<IrStmt, { kind: "varDecl" }>;

export interface Adoption {
  decl: Decl;
  /** What `decl` holds. */
  init: IrExpr;
  hop: IrExpr;
  held: Ref;
}

/** Lowerer.adoptPromise's own shape, or null. */
export function adoption(e: Seq): Adoption | null {
  const first = e.stmts[0];
  if (e.stmts.length !== 1 || first?.kind !== "exprStmt" || first.expr.kind !== "seqExpr") return null;
  const [decl] = first.expr.stmts;
  const hop = first.expr.result;
  if (first.expr.stmts.length !== 1 || decl?.kind !== "varDecl" || decl.init === null || !isHopCall(hop)) return null;
  const held = e.result.kind === "awaitExpr" ? e.result.value : null;
  return held?.kind === "varRef" && held.localId === decl.localId ? { decl, init: decl.init, hop, held } : null;
}

/** What follows once the promise is held: the turn, then the await. */
function resolution(e: Seq, { hop }: Adoption): Seq {
  const { loc, type } = e;
  const turn: IrStmt = { kind: "exprStmt", expr: { kind: "seqExpr", stmts: [], result: hop, type: VOID, loc }, loc };
  return { kind: "seqExpr", stmts: [turn], result: e.result, type, loc };
}

/** An adoption of a value that may be undefined: the turn and the await run
 * only for a promise. */
export function adoptIfPromise(e: Seq, init: IrExpr, a: Adoption): IrExpr {
  const { loc, type } = e;
  const none = type.kind === "void" ? (VOID_DONE as unknown as IrExpr) : undefinedOf(type, loc);
  const isNone: IrExpr = { kind: "isUndef", operand: a.held, type: BOOL, loc };
  return { kind: "seqExpr", stmts: [{ ...a.decl, init }], result: { kind: "ternary", cond: isNone, then: none, else_: resolution(e, a), type, loc }, type, loc };
}

/** Is `e` what adoptIfPromise makes? */
function adoptsIfPromise(e: Seq): boolean {
  const [decl] = e.stmts;
  const { result } = e;
  if (e.stmts.length !== 1 || decl?.kind !== "varDecl" || result.kind !== "ternary" || result.cond.kind !== "isUndef") return false;
  const { operand } = result.cond;
  const awaited = result.else_.kind === "seqExpr" ? result.else_.result : null;
  return operand.kind === "varRef" && operand.localId === decl.localId &&
    awaited?.kind === "awaitExpr" && awaited.value.kind === "varRef" && awaited.value.localId === decl.localId;
}

/** A returned value that adopts a promise, parted: the statement that takes
 * the promise, and the value the resolution then computes, the conversions
 * to the function's result type included. Null when `e` adopts none. */
export function partAdoption(e: IrExpr): { take: IrStmt; value: IrExpr } | null {
  if (e.kind === "seqExpr") {
    const whole = adoption(e);
    if (whole !== null) return { take: whole.decl, value: resolution(e, whole) };
    if (adoptsIfPromise(e)) return { take: e.stmts[0]!, value: e.result };
  }
  // A conversion evaluates the adoption before anything else of its own.
  const slot = HOIST_SLOTS[e.kind]?.[0];
  if (slot === undefined) return null;
  const node = e as unknown as Record<string, unknown>;
  if (typeof slot === "string") {
    const inner = partAdoption(node[slot] as IrExpr);
    return inner && { take: inner.take, value: { ...e, [slot]: inner.value } as IrExpr };
  }
  if (!("list" in slot)) return null;
  const [first, ...rest] = node[slot.list] as IrExpr[];
  const inner = first === undefined ? null : partAdoption(first);
  return inner && { take: inner.take, value: { ...e, [slot.list]: [inner.value, ...rest] } as IrExpr };
}
