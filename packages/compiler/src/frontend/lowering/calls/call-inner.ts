/* lowerCallInner: the call dispatch, one lowerer per run of callee forms,
 * called in order. The forms live in siblings: call-early.ts (the prologue and
 * the forms ahead of every intrinsic), call-globals.ts (console, the global
 * functions, the static conversions), call-island.ts (island and
 * checked-dynamic calls), call-ident-builtins.ts (builtin bindings and stdlib
 * globals called by name), call-declared.ts (declared functions by name or
 * through a member), call-method.ts (method calls) and call-value.ts (the
 * callee as a value); call-callee.ts names the callee shapes. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isCallOfIdentifier, isCallThroughMember } from "./call-callee.js";
import { lowerCallThroughValue } from "./call-value.js";
import { lowerDeclaredFnCall, lowerMemberFnCall } from "./call-declared.js";
import { lowerCallPrologue, lowerEarlyCallForms } from "./call-early.js";
import { lowerConversionCall, lowerGlobalFnCall } from "./call-globals.js";
import { lowerStaticAliasCall } from "./static-alias.js";
import { lowerBuiltinBindingCall, lowerStaticGlobalFnCall } from "./call-ident-builtins.js";
import { lowerIslandCall } from "./call-island.js";
import { lowerArrayIterDrain } from "../containers/iter-drain.js";
import { lowerMemberMethodCall } from "./call-method.js";

export function lowerCallInner(L: Lowerer, expr: ts.CallExpression): IrExpr {
    // An ambient-global call, `import.meta.resolve`, `Error.captureStackTrace`
    // and the dynamic-arm callback scope (call-early.ts).
    {
      const prologue = lowerCallPrologue(L, expr);
      if (prologue !== undefined) return prologue;
    }
    const loc = locOf(expr);

    // The forms claimed before any intrinsic: ambient-undefined roots, nullish
    // receivers, createRequire, optional chains, `super` (call-early.ts).
    {
      const early = lowerEarlyCallForms(L, expr, loc);
      if (early !== undefined) return early;
    }

    // A call through a constant naming a library static (static-alias.ts).
    {
      const viaConstant = lowerStaticAliasCall(L, expr);
      if (viaConstant !== undefined) return viaConstant;
    }

    // console and the global functions (call-globals.ts).
    {
      const globalFn = lowerGlobalFnCall(L, expr, loc);
      if (globalFn !== undefined) return globalFn;
    }

    // `Array(...)`, String/Boolean/Number(x), `__island_eval` (call-globals.ts).
    {
      const conversion = lowerConversionCall(L, expr, loc);
      if (conversion !== undefined) return conversion;
    }

    // An array's keys() / entries() drained where it is made
    // (containers/iter-drain.ts). Before the island calls, which would take
    // the `any[]` of `Array(n).keys()`.
    if (ts.isPropertyAccessExpression(expr.expression)) {
      const drained = lowerArrayIterDrain(L, expr, expr.expression);
      if (drained !== null) return drained;
    }

    // Island and checked-dynamic calls (call-island.ts).
    {
      const island = lowerIslandCall(L, expr, loc);
      if (island !== undefined) return island;
    }

    // Builtin-module functions (fs, path, os, ...): named imports whose
    // binding resolves to a supported builtin specifier lower to `libCall`.
    // A user local shadowing an import has a different symbol and never
    // lands here. The fallback declarations make unsupported call forms
    // type errors; under @types/node the real (much wider) signatures
    // typecheck — options objects, omitted encodings, Buffer data — so the
    // supported form is fenced here per site. Members with no lowering at
    // all (fs.watch, os.cpus, ...) fence with the module-qualified name.
    if (isCallOfIdentifier(expr)) {
      // Builtin bindings and stdlib globals called by name (call-ident-builtins.ts).
      const viaBinding = lowerBuiltinBindingCall(L, expr, loc);
      if (viaBinding !== undefined) return viaBinding;
      const staticGlobal = lowerStaticGlobalFnCall(L, expr, loc);
      if (staticGlobal !== undefined) return staticGlobal;
    }

    // Declared functions called by name (call-declared.ts).
    {
      const declared = lowerDeclaredFnCall(L, expr, loc);
      if (declared !== undefined) return declared;
    }
    // Functions reached through a member: expandos, namespaces, CommonJS and
    // computed-export members (call-declared.ts).
    {
      const memberFn = lowerMemberFnCall(L, expr, loc);
      if (memberFn !== undefined) return memberFn;
    }
    // Method calls (call-method.ts); a form nothing lowers is refused there.
    if (isCallThroughMember(expr)) {
      return lowerMemberMethodCall(L, expr);
    }

    // Everything else: the callee as a value, called through (call-value.ts).
    return lowerCallThroughValue(L, expr, loc);
  }
