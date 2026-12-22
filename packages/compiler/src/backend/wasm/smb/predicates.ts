/* The resumable lowering's generic IR predicates (statemachine.ts):
 * whether a node or a body holds a suspension (ir/suspension.ts), a
 * module wait, an await on a dyn value, a self reference or a return, and
 * the statement kinds that end a dispatch state. */
import { anyNode, isModuleAwaitNode } from "../../../ir/suspension.js";
import type { WStmt } from "./wir.js";

export { anyNode, hasSuspension } from "../../../ir/suspension.js";

/* ── generic IR predicates ─────────────────────────────────────────────── */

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
