/* Node's detectCycles (lib/internal/util/comparisons.js), for a program
 * that deep-compares a type with getters (GH #884). Each top-level
 * comparison there has a cycle memo of its own, and the first one in the
 * process that throws is run a second time: a getter's throw and the stack
 * overflow of two equal cycles alike. Getters show both. The state is the
 * wasm backend's (assembler/assert/compare-owner.ts); this wraps each
 * comparison in what sets it aside, retries, and puts it back. */
import {
  BOOL, CAUGHT, VOID, typeKey,
  type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc,
} from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { eachNode } from "../thenables/settle-points.js";
import { reachesCycle } from "./getter-runs.js";

type StateFn = "assert.compareOpen" | "assert.compareOverflowed" | "assert.compareRetry" | "assert.compareClose";

/** Defines `%assert.compare.<n>(a, b)` once per type and kind. */
function compareHelper(L: Lowerer, kind: "owning" | "memo", t: IrType, compare: string, loc: SrcLoc, bodyOf: (x: {
  /** v = compare(a, b) */
  run: IrStmt;
  answer: IrStmt;
  state: (fn: StateFn, args?: IrExpr[]) => IrExpr;
  /** compareOpen for a first walk, or for one that has the memo. */
  open: (first: boolean) => IrExpr;
}) => IrStmt[]): string {
  const key = `assert.compare.${kind}:${typeKey(t)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.compare.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const state = (fn: StateFn, args: IrExpr[] = []): IrExpr =>
    ({ kind: "libCall", fn, args, type: fn === "assert.compareOpen" || fn === "assert.compareOverflowed" ? BOOL : VOID, loc });
  const params = [
    { localId: "a.0", name: "a", type: t },
    { localId: "b.0", name: "b", type: t },
  ];
  L.liftedFns.push({
    name,
    params,
    returnType: BOOL,
    locals: [
      ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      { id: "v.0", name: "v", type: BOOL, mutable: true },
      ...(kind === "owning" ? [{ id: "e.0", name: "e", type: CAUGHT, mutable: false }] : []),
    ],
    body: [
      { kind: "varDecl", localId: "v.0", init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      ...bodyOf({
        run: { kind: "assign", localId: "v.0", value: { kind: "call", callee: compare, args: [ref("a.0", t), ref("b.0", t)], type: BOOL, loc }, loc },
        answer: { kind: "return", value: ref("v.0", BOOL), loc },
        state,
        open: (first) => state("assert.compareOpen", [{ kind: "boolLit", value: first, type: BOOL, loc }]),
      }),
    ],
    loc,
  });
  return name;
}

/** One whole comparison of two `t` that can run getters. The first walk runs
 * without the memo while the process still has its retry; whether it does is
 * settled when the comparison starts, as in Node. */
export function owningCompareHelper(L: Lowerer, t: IrType, compare: string, loc: SrcLoc): string {
  return compareHelper(L, "owning", t, compare, loc, ({ run, answer, state, open }) => {
    const close: IrStmt = { kind: "exprStmt", expr: state("assert.compareClose"), loc };
    return [
      {
        kind: "if",
        cond: open(true),
        then: [
          {
            kind: "tryCatch",
            tryBody: [
              run,
              { kind: "if", cond: { kind: "unary", op: "!", operand: state("assert.compareOverflowed"), type: BOOL, loc }, then: [close, answer], else_: null, loc },
            ],
            catchBody: [],
            catchLocalId: null,
            finallyBody: null,
            loc,
          },
          { kind: "exprStmt", expr: state("assert.compareRetry"), loc },
        ],
        else_: null,
        loc,
      },
      {
        kind: "tryCatch",
        tryBody: [run],
        catchBody: [close, { kind: "rethrow", localId: "e.0", loc }],
        catchLocalId: "e.0",
        finallyBody: null,
        loc,
      },
      close,
      answer,
    ];
  });
}

/** One whole comparison of two `t` that runs no getter, so doesn't throw,
 * and can be walked twice unseen. The memo gives the answer (SEMANTICS.md
 * S056); a first walk without it only finds out whether Node's overflows
 * and spends the retry. */
function memoCompareHelper(L: Lowerer, t: IrType, compare: string, loc: SrcLoc): string {
  return compareHelper(L, "memo", t, compare, loc, ({ run, answer, state, open }) => {
    const act = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc });
    const spend: IrStmt = { kind: "if", cond: state("assert.compareOverflowed"), then: [act(state("assert.compareRetry"))], else_: null, loc };
    return [
      { kind: "if", cond: open(true), then: [run, spend], else_: null, loc },
      act(state("assert.compareClose")),
      act(open(false)),
      run,
      act(state("assert.compareClose")),
      answer,
    ];
  });
}

/** In a program with an owning comparison, makes every other top-level
 * comparison that uses the memo own it too: it may run inside a getter, and
 * equal cycles there spend the process's retry as well. */
export function ownComparisons(L: Lowerer, functions: readonly IrFunction[]): void {
  if (!functions.some((f) => f.name.startsWith("%assert.compare."))) return;
  const byName = new Map(functions.map((f) => [f.name, f]));
  for (const f of functions) {
    if (f.name.startsWith("%assert.deq.") || f.name.startsWith("%assert.compare.")) continue;
    eachNode(f.body, (n) => {
      const call = n as unknown as IrExpr;
      if (call.kind !== "call" || !call.callee.startsWith("%assert.deq.")) return;
      const t = byName.get(call.callee)!.params[0]!.type;
      if (reachesCycle(L, t)) call.callee = memoCompareHelper(L, t, call.callee, call.loc);
    });
  }
}
