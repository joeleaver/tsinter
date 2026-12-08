/* Promise handler slots (calls/promise-methods.ts): an inline handler's
 * jsval parameters, and the refusal of a handler holding undefined. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";

/** Marks an INLINE then-handler's unannotated identifier parameters for
   * the island-handle (jsval) binding type — paramShape's early-out. Only
   * the inline arrow/function forms qualify: a handler VALUE keeps its own
   * declared signature (and the settled-type equality check below). */
  export function markJsvalHandlerParams(L: Lowerer, handler: ts.Expression): void {
    let e = handler;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (!ts.isArrowFunction(e) && !ts.isFunctionExpression(e)) return;
    for (const p of e.parameters) {
      if (ts.isIdentifier(p.name) && p.type === undefined && !p.dotDotDotToken && !p.initializer) {
        L.jsvalParamOverrides.add(p);
      }
    }
  }

/** GH #104 (SEMANTICS.md S119): a then/finally handler slot holding
 * undefined, which Node treats as an absent handler (the value passes
 * through) — this tier decides the handler statically, so it stops by name. */
export const PROMISE_HANDLER_UNDEF = "a promise handler holding undefined (Node treats it as absent and passes the settlement through — SEMANTICS.md S119)";
