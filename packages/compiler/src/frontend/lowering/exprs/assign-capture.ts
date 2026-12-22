/* Assignments in value position: the captured assigned values, member
 * assignment values, and the sequence-expression statements they use. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrStmt, IrType, isUnitType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { keptApart } from "../thenables/void-narrow.js";

/** The temp of one lowering; `kept`: its read, where that is a void call's
 * value (thenables/void-narrow.ts keptApart). */
type Captured = { id: string; type: IrType; kept?: IrExpr };

/** Nodes whose lowered value something besides its own consumer reads, each
 * with what keeps it: given the node's lowering and the type its place
 * wants, it answers what the place gets, an expression that also stores the
 * value. A member/element assignment in VALUE position
 * (lowerMemberAssignValue) and a stream option in a `const`'s literal
 * (stream/option-capture.ts) register one while the node's statement
 * lowers; every lowering of the node goes through it. */
export const capturedValues = new Map<ts.Node, (L: Lowerer, lower: () => IrExpr, to?: IrType) => IrExpr>();

/** The capture hook (lowerExpr / lowerExprExpecting): lower the node
 * through `lower` with the capture lifted (no nested capture), and hand
 * back what the capture makes of it. Undefined when the node is not
 * captured. */
export function captureValue(L: Lowerer, node: ts.Expression, lower: () => IrExpr, to?: IrType): IrExpr | undefined {
  const keep = capturedValues.get(node);
  if (keep === undefined) return undefined;
  capturedValues.delete(node);
  try {
    return keep(L, lower, to);
  } finally {
    capturedValues.set(node, keep);
  }
}

/** lowerMemberAssignValue's capture of its right-hand side `node`: `t = v;
 * t`, the temp recorded in `caps`. The caller accepts the result only when
 * exactly one of the recorded temps reached the output. */
const intoTemp = (node: ts.Expression, caps: Captured[]) => (L: Lowerer, lower: () => IrExpr, to?: IrType): IrExpr => {
  // (What a void call gave, beside what the place holds of it.)
  const apart = to === undefined ? null : keptApart(L, node, to);
  if (apart !== null && apart.decl !== null && apart.kept !== null) {
    caps.push({ id: (apart.kept as IrExpr & { kind: "varRef" }).localId, type: apart.kept.type, kept: apart.kept });
    return { kind: "seqExpr", stmts: [apart.decl], result: apart.stored, type: apart.stored.type, loc: apart.stored.loc };
  }
  const v = apart?.stored ?? lower();
  // A bare unit value has no standalone slot (GH #107): no temp, and the
  // caller sees no capture for this lowering.
  if (isUnitType(v.type) || v.type.kind === "void") return v;
  const t = L.declareHiddenLocal("%asg.val", v.type);
  caps.push({ id: t.id, type: v.type });
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: t.id, init: v, loc: v.loc }],
    result: { kind: "varRef", localId: t.id, type: v.type, loc: v.loc },
    type: v.type,
    loc: v.loc,
  };
};

function countVarDecls(node: unknown, ids: ReadonlySet<string>): { n: number; last: string | undefined } {
  let n = 0;
  let last: string | undefined;
  const walk = (x: unknown): void => {
    if (x === null || typeof x !== "object") return;
    if (Array.isArray(x)) {
      for (const y of x) walk(y);
      return;
    }
    const o = x as Record<string, unknown>;
    if (o.kind === "varDecl" && typeof o.localId === "string" && ids.has(o.localId)) {
      n++;
      last = o.localId;
    }
    for (const k in o) if (k !== "loc" && k !== "type") walk(o[k]);
  };
  walk(node);
  return { n, last };
}

/** `o.k = v` / `a[i] = v` in VALUE position (`tree = cached[i] = f()`,
 * `hit || (cache[s] = fn(s))`, `ok && (res[k] = v)`): the statement
 * lowering of the same assignment -- its receiver/key-before-value order
 * (GH #194) and every write path and fence -- with the stored value kept
 * in a temp the expression yields (JS's assignment value is the right-
 * hand side's value; the temp is that value in the slot's representation,
 * the stance of the variable form's assignExpr). Null when the write
 * needs control flow, or its value is not exactly one straight-line
 * capture (a unit right-hand side, a write that lowers the value twice):
 * the caller's fence names it then. */
export function lowerMemberAssignValue(L: Lowerer, expr: ts.BinaryExpression): IrExpr | null {
  const loc = locOf(expr);
  const caps: Captured[] = [];
  capturedValues.set(expr.right, intoTemp(expr.right, caps));
  let stmt: IrStmt;
  try {
    stmt = L.lowerExprStatement(expr);
  } finally {
    capturedValues.delete(expr.right);
  }
  requireSeqExprBody(L, expr, stmt);
  const { n, last } = countVarDecls(stmt, new Set(caps.map((c) => c.id)));
  const local = caps.find((c) => c.id === last);
  if (n !== 1 || last === undefined || !local) {
    L.unsupported("SC1090", expr, `assignment to a member or element as an expression whose stored value is not one straight-line value here (${n} value captures${caps.length === 0 ? ", the value has no slot" : ""}) — write it as a statement`);
  }
  return {
    kind: "seqExpr",
    stmts: [stmt],
    result: local.kept ?? { kind: "varRef", localId: last, type: local.type, loc },
    type: local.type,
    loc,
  };
}

/** A member or element write in VALUE position rides a seqExpr: its own
 * guards (`if`) may ride inside the expression on the WasmGC lanes (the
 * backend emits a seqExpr's statements as a body; the validator's
 * seqIfOk), outside async and generator bodies, whose suspension rewrite
 * splices a seqExpr as straight-line statements. Anything else refuses
 * by name at `expr`. */
export function requireSeqExprBody(L: Lowerer, expr: ts.Node, stmt: IrStmt): void {
  const suspends = L.ctx.isAsync === true || (L.ctx.generator ?? null) !== null;
  const ifOk = !suspends;
  const kinds: string[] = [];
  const collect = (st: IrStmt): void => {
    if (st.kind === "block") st.body.forEach(collect);
    else if (st.kind === "if" && ifOk) {
      st.then.forEach(collect);
      st.else_?.forEach(collect);
    } else if (!seqExprSafeStmt(st)) kinds.push(st.kind);
  };
  collect(stmt);
  if (kinds.length > 0) {
    L.unsupported("SC1090", expr, `assignment to a member or element as an expression where the write needs control flow (${[...new Set(kinds)].join(", ")}${suspends ? ", in an async or generator body" : ""}) — write it as a statement`);
  }
}

/** Whether a lowered statement can live inside a seqExpr — the
 * validator's straight-line set (writes and effect expressions only; the
 * C emission point is mid-expression, so no control flow, no jumps).
 * Blocks check their bodies recursively. */
export function seqExprSafeStmt(s: IrStmt): boolean {
  switch (s.kind) {
    case "varDecl":
    case "assign":
    case "exprStmt":
    case "fieldSet":
    case "recordSet":
    case "recordKeySet":
    case "arraySet":
    case "bytesSet":
      return true;
    case "block":
      return s.body.every(seqExprSafeStmt);
    default:
      return false;
  }
}
