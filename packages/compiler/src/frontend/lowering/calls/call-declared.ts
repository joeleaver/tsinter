/* Calls of declared functions, by name or through a member: type guards,
 * mixins, direct calls, expandos, namespaces and CommonJS members
 * (lowerCallInner, calls/call-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { usesThis } from "../objmodel/es5-analysis.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { lowerStaticMethodCall } from "../classes/statics.js";
import { ambientNsRootOf, ambientUndefinedFnSymbolOf, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse, fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { expandoMemberRead } from "../lower-expando.js";
import { widthSpecializedCall } from "../width-instances.js";
import { armBindingCall } from "./arm-binding-calls.js";
import { reconcileOverloadReturn } from "./call.js";
import { omittedArgFor } from "./params.js";
import { spreadNeedsRuntimeArity } from "./spread-args.js";
import { lowerCaughtPredicateCall } from "./type-tests.js";

/** Calls of a declared function by name: a type-guard call on a catch
 * binding, a mixin call in value position, and the direct call of a
 * top-level function (generic instances included). Undefined for any other
 * call. */
export function lowerDeclaredFnCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
  // A TYPE-GUARD call on a catch binding (`isErrnoException(err)` —
  // `(x: unknown) => x is T` with a single-return body): the caught
  // snapshot cannot cross a call boundary (KEEP NARROW), so the
  // predicate's return expression inlines HERE with the parameter bound
  // to the caught local — every caught lowering (instanceof, `in`,
  // typeof tests) applies inside it, tsc's call-site narrowing types
  // the guarded branch, and a body construct with no caught lowering
  // fences per site at its own location.
  if (ts.isIdentifier(expr.expression) && expr.arguments.length === 1) {
    const caughtArg = L.caughtLocalOf(expr.arguments[0]!);
    if (caughtArg) {
      const inlined = lowerCaughtPredicateCall(L, expr, caughtArg);
      if (inlined) return inlined;
    }
  }

  // A MIXIN call in value position (`const Thing1 = Tagged(Derived)`,
  // an argument, a log): the value is the per-call-site instantiation's
  // immortal class object — everything downstream (construction,
  // statics, extends, instanceof, identity) rides the classval
  // machinery unchanged (lower-mixins.ts). Non-mixin callees fall
  // through untouched; a recognized mixin with an unsupported argument
  // or position fences by name inside.
  if (ts.isIdentifier(expr.expression)) {
    const mixinInfo = L.mixinCallClassInfoOf(expr);
    if (mixinInfo) return L.classValueRef(mixinInfo, expr);
  }

  // Direct call of a top-level declared function: the fast path (no
  // closure object, plain C call). Generic functions route through
  // monomorphization (the call targets a per-instantiation instance).
  if (ts.isIdentifier(expr.expression) && !L.isSelfReference(expr.expression)) {
    // A JS spread argument the compile-time completion cannot take (a
    // fixed position, a dynamic rest slot) sends the call down the
    // VALUE path — the runtime-arity lane (lowerSpreadArgsCall) boxes
    // the declaration's value and applies through a runtime-built
    // argument list. Typed .ts spreads keep completeArgs' rest packing.
    const jsSpreadArgs =
      expr.arguments.some((a) => ts.isSpreadElement(a)) && isJsSourceFile(expr.getSourceFile());
    if (L.isTopLevelFnSymbol(expr.expression) && !L.peekLocal(expr.expression)) {
      // `import g = N.f; g()` — the alias's own source-order guards
      // (a no-op for every non-import= binding).
      fenceEarlyAliasUse(L, expr.expression, expr);
      const generic = L.genericFnOf(expr.expression);
      // An implicit-any JS function spread-forwarded into: per-site
      // monomorphization has no slot for a runtime-length argument
      // list — the value path's boxed thunk delivers JS arity instead.
      if (generic && !(jsSpreadArgs && generic.implicitParams)) return L.lowerGenericCall(expr, generic);
      const sig = generic ? null : L.fnSigOf(expr.expression);
      if (sig && !(jsSpreadArgs && spreadNeedsRuntimeArity(sig.params, expr.arguments))) {
        // GH #109: a class instance or wider record argument keeps its
        // identity through a per-site instance (widthSpecializedCall).
        const spec = widthSpecializedCall(L, expr, sig, loc);
        if (spec) return reconcileOverloadReturn(L, expr, spec);
        L.noteEdge(sig.name);
        const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
        return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
      }
      // An ambient `declare function` nothing defines: Node evaluates
      // the callee first and throws ReferenceError before any argument
      // runs — undefRead reproduces it exactly (the ambient-namespace
      // callee stance; arguments never lower, Node never evaluates
      // them). The result type is what the use site sees; a VOID,
      // unmappable, or unregistered-class result takes the F64 dummy
      // (the read always throws first, so the dummy is never observed).
      if (ambientUndefinedFnSymbolOf(L, expr.expression)) {
        const mapped = L.mapTypeOf(L.typeOf(expr));
        const t =
          mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
        return nsUndefRead(L, expr.expression.text, expr, t);
      }
    }
    // Calls through a generic function value BINDING (`const f = <T>(x:
    // T) => x; f(1)`): the binding provably holds its initializer
    // forever (never-reassigned — bindingGenericFnInfoOf's fences), so
    // the call monomorphizes against it exactly like a generic function
    // declaration and the binding is never read. Symbol identity does
    // the discrimination — a shadowing local has its own symbol, and
    // registered bindings never declare locals or globals. Implicit-any
    // JS bindings spread-forwarded into skip to the value path (the
    // runtime-arity lane), like the declaration form above.
    {
      const generic = L.genericFnOf(expr.expression);
      if (generic && !(jsSpreadArgs && generic.implicitParams)) return L.lowerGenericCall(expr, generic);
      // U2a: a `const`-bound function literal called with an argument on
      // the dynamic arm (arm-binding-calls.ts).
      const armed = armBindingCall(L, expr, loc);
      if (armed !== null) return armed;
    }
  }
  return undefined;
}

/** Calls of a function reached through a member: an expando member, a
 * namespace-qualified function, a CommonJS namespace member, and a member a
 * module added to its computed whole export. Undefined for any other call. */
export function lowerMemberFnCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
  // Expando member calls (`example.isFoo('test')` after `example.isFoo
  // = fn`): read the member's global and call through the value —
  // lower-expando.ts owns the member storage.
  if (
    (ts.isPropertyAccessExpression(expr.expression) || ts.isElementAccessExpression(expr.expression)) &&
    !expr.expression.questionDotToken
  ) {
    const callee = expandoMemberRead(L, expr.expression);
    if (callee) {
      if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
      const params = callee.type.params;
      const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
      for (let i = args.length; i < params.length; i++) {
        const absent = omittedArgFor(L, params[i]!, loc);
        if (!absent) {
          L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
        }
        args.push(absent);
      }
      return { kind: "callValue", callee, args, type: callee.type.ret, loc };
    }
  }
  // Namespace-qualified calls (`N.f(1)`, `A.B.g()`, calls through
  // import= alias chains): the member resolves like a bare identifier —
  // the direct path when a signature exists (generic instantiation
  // included), the ordinary call-through-value otherwise. Guarded by the
  // namespace source-order fences (namespaces/order-fences.ts).
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    !expr.expression.questionDotToken &&
    ts.isIdentifier(expr.expression.name)
  ) {
    const nsMember = nsMemberIdentOf(L, expr.expression);
    if (nsMember) {
      // A builtin RE-EXPORT FACADE member (`import * as assert from
      // "./facade.js"` over `export { ok } from "node:assert"` —
      // a universal re-export facade): builtinMemberOf's alias chase
      // resolves the builtin module/member, and the spokes own the call
      // exactly as a direct builtin import. Ordinary user-module
      // members answer null there and resolve below.
      const facadeServed = L.lowerNamespaceBuiltinCall(expr, expr.expression);
      if (facadeServed) return facadeServed;
      const memberSym = L.checker.getSymbolAtLocation(nsMember);
      if (memberSym) fenceEarlyNsMemberRef(L, expr.expression, memberSym);
      // Node calls `ns.f()` with the namespace object as `this`; the
      // direct call below passes none, so a callee whose own body reads
      // `this` refuses by name (an arrow's `this` is lexical, unaffected).
      {
        const impl = L.resolveValueSymbol(nsMember);
        const d = impl ? L.checker.declarationsOf(impl)[0] : undefined;
        const init = d && ts.isVariableDeclaration(d) && d.initializer ? d.initializer : undefined;
        const fn = d && ts.isFunctionDeclaration(d) ? d : init && ts.isFunctionExpression(init) ? init : undefined;
        if (fn && fn.body && usesThis(fn)) {
          L.unsupported(
            "SC1090",
            expr,
            `calling '${nsMember.text}' through its namespace when its body reads 'this' (Node passes the namespace object as 'this')`,
          );
        }
      }
      const generic = L.genericFnOf(nsMember);
      if (generic) return L.lowerGenericCall(expr, generic);
      const sig = L.fnSigOf(nsMember);
      if (sig) {
        L.noteEdge(sig.name);
        const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
        return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
      }
      let callee = L.lowerExpr(nsMember);
      if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
      if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
      const params = callee.type.params;
      const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
      for (let i = args.length; i < params.length; i++) {
        const absent = omittedArgFor(L, params[i]!, loc);
        if (!absent) {
          L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
        }
        args.push(absent);
      }
      return { kind: "callValue", callee, args, type: callee.type.ret, loc };
    }
    // An AMBIENT namespace callee (`M.f()` where only `declare
    // namespace M` exists): Node evaluates the callee first and throws
    // ReferenceError before any argument runs — undefRead reproduces it
    // exactly (arguments never lower; Node never evaluates them).
    const ambientRoot = ambientNsRootOf(L, expr.expression.expression);
    if (ambientRoot !== null) {
      // The result type is what the use site sees; a VOID, unmappable,
      // or unregistered-class result takes the F64 dummy (the read
      // always throws first, so the dummy is never observed — tsc keeps
      // void results out of value positions).
      const mapped = L.mapTypeOf(L.typeOf(expr));
      const t =
        mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
      return nsUndefRead(L, ambientRoot.text, expr, t);
    }
  }
  // CommonJS namespace member calls (`lib.double(5)` where lib is
  // `const lib = require("./lib.js")`): the export table is alias
  // plumbing, so the member call IS a call of the exporter's declaration
  // — the direct path when a signature exists (generic instantiation
  // included), the ordinary call-through-value otherwise (func-typed
  // export globals).
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    !expr.expression.questionDotToken &&
    L.cjsLocalModuleBindingOf(expr.expression.expression)
  ) {
    // A binding whose dep is a class-expression WHOLE export
    // (`module.exports = class {…}`): `C.describe()` is a STATIC call
    // on that class — the static machinery answers before the member
    // delegation below resolves `describe` as a bare name (which no
    // binding form supports).
    const viaStatic = lowerStaticMethodCall(L, expr, expr.expression);
    if (viaStatic) return viaStatic;
    const nameId = expr.expression.name;
    if (!ts.isIdentifier(nameId)) {
      L.unsupported("SC1090", nameId, "private-named module members");
    }
    const generic = L.genericFnOf(nameId);
    if (generic) return L.lowerGenericCall(expr, generic);
    const sig = L.fnSigOf(nameId);
    if (sig) {
      L.noteEdge(sig.name);
      const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
      return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
    }
    let callee = L.lowerExpr(nameId);
    if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
    if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
    const params = callee.type.params;
    const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
    for (let i = args.length; i < params.length; i++) {
      const absent = omittedArgFor(L, params[i]!, loc);
      if (!absent) {
        L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
      }
      args.push(absent);
    }
    return { kind: "callValue", callee, args, type: callee.type.ret, loc };
  }
  // A member a module added to its computed whole export after the
  // replacement (`pc.createColors(true)` — Lowerer.computedExportExpando):
  // a call through that member's own export storage.
  if (ts.isPropertyAccessExpression(expr.expression) && !expr.questionDotToken && !expr.arguments.some((a) => ts.isSpreadElement(a))) {
    let callee = L.computedExportExpando(expr.expression);
    if (callee !== null) {
      if (callee.type.kind === "dyn") {
        const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
        return { kind: "dynCall", callee, calleeName: expr.expression.getText(), args, type: DYN, loc };
      }
      if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
      if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
      const params = callee.type.params;
      const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
      for (let i = args.length; i < params.length; i++) {
        const absent = omittedArgFor(L, params[i]!, loc);
        if (!absent) L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
        args.push(absent);
      }
      return { kind: "callValue", callee, args, type: callee.type.ret, loc };
    }
  }
  return undefined;
}
