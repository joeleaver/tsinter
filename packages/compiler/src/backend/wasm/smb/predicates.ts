/* The resumable lowering's generic IR predicates (statemachine.ts):
 * whether a node or a body holds a suspension, a module wait, an
 * await on a dyn value, a self reference or a return, and the
 * statement kinds that end a dispatch state. */
import type { WStmt } from "./wir.js";

/* ── generic IR predicates ─────────────────────────────────────────────── */

/** Every node kind that SUSPENDS. `async.hop` is the frontend's `await
 * <non-thenable>` (one microtask turn, no promise); `async.awaitDyn` is
 * the checked-dynamic sibling this pass declines; `module.await` is the
 * loader's dependency wait, which only suspends when the dependency is
 * still pending but is a state split either way.
 *
 * `yieldExpr` joins the set ahead of any generator lowering (increment
 * 19's yield-lowering unit, staged before `classifySuspension`/
 * `lowerSuspension` grow their own generator arms — see that unit's
 * notes): currently INERT, not yet load-bearing. `yieldExpr` is
 * frontend-fenced to generator bodies only (nodes.ts's own doc comment),
 * and no generator body reaches this pass today (the per-function skip
 * in `lowerResumableFunctions` below), so nothing walks a subtree
 * containing one yet. Recognizing it here now (rather than alongside
 * `classifySuspension`) is what lets `HOIST_SLOTS`'s new `genResume`
 * entry actually find a NESTED yield inside a genResume argument once
 * generators do reach this pass (yield*'s forwarding loop nests one
 * exactly there) — `hasSuspension` has to see it before hoisting can act
 * on it. */
export function isSuspensionNode(rec: Record<string, unknown>): boolean {
  const kind = rec["kind"];
  if (kind === "awaitExpr" || kind === "awaitUnionExpr" || kind === "yieldExpr") return true;
  if (isModuleAwaitNode(rec)) return true;
  return kind === "libCall" && (rec["fn"] === "async.hop" || rec["fn"] === "async.awaitDyn");
}

export function isModuleAwaitNode(rec: Record<string, unknown>): boolean {
  return rec["kind"] === "intrinsic" && rec["name"] === "module.await";
}

/** A generic kind-keyed scan, the may-throw walk's shape: the IR is plain
 * JSON, so a predicate over `kind` stays correct as nodes grow fields. */
export function anyNode(node: unknown, pred: (rec: Record<string, unknown>) => boolean): boolean {
  if (Array.isArray(node)) return node.some((item) => anyNode(item, pred));
  if (node === null || typeof node !== "object") return false;
  const rec = node as Record<string, unknown>;
  if (pred(rec)) return true;
  for (const key of Object.keys(rec)) {
    if (key === "loc" || key === "type") continue;
    if (anyNode(rec[key], pred)) return true;
  }
  return false;
}

export function hasSuspension(node: unknown): boolean {
  return anyNode(node, isSuspensionNode);
}

export function hasModuleAwait(node: unknown): boolean {
  return anyNode(node, isModuleAwaitNode);
}

export function hasAwaitDyn(node: unknown): boolean {
  return anyNode(node, (rec) => rec["kind"] === "libCall" && rec["fn"] === "async.awaitDyn");
}

export function hasSelfRef(node: unknown): boolean {
  return anyNode(node, (rec) => rec["kind"] === "selfRef");
}

export function hasReturn(node: unknown): boolean {
  return anyNode(node, (rec) => rec["kind"] === "return");
}

/** Statement kinds that end a dispatch state: control leaves the switch
 * without falling into the next case. */
export function isTerminator(s: WStmt | undefined): boolean {
  if (s === undefined) return false;
  switch (s.kind) {
    case "return":
    case "throw":
    case "rethrow":
    case "break":
    case "continue":
    case "runtimeFence":
      return true;
    default:
      return false;
  }
}
