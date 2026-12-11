/* Function and class values, `this`, `super` and `new` (lowerExprInner,
 * exprs/expr-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, JSVAL, SrcLoc } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import {
  sloppyTsScript,
  libCallbackUndefinedThis,
  builtinListenerThis,
  refuseListenerThis,
  refuseSloppyThis,
  explicitThisParam,
} from "./this-arguments.js";

/** Function and class values and the receiver forms: arrows and function
 * expressions, class expressions, instantiation expressions, `this`, `super`
 * and `new`. Undefined for any other expression. */
export function lowerFunctionValueForm(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return L.lowerLambda(expr);
  }
  // `class {…}` in expression position: a class definition plus a
  // classRef over it (top-level evaluation positions only — each
  // evaluation mints a distinct class in JS, and the immortal class
  // object is exact exactly when the expression evaluates once).
  if (ts.isClassExpression(expr)) {
    return L.lowerClassExpression(expr);
  }
  // `identity<number>` / `Box<number>` — an INSTANTIATION EXPRESSION (a
  // generic function or class reference with explicit type arguments, in
  // value position): the expression's own checker type is the
  // substituted signature, so it pins the instance like a
  // contextually-typed reference. For a generic CLASS the value is the
  // instantiation's class object (classRef — construction, statics,
  // identity and instanceof through it ride the classval machinery).
  if (ts.isExpressionWithTypeArguments(expr) && ts.isIdentifier(expr.expression)) {
    const gfn = L.genericFnOf(expr.expression);
    if (gfn) return L.lowerGenericFnValue(expr, gfn);
    const clsSym = L.resolveValueSymbol(expr.expression);
    const cls = clsSym ? L.classBySymbol.get(clsSym) : undefined;
    if (cls?.generic) {
      const t = L.typeOf(expr);
      const mapped = L.mapTypeOf(t);
      const instInfo = mapped?.kind === "classval" ? L.classes.get(mapped.className) : undefined;
      if (!instInfo) L.badType(expr, t);
      return L.classValueRef(instInfo, expr);
    }
  }
  if (expr.kind === ts.SyntaxKind.ThisKeyword) {
    // Only arrows can see an enclosing method's `this` (JS lexical-this);
    // `this` in plain nested functions is already a tsc error under
    // noImplicitThis, so the generic scope walk here is preflight-safe.
    const local = L.resolveThis();
    if (local) {
      const ref: IrExpr = { kind: "varRef", localId: local.id, type: local.type, loc };
      // a TypeScript plain function's captured receiver (FnCtx.lexThis,
      // a dyn local) is the program's one dynamic value
      if (local.type.kind === "dyn" && L.sharedDynamic && !isJsSourceFile(expr.getSourceFile())) {
        if (sloppyTsScript(expr.getSourceFile())) refuseSloppyThis(L, expr);
        if (builtinListenerThis(L, expr)) refuseListenerThis(L, expr);
        return { kind: "jsMarshal", value: ref, type: JSVAL, loc };
      }
      return ref;
    }
    // `this` in a plain JS FUNCTION (not a method): the AMBIENT
    // RECEIVER (libCall dyn.this — scr_dyn_this_get). Firing sites bind
    // the emitting handle around each listener call (Node calls
    // listeners with `this` === the server/socket/req/res:
    // `server.listen(0, function() { this.address().port })`), dyn OBJ
    // method dispatch binds the object, and apply/call bind their
    // thisArg — so the wrapper idiom `fn.apply(this, arguments)`
    // (test/common's mustCall) forwards the receiver. With no binding
    // the read answers the strict-mode plain-call undefined, the old
    // constant. TypeScript keeps the fence (noImplicitThis makes it a
    // compile-time story there).
    if (isJsSourceFile(expr.getSourceFile())) {
      return { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc };
    }
    // docs/design/vue-object-model.md (C), D2: a TypeScript plain
    // function whose `this` the checker types `any` (noImplicitThis off --
    // Vue's prototype mixins, `const vm: Component = this`) reads the same
    // ambient receiver Node binds: a dynamic method call's object, `new`'s
    // instance, call/apply/bind's thisArg, undefined for a plain call.
    if (((L.checker.getTypeAtLocation(expr).flags & ts.TypeFlags.Any) !== 0 && !explicitThisParam(expr)) || libCallbackUndefinedThis(L, expr)) {
      if (sloppyTsScript(expr.getSourceFile())) refuseSloppyThis(L, expr);
      if (builtinListenerThis(L, expr)) refuseListenerThis(L, expr);
      const dynThis: IrExpr = { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc };
      return L.sharedDynamic ? { kind: "jsMarshal", value: dynThis, type: JSVAL, loc } : dynThis;
    }
    L.unsupported("SC1080", expr);
  }
  if (expr.kind === ts.SyntaxKind.SuperKeyword) {
    // super(...) and super.method(...) are handled at their call sites;
    // any other super position (field reads, bare references) stays out.
    L.unsupported("SC1090", expr, "'super' outside super() and super.method() calls");
  }
  if (ts.isNewExpression(expr)) return L.lowerNew(expr);
  return undefined;
}
