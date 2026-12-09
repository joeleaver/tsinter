/* Timer handle methods (Timeout), and console.log detection. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, IrExpr } from "../../../ir/nodes.js";

/** True when `node`'s checker type is the timer `Timeout` handle (the
   * fallback's `Timeout` or @types/node's `NodeJS.Timeout`) — provenance,
   * not name, so a user's own `Timeout` never matches. The handle maps to
   * f64, so the method calls below can't tell it from a plain number by IR
   * type alone; this is the discriminator. */
  export function isTimerHandleTyped(L: Lowerer, node: ts.Expression, name: "Timeout" | "Immediate"): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== name) return false;
    return L.checker.declarationsOf(sym).some(
      (d) => ts.isInterfaceDeclaration(d) && L.isStdlibFile(d.getSourceFile()),
    );
  }

  function isTimeoutTyped(L: Lowerer, node: ts.Expression): boolean {
    return isTimerHandleTyped(L, node, "Timeout");
  }

/** `t.unref()` / `t.ref()` / `t.hasRef()` on a Timeout handle — loop-
   * liveness bookkeeping over the numeric timer id (the handle is f64).
   * unref/ref return the handle for chaining (Node); hasRef returns a
   * bool. `refresh` and the rest of @types/node's Timeout surface fence.
   * Null when the receiver isn't a Timeout handle. */
  export function lowerTimeoutMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    // `t.unref?.()` (the defensive optional CALL — mdns's timer.unref?.())
    // is the plain call: the method always exists on a Timeout handle. A
    // `t?.unref()` receiver guard is real narrowing and stays with the
    // chain machinery.
    if (access.questionDotToken) return null;
    const isTimeout = isTimeoutTyped(L, access.expression);
    const isImmediate = !isTimeout && isTimerHandleTyped(L, access.expression, "Immediate");
    if (!isTimeout && !isImmediate) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if ((name === "unref" || name === "ref") && call.arguments.length === 0) {
      const handle = L.lowerExprExpecting(access.expression, F64);
      const fn = isImmediate
        ? name === "unref" ? "timers.immediateUnref" : "timers.immediateRef"
        : name === "unref" ? "timers.unref" : "timers.ref";
      // Returns the handle for chaining (`setTimeout(...).unref()` — Node
      // returns the Timeout/Immediate); the libCall yields the f64 back.
      return { kind: "libCall", fn, args: [handle], type: F64, loc };
    }
    if (name === "hasRef" && call.arguments.length === 0) {
      const handle = L.lowerExprExpecting(access.expression, F64);
      const fn = isImmediate ? "timers.immediateHasRef" : "timers.hasRef";
      return { kind: "libCall", fn, args: [handle], type: BOOL, loc };
    }
    if (name === "refresh" && call.arguments.length === 0 && !isImmediate) {
      // Re-arms to now + the original delay; yields the handle back for
      // chaining, like unref/ref.
      const handle = L.lowerExprExpecting(access.expression, F64);
      return { kind: "libCall", fn: "timers.refresh", args: [handle], type: F64, loc };
    }
    L.noLowering(
      `${isImmediate ? "Immediate" : "Timeout"}.${name}`,
      call,
      isImmediate
        ? "unref(), ref(), and hasRef() are the supported Immediate methods"
        : "unref(), ref(), hasRef(), and refresh() are the supported Timeout methods",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

export function isConsoleLog(L: Lowerer, call: ts.CallExpression): boolean {
    return consoleCallMember(L, call) === "log";
  }

/** The console member of a `console.<member>(...)` call, for the lowered
   * set: "log"/"info"/"debug" (stdout — Node's info and debug ARE log
   * under other names), and "error"/"warn" (both stderr — Node's warn IS
   * error under another name; the output is identical). Provenance-checked
   * like every stdlib global. Null for anything else (console.table, a
   * user's own console binding, ...). */
  export function consoleCallMember(
    L: Lowerer,
    call: ts.CallExpression,
  ): "log" | "info" | "debug" | "error" | "warn" | null {
    if (!ts.isPropertyAccessExpression(call.expression)) return null;
    const access = call.expression;
    if (access.questionDotToken || call.questionDotToken) return null;
    const name = access.name.text;
    if (name !== "log" && name !== "info" && name !== "debug" && name !== "error" && name !== "warn") return null;
    return L.isStdlibGlobal(access.expression, "console") ? name : null;
  }
