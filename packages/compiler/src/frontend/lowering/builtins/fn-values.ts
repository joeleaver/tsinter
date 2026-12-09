/* perf_hooks' `performance` calls, and builtin functions read as values
 * (`Date.now`, the console methods, `performance.now.bind(performance)`):
 * one memoized lifted function per form. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { F64, IrExpr, STRING, SrcLoc, VOID, funcOf } from "../../../ir/nodes.js";
import { guardConsoleValue } from "../console-swap.js";
import { builtinImportOf } from "./imports.js";

/** True for any spelling of node:perf_hooks' `performance` object — the
   * named import binding, a namespace/default-import member, the require
   * twins (all through the shared builtin tables), or the GLOBAL Node
   * exposes without any import (the module export and the global are one
   * value; provenance-checked like console/process, so the bare
   * identifier and the globalThis.performance member both land here and
   * a user's own `performance` binding never does). */
  export function isPerfHooksPerformanceExpr(L: Lowerer, node: ts.Expression): boolean {
    if (L.isStdlibGlobal(node, "performance")) return true;
    if (ts.isIdentifier(node)) {
      const bi = builtinImportOf(L, node);
      return bi !== null && bi.module === "perf_hooks" && bi.member === "performance";
    }
    if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
      const bi = L.builtinMemberOf(node);
      return bi !== null && bi.module === "perf_hooks" && bi.member === "performance";
    }
    return false;
  }

/** The node:perf_hooks spoke: `performance.now()` reads the runtime's
   * monotonic clock anchored at process start — Node's timeOrigin for a
   * compiled program, fractional milliseconds — and
   * `performance.now.bind(performance)` (the mockable-clock idiom's
   * getTimestamp) is the same clock as a plain () => number function
   * value. Other members on the performance object fence by name; null
   * for non-perf_hooks callees (the call chain keeps trying). */
  export function lowerPerfHooksCall(L: Lowerer, expr: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    if (access.questionDotToken) return null;
    const loc = locOf(expr);
    if (access.name.text === "now" && isPerfHooksPerformanceExpr(L, access.expression)) {
      if (expr.arguments.length !== 0) {
        L.noLowering("performance.now with arguments", expr, "Node's performance.now takes none");
      }
      return { kind: "libCall", fn: "perf.now", args: [], type: F64, loc };
    }
    if (
      access.name.text === "bind" &&
      ts.isPropertyAccessExpression(access.expression) &&
      !access.expression.questionDotToken &&
      access.expression.name.text === "now" &&
      isPerfHooksPerformanceExpr(L, access.expression.expression)
    ) {
      if (expr.arguments.length !== 1 || !isPerfHooksPerformanceExpr(L, expr.arguments[0]!)) {
        L.noLowering(
          "this performance.now.bind form",
          expr,
          "performance.now.bind(performance) is the lowered function-value spelling",
        );
      }
      return {
        kind: "closure",
        fnName: perfNowFnValueOf(L),
        captures: [],
        type: funcOf([], F64),
        loc,
      };
    }
    if (isPerfHooksPerformanceExpr(L, access.expression)) {
      L.noLowering(
        `perf_hooks performance.${access.name.text}`,
        expr,
        "performance.now() — and its .bind(performance) function value — is the lowered surface",
      );
    }
    return null;
  }

/** `Date.now` and `console.error` / `console.log` read as function VALUES
   * (paperclip's `now: () => number = Date.now` and `notify: (message:
   * string) => void = console.error` defaults): one memoized lifted function
   * per form — `Date.now` the clock read, the console methods a one-string
   * call (the slot's own signature; other slot types keep the fence). Every
   * read of one form is the same function, so identity compares agree with
   * themselves. Null otherwise. */
  export function lowerBuiltinFnValue(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken) return null;
    const p = expr.parent;
    if (p !== undefined && ts.isCallExpression(p) && p.expression === expr) return null;
    const loc = locOf(expr);
    const hl: SrcLoc = { file: "<builtin>", start: 0, end: 0 };
    if (L.stdlibGlobalMember(expr, "Date") === "now") {
      const name = "%date.now.value";
      if (!L.liftedFns.some((f) => f.name === name)) {
        L.liftedFns.push({ name, params: [], returnType: F64, locals: [], body: [{ kind: "return", value: { kind: "libCall", fn: "date.now", args: [], type: F64, loc: hl }, loc: hl }], loc: hl });
      }
      return { kind: "closure", fnName: name, captures: [], type: funcOf([], F64), loc };
    }
    const member = L.stdlibGlobalMember(expr, "console");
    if (member === "error" || member === "log") {
      const ctx = L.checker.getContextualType(expr);
      const want = ctx ? L.mapTypeOf(ctx) : null;
      if (want?.kind !== "func" || want.params.length !== 1 || want.params[0]!.kind !== "string" || want.ret.kind !== "void" || want.rest === true) return null;
      const name = `%console.${member}.value`;
      if (!L.liftedFns.some((f) => f.name === name)) {
        L.liftedFns.push({
          name,
          params: [{ localId: "m.0", name: "message", type: STRING }],
          returnType: VOID,
          locals: [{ id: "m.0", name: "message", type: STRING, mutable: false }],
          body: [
            { kind: "exprStmt", expr: { kind: "intrinsic", name: member === "log" ? "console.log" : "console.error", args: [{ kind: "varRef", localId: "m.0", type: STRING, loc: hl }], type: VOID, loc: hl }, loc: hl },
            { kind: "return", value: null, loc: hl },
          ],
          loc: hl,
        });
      }
      return guardConsoleValue(L, expr, member, { kind: "closure", fnName: name, captures: [], type: funcOf([STRING], VOID), loc }, loc);
    }
    return null;
  }

/** The memoized () => number lifted wrapper behind
   * performance.now.bind(performance): a plain function value over the
   * same perf.now libCall. */
  function perfNowFnValueOf(L: Lowerer): string {
    const name = "%perf.now.value";
    if (!L.liftedFns.some((f) => f.name === name)) {
      const loc: SrcLoc = { file: "<builtin>", start: 0, end: 0 };
      L.liftedFns.push({
        name,
        params: [],
        returnType: F64,
        locals: [],
        body: [{ kind: "return", value: { kind: "libCall", fn: "perf.now", args: [], type: F64, loc }, loc }],
        loc,
      });
    }
    return name;
  }
