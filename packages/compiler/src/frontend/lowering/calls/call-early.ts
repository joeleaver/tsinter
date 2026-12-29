/* The call forms lowerCallInner (calls/call-inner.ts) claims first: the
 * prologue before the call's location is taken, then the forms ahead of every
 * intrinsic (ambient-undefined roots, nullish receivers, createRequire, the
 * optional-chain re-dispatch, `super`). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  F64,
  IrExpr,
  IrStmt,
  JSVAL,
  STRING,
  VOID,
  SrcLoc,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { armRooted } from "../dyn-arm-rooted.js";
import { lowerCreateRequireCall } from "../builtins/create-require.js";
import { ambientUndefVarRootOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { lowerAmbientGlobalUse } from "../ambient-globals.js";
import { fencedValue } from "../class-views.js";
import { lowerErrorCaptureStackTrace } from "./builtin-statics.js";
import { chainedCallStep } from "../exprs/optional-chain.js";
import { lowerCall } from "./call.js";
import { nullishValueUnitOf } from "./nullish-bindings.js";
import { structuralOptionalCall } from "./structural-class.js";

/** Calls whose dynamic-arm callback scope is open (lowerCall). */
const armCallScoped = new WeakSet<ts.CallExpression>();

/** The forms claimed before the call's location is taken: a call through an
 * ambient global, `import.meta.resolve(...)`, `Error.captureStackTrace(...)`
 * over a typed error, and a method call on a dynamic-arm receiver (whose
 * callbacks re-lower under the arm's scope). Undefined for any other call. */
export function lowerCallPrologue(L: Lowerer, expr: ts.CallExpression): IrExpr | undefined {
  // A call through an ambient global, off the global object.
  {
    const amb = lowerAmbientGlobalUse(L, expr);
    if (amb !== null) return amb;
  }
  // `import.meta.resolve(specifier)`: a module's resolution at run time,
  // which a compiled program does not carry (paperclip's `runtime setup`
  // / `import-remote` commands). The arguments evaluate as Node evaluates
  // them, then a named runtime stop -- the build continues and only a
  // run that reaches the call stops (SEMANTICS.md S139's amendment).
  {
    const callee = expr.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "resolve" && ts.isMetaProperty(callee.expression) &&
        callee.expression.keywordToken === ts.SyntaxKind.ImportKeyword && callee.expression.name.text === "meta") {
      const loc = locOf(expr);
      const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
      const stmts: IrStmt[] = expr.arguments.map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
      const fenced = fencedValue(L, { kind: "strLit", value: "", type: STRING, loc }, "SC1090",
        `import.meta.resolve(specifier) (a module resolution at run time, which a compiled program does not carry; SEMANTICS.md S139) is not supported yet [SC1090 at ${loc.file}:${line}]`, loc);
      return stmts.length === 0 ? fenced : { kind: "seqExpr", stmts, result: fenced, type: STRING, loc };
    }
  }
  // `Error.captureStackTrace(this, …)` over a statically typed error
  // instance (commander's error constructors) before any receiver path
  // takes `Error` as a value (units U3 + U4's box).
  if (ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === "captureStackTrace") {
    const cst = lowerErrorCaptureStackTrace(L, expr, expr.expression);
    if (cst !== null) return cst;
  }
  // Unit U2a (dyn-arm.ts): a method called on a dynamic-arm receiver hands
  // its callbacks whatever the receiver holds, whatever the receiver's
  // declared type said — an unannotated callback parameter binds that
  // value itself (on the dynamic arm) while the call lowers.
  if (L.dynArmActive && !armCallScoped.has(expr) && ts.isPropertyAccessExpression(expr.expression) && armRooted(L, expr.expression.expression)) {
    const params: ts.ParameterDeclaration[] = [];
    // ...and an unannotated callback's result is the dynamic value its
    // body computes (`(a, b) => a + b` over mistyped elements).
    const rets: ts.Node[] = [];
    for (const a0 of expr.arguments) {
      let a = a0;
      while (ts.isParenthesizedExpression(a)) a = a.expression;
      if (!ts.isArrowFunction(a) && !ts.isFunctionExpression(a)) continue;
      let any = false;
      for (const p of a.parameters) {
        if (!ts.isIdentifier(p.name) || p.type || p.initializer || p.dotDotDotToken) continue;
        const s = L.checker.getSymbolAtLocation(p.name);
        if (s === undefined || L.dynArmSyms.has(s) || L.jsvalParamOverrides.has(p)) continue;
        params.push(p);
        any = true;
      }
      const plain = a.type === undefined && a.asteriskToken === undefined &&
        !(a.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false);
      if (any && plain && !L.lambdaRetOverrides.has(a)) {
        const sig = L.checker.getCallSignatures(L.checker.getTypeAtLocation(a))[0];
        const rt = sig !== undefined ? L.mapTypeOf(L.checker.getReturnTypeOfSignature(sig)) : null;
        if (rt !== null && (rt.kind === "f64" || rt.kind === "string" || rt.kind === "bool")) rets.push(a);
      }
    }
    if (params.length > 0) {
      armCallScoped.add(expr);
      const syms = params.map((p) => L.checker.getSymbolAtLocation(p.name)!);
      for (const p of params) L.jsvalParamOverrides.add(p);
      for (const s of syms) L.dynArmSyms.add(s);
      for (const r of rets) L.lambdaRetOverrides.set(r, JSVAL);
      try {
        return lowerCall(L, expr);
      } finally {
        for (const p of params) L.jsvalParamOverrides.delete(p);
        for (const s of syms) L.dynArmSyms.delete(s);
        for (const r of rets) L.lambdaRetOverrides.delete(r);
        armCallScoped.delete(expr);
      }
    }
  }
  return undefined;
}

/** The forms claimed before any intrinsic: a call rooted at an
 * ambient-undefined name, a method call through a nullish binding,
 * `require` through createRequire, the always-present optional members, the
 * http2 request's h2-only stream calls, the optional-chain re-dispatch and the
 * `super` forms. Undefined for any other call. */
export function lowerEarlyCallForms(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
  // A call whose chain ROOTS at an ambient-undefined name (`declare
  // const value: Y | undefined; value?.foo("a")`, `declare function
  // chain...; chain(o).mapValues(f).value()`, a trap binding's read):
  // Node evaluates the root FIRST and throws the catchable
  // ReferenceError before any member, type argument, or argument runs —
  // the whole call IS that throw, typed by the use site (arguments
  // never lower; Node never evaluates them). Claimed before every
  // intrinsic and dispatch path: no lowering can answer differently
  // when the root read itself is the crash.
  {
    const root = ambientUndefVarRootOf(L, expr);
    if (root !== null) {
      const mapped = L.mapTypeOf(L.typeOf(expr));
      const t =
        mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped)
          ? mapped
          : (contextualUndefReadType(L, expr) ?? F64);
      return nsUndefRead(L, root.text, expr, t);
    }
  }
  // A method call through a NULLISH binding (`const i: I<A & B> = null
  // as any; i.fn(...)` — the receiver provably holds null/undefined
  // forever): the member READ throws Node's exact TypeError before any
  // argument evaluates — the whole call lowers to that throw. Claimed
  // when the receiver's type has no mapping (no other story exists) or
  // the member is a generic signature (the alternative is the
  // interface-dispatch fence — the runtime truth is this throw).
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    ts.isIdentifier(expr.expression.expression) &&
    expr.expression.questionDotToken === undefined
  ) {
    const recvSym = L.resolveValueSymbol(expr.expression.expression);
    const unit = nullishValueUnitOf(L, recvSym);
    if (unit !== null) {
      const recvUnmappable =
        recvSym !== null && L.mapTypeOf(L.checker.getTypeOfSymbol(recvSym)) === null;
      const propSym = L.checker.getPropertyOfType(
        L.typeOf(expr.expression.expression),
        expr.expression.name.text,
      );
      const genericMember =
        propSym !== undefined && propSym !== null &&
        isGenericCallableMemberType(L.checker.getTypeOfSymbol(propSym), L.checker);
      if (recvUnmappable || genericMember) {
        const mapped = L.mapTypeOf(L.typeOf(expr));
        const t = mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
        return nodeThrowExpr(1, "", `Cannot read properties of ${unit} (reading '${expr.expression.name.text}')`, t, loc);
      }
    }
  }

  // `require("spec")` through a createRequire binding (and the inline
  // `createRequire(import.meta.url)("spec")` spelling — a CallExpression
  // callee no other dispatch path serves): the static erasure —
  // builtins/json/npm per lowerCreateRequireCall's arms.
  {
    const crServed = lowerCreateRequireCall(L, expr, loc);
    if (crServed) return crServed;
  }

  // `process.getuid?.()` — intercepted BEFORE the optional-chain
  // machinery (the member always exists on a POSIX target, so the
  // optional call IS the call; `process.getuid` itself has no value
  // lowering for the chain to guard).
  const processOptional = L.lowerProcessOptionalMethodCall(expr);
  if (processOptional) return processOptional;
  // `t.unref?.()` on a Timeout handle — same story: the method always
  // exists, so the optional call is the call.
  if (expr.questionDotToken && ts.isPropertyAccessExpression(expr.expression)) {
    const timeoutOptional = L.lowerTimeoutMethodCall(expr, expr.expression);
    if (timeoutOptional) return timeoutOptional;
  }
  // `o.get?.(f)` on a parameter bound to its argument's class (GH #1137).
  const structuralOptional = structuralOptionalCall(L, expr);
  if (structuralOptional) return structuralOptional;
  // `req.stream?.on(...)` — the http2 compatibility request's h2-only
  // stream member, guarded. The allowHTTP1 lowering serves every
  // connection as HTTP/1.1, where Node answers undefined for req.stream:
  // the optional chain short-circuits, the arguments never evaluate, and
  // the whole statement is a no-op — exactly what lowers here (a VOID
  // no-op the emitter drops). The receiver is restricted to an
  // identifier so no evaluation is skipped, and to statement position so
  // no value is consumed (an unguarded or computed use meets the pointed
  // per-member fence in server/property.ts instead).
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    ts.isPropertyAccessExpression(expr.expression.expression) &&
    !expr.expression.expression.questionDotToken &&
    (expr.expression.expression.name.text === "stream" ||
      expr.expression.expression.name.text === "session") &&
    ts.isIdentifier(expr.expression.expression.expression) &&
    L.mapTypeOf(L.typeOf(expr.expression.expression.expression))?.kind === "httpReq" &&
    L.isStdlibMember(expr.expression.expression)
  ) {
    const member = expr.expression.expression.name.text;
    if (!ts.isExpressionStatement(expr.parent) && !ts.isArrowFunction(expr.parent)) {
      L.unsupported(
        "SC1090",
        expr,
        `using the result of the '${member}${expr.expression.questionDotToken ? "?." : "."}${expr.expression.name.text}(...)' call (${member} is always undefined on this HTTP/1.1 lowering — call it as its own statement)`,
      );
    }
    if (!expr.expression.questionDotToken) {
      // The UNGUARDED form: on this lowering (and in Node, on every
      // HTTP/1.1 connection of an allowHTTP1 server) req.stream is
      // undefined — the member read on undefined THROWS Node's exact
      // TypeError, catchably (JS evaluates the receiver, throws reading
      // the method, and never evaluates the arguments — the identifier
      // receiver and unevaluated arguments make that order exact here).
      return {
        kind: "libCall",
        fn: "http2.streamUndefCall",
        args: [{ kind: "strLit", value: expr.expression.name.text, type: STRING, loc }],
        type: VOID,
        loc,
      };
    }
    return { kind: "libCall", fn: "http2.streamNoop", args: [], type: VOID, loc };
  }

  // Optional-chain call forms: `f?.()` (the token on the call) and
  // `a?.m()` / `a?.[k]()` (the token on the member access: the call is the
  // chain's own step, never a call of the chain's finished value). The
  // handled markers keep the chain lowering's re-entrant dispatch from
  // looping.
  const step = chainedCallStep(L, expr, loc);
  if (step !== null) return step;
  if (
    (expr.questionDotToken && !L.chainHandled.has(expr)) ||
    ((ts.isPropertyAccessExpression(expr.expression) || ts.isElementAccessExpression(expr.expression)) &&
      expr.expression.questionDotToken &&
      !L.chainHandled.has(expr.expression))
  ) {
    return L.lowerOptionalChain(expr);
  }

  // super(...) is handled by the derived-constructor lowering as a
  // top-level statement (its field-initializer ordering lives there);
  // any other position would misorder initialization — rejected.
  if (expr.expression.kind === ts.SyntaxKind.SuperKeyword) {
    L.unsupported("SC1090", expr, "super() calls anywhere but as a top-level constructor statement");
  }
  // super.method(...): a DIRECT (never virtual) call of the base chain's
  // implementation over the same `this` — JS's super dispatch exactly.
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.expression.kind === ts.SyntaxKind.SuperKeyword
  ) {
    return L.lowerSuperMethodCall(expr, expr.expression);
  }
  return undefined;
}
