/* Which IR nodes suspend their function (an await or a yield), and the scan
 * that finds one in a subtree. Both sides ask: the backend to split a
 * function into states, the frontend to keep a suspension out of a
 * conditional position. */

/** Every node kind that SUSPENDS. `async.hop` is the frontend's `await
 * <non-thenable>` (one microtask turn, no promise); `async.awaitDyn` is
 * the checked-dynamic sibling the resumable pass declines; `module.await` is the
 * loader's dependency wait, which only suspends when the dependency is
 * still pending but is a state split either way. */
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
