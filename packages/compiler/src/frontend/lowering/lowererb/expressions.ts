/* Lowerer part: expressions: lowerExpr and its entry points, stdlib and npm symbol
 * tests, literals, element access, templates, casts, unary and binary
 * operators, caught values, instanceof, and calls (nested functions,
 * lambdas, and the array, map, set, regex, string and bytes method calls).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { lowerHostCall } from "../lower-host.js";
import * as ts from "../../ts7/adapter.js";
import { dtsPropertyRead } from "../lower-dts.js";
import { perArmMember } from "../narrowing-checked.js";
import {
  type IrExpr,
  type IrFunction,
  type IrLocal,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
  STRING,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { armRooted } from "../dyn-arm-rooted.js";
import {
  isStdlibMember,
  isStdlibSymbol,
  isStdlibGlobal,
  stdlibGlobalMember,
  nodeTypesOnlySymbol,
} from "../surfaces/provenance.js";
import { ParamShape } from "../calls/params.js";
import { lowerCall, isTopLevelFnSymbol } from "../calls/call.js";
import { lowerNestedFunctionDecl } from "../calls/fn-decls.js";
import { lambdaSignature, lowerLambda } from "../calls/lambdas.js";
import { lowerArrayMethodCall } from "../containers/array-method.js";
import { lowerBufferStaticCall } from "../containers/buffer-static.js";
import { lowerBytesMethodCall } from "../containers/bytes-methods.js";
import { lowerBytesNew } from "../containers/bytes-new.js";
import { lowerMapMethodCall, lowerMapForEachCall, buildMapForEachFn } from "../containers/map.js";
import { lowerSetMethodCall, lowerSetForEachCall, buildSetForEachFn } from "../containers/set.js";
import { lowerRegexMethodCall, lowerStringMethodCall } from "../containers/string-regex.js";
import { companionRejectionReason, execCompanionFor, type ExecCompanionUse } from "../regex/exec-companion.js";
import { lowerBuiltinExtraProperty } from "../builtins/extra-properties.js";
import { lowerDynamicImportCall } from "../island/dynamic-import.js";
import { lowerFetchCall } from "../island/fetch.js";
import { npmPackageOf, npmMemberFence, npmPackageOfSymbol } from "../island/npm-fences.js";
import { lowerPrefixUnary } from "../exprs/unary.js";
import { takeHeldProbe } from "../exprs/probes.js";
import { isMatchSliceType, lowerRegexLiteral } from "../exprs/regex-groups.js";
import { lowerExpr } from "../exprs/dispatch.js";
import { lowerIntrinsicProperty } from "../exprs/intrinsic-property.js";
import { lowerArrayLiteral } from "../exprs/array-literal.js";
import { lowerObjectLiteral } from "../exprs/object-literal.js";
import { lowerShorthandValue, rejectThisInObjectMethod } from "../exprs/object-literal-members.js";
import { lowerElementAccess } from "../exprs/element-access.js";
import { lowerElementWrite } from "../exprs/element-write.js";
import { lowerRecordKeyRead } from "../exprs/keyed-reads.js";
import { ensureString, lowerTemplate } from "../exprs/to-string.js";
import { lowerAsExpression } from "../exprs/as-expression.js";
import { lowerBinary } from "../exprs/binary.js";
import { lowerCaughtTypeofTest } from "../exprs/typeof.js";
import { caughtRead, caughtLocalOf, caughtToString } from "../exprs/caught.js";
import { lowerInstanceOf } from "../exprs/instanceof.js";
import { markBufferCall } from "../bytes-view-mark.js";
import { tagLowererBug } from "../lower-errors.js";
import { voidSource } from "../thenables/void-narrow.js";
import { readOfVoid } from "../thenables/void-retry.js";
import { typedMatchWalk } from "../regex/match-walks.js";
import { fenceProtoMethodRead } from "../proto-literal/reads.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwExpressionsPart = {
  /* ── expressions ──────────────────────────────────────────────────── */

  lowerExpr(expr: ts.Expression): IrExpr {
    // A dynamic-receiver call's held probe of this very node (exprs/probes.ts
    // heldProbes): that lowering, taken once.
    const held = takeHeldProbe(this, expr);
    if (held !== undefined) return held;
    try {
      // S083: a void result an earlier lowering was refused for is checked.
      // GH #656: a typed walk of what may be matchAll()'s iterator.
      return typedMatchWalk(this, expr, readOfVoid(this, expr, this.lowerExprUntagged(expr)));
    } catch (err) {
      throw tagLowererBug(err, expr);
    }
  },

  lowerExprUntagged(expr: ts.Expression): IrExpr {
    // The checked residual's member read or call through a union narrowing
    // that other arms answer too (unit N2, narrowing-checked.ts).
    if (this.narrowingAssert !== null) {
      const na = this.narrowingAssert;
      const perArm = perArmMember(this, na, expr, (n) => na.withoutNarrowing(n, () => this.lowerExpr(n)));
      if (perArm !== null) return perArm;
    }
    if (ts.isIdentifier(expr)) this.fenceComputedExportWholeUse(expr);
    // SEMANTICS.md S161: a prototype literal's method is only called.
    if (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) fenceProtoMethodRead(this, expr);
    const e = ts.isPropertyAccessExpression(expr)
      ? dtsPropertyRead(this, expr, this.computedExportExpando(expr) ?? lowerExpr(this, expr))
      : lowerExpr(this, expr);
    // Item 10: a Buffer carries its mark from where it is made
    // (bytes-view-mark.ts), so a record, Array or union holding it keeps it.
    if (ts.isCallExpression(expr)) {
      const marked = markBufferCall(this, expr, e);
      if (marked !== e) return marked;
      // S083: a used void call's value, in void mode (thenables/void-narrow.ts).
      return voidSource(this, expr, e);
    }
    // Unit U2a (dyn-arm.ts): an operator over a dynamic-arm operand lowers
    // to the dynamic operation (a jsval) where TypeScript types its result
    // primitive (`"n=" + v.a` is a string, `v.a < 1` a boolean, `-v.a` a
    // number) — JavaScript's own result type, so the exit always fits.
    if (this.dynArmActive && e.type.kind === "jsval" &&
        (ts.isBinaryExpression(expr) || ts.isPrefixUnaryExpression(expr) || ts.isPostfixUnaryExpression(expr) || ts.isTemplateExpression(expr)) &&
        !armRooted(this, expr)) {
      const t = this.mapTypeOf(this.typeOf(expr));
      if (t !== null && (t.kind === "string" || t.kind === "f64" || t.kind === "bool")) {
        return { kind: "jsExit", value: e, type: t, loc: e.loc };
      }
    }
    return e;
  },

  lowerIntrinsicProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    // The builtin-spoke property extensions (Stats.mtimeMs,
    // SpawnSyncReturns.signal) claim their reads before the intrinsic
    // fallback's member fences fire for them.
    return lowerBuiltinExtraProperty(this, expr) ?? lowerIntrinsicProperty(this, expr);
  },

  nodeTypesOnlySymbol(sym: ts.Symbol | null | undefined): boolean {
    return nodeTypesOnlySymbol(this, sym);
  },

  npmPackageOf(type: ts.Type): string | null {
    return npmPackageOf(this, type);
  },

  npmMemberFence(access: ts.PropertyAccessExpression): void {
    return npmMemberFence(this, access);
  },

  npmPackageOfSymbol(sym: ts.Symbol | undefined): string | null {
    return npmPackageOfSymbol(this, sym);
  },

  isStdlibMember(access: ts.PropertyAccessExpression): boolean {
    return isStdlibMember(this, access);
  },

  isStdlibSymbol(symbol: ts.Symbol | undefined): boolean {
    return isStdlibSymbol(this, symbol);
  },

  isStdlibGlobal(expr: ts.Expression, name: string): boolean {
    return isStdlibGlobal(this, expr, name);
  },

  stdlibGlobalMember(access: ts.PropertyAccessExpression, name: string): string | null {
    return stdlibGlobalMember(this, access, name);
  },

  lowerArrayLiteral(expr: ts.ArrayLiteralExpression, expected?: (IrType & { kind: "array" }) | (IrType & { kind: "record" })): IrExpr {
    return lowerArrayLiteral(this, expr, expected);
  },

  lowerObjectLiteral(expr: ts.ObjectLiteralExpression): IrExpr {
    return lowerObjectLiteral(this, expr);
  },

  lowerShorthandValue(prop: ts.ShorthandPropertyAssignment): IrExpr {
    return lowerShorthandValue(this, prop);
  },

  rejectThisInObjectMethod(node: ts.Node): void {
    return rejectThisInObjectMethod(this, node);
  },

  lowerElementAccess(expr: ts.ElementAccessExpression): IrExpr {
    return lowerElementAccess(this, expr);
  },

  lowerRecordKeyRead(expr: ts.ElementAccessExpression, shapeId: string, shape: IrRecordShape): IrExpr {
    return lowerRecordKeyRead(this, expr, shapeId, shape);
  },

  lowerElementWrite(expr: ts.BinaryExpression): IrStmt {
    return lowerElementWrite(this, expr);
  },

  ensureString(e: IrExpr, node: ts.Node): IrExpr {
    return ensureString(this, e, node);
  },

  lowerTemplate(expr: ts.TemplateExpression): IrExpr {
    return lowerTemplate(this, expr);
  },

  lowerAsExpression(expr: ts.AsExpression | ts.TypeAssertion): IrExpr {
    // ISLAND value cast to a PROMISE type (`factory(opts) as Promise<Mod>`
    // — the Node-typed async-API shape): promises never have a validated
    // exit, so instead of refusing the build the cast DEFERS the failure
    // to runtime — island.castFail evaluates the value (its side effects
    // are real) and throws a catchable TypeError naming the target, so
    // typed-but-never-executed code (a wasm decode path behind a
    // rejecting import) still compiles and a reached cast fails loudly at
    // the exact site. Claimed only when the source is island-typed by the
    // checker (jsval, or a promise whose inner is a handle); a source
    // that lowers to a real static promise keeps erasure — the standard
    // path's rule for non-island inners. Static builds keep their
    // per-site diagnostics.
    if (this.dynamic) {
      const srcMapped = this.mapTypeOf(this.typeOf(expr.expression));
      const island =
        srcMapped?.kind === "jsval" ||
        (srcMapped?.kind === "promise" && srcMapped.inner.kind === "jsval");
      if (island) {
        const targetTs = this.checker.getTypeFromTypeNode(expr.type);
        const target = this.mapTypeOf(targetTs);
        if (target?.kind === "promise") {
          const inner = this.lowerExpr(expr.expression);
          if (inner.type.kind !== "jsval") return inner; // static promise: erasure
          const loc = locOf(expr);
          const name: IrExpr = {
            kind: "strLit", value: this.fmt(target), type: STRING, loc,
          };
          return { kind: "libCall", fn: "island.castFail", args: [inner, name], type: target, loc };
        }
      }
    }
    return lowerAsExpression(this, expr);
  },

  lowerPrefixUnary(expr: ts.PrefixUnaryExpression): IrExpr {
    return lowerPrefixUnary(this, expr);
  },

  lowerBinary(expr: ts.BinaryExpression): IrExpr {
    return lowerBinary(this, expr);
  },

  lowerCaughtTypeofTest(expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    return lowerCaughtTypeofTest(this, expr, loc);
  },

  caughtRead(node: ts.Identifier, local: IrLocal, loc: SrcLoc): IrExpr {
    return caughtRead(this, node, local, loc);
  },

  caughtLocalOf(node: ts.Expression): IrLocal | null {
    return caughtLocalOf(this, node);
  },

  caughtToString(node: ts.Expression): IrExpr | null {
    return caughtToString(this, node);
  },

  lowerInstanceOf(expr: ts.BinaryExpression, loc: SrcLoc): IrExpr {
    return lowerInstanceOf(this, expr, loc);
  },

  lowerCall(expr: ts.CallExpression): IrExpr {
    // The island-backed ambient fetch and dynamic import() claim their
    // calls before the general dispatch (the general identifier-call paths
    // have no lowering for a promise-returning ambient global, and
    // `import` is a keyword callee no identifier path matches).
    return (
      lowerHostCall(this, expr) ??
      lowerFetchCall(this, expr) ??
      lowerDynamicImportCall(this, expr) ??
      lowerCall(this, expr)
    );
  },

  isTopLevelFnSymbol(ident: ts.Identifier): boolean {
    return isTopLevelFnSymbol(this, ident);
  },

  lowerNestedFunctionDecl(stmt: ts.FunctionDeclaration): IrStmt[] {
    return lowerNestedFunctionDecl(this, stmt);
  },

  lambdaSignature(node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration,): { shapes: ParamShape[]; funcType: IrType & { kind: "func" } } {
    return lambdaSignature(this, node);
  },

  lowerLambda(node: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration, opts?: { selfBinding?: boolean }): IrExpr {
    return lowerLambda(this, node, opts);
  },

  lowerArrayMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerArrayMethodCall(this, call, access);
  },

  lowerMapMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerMapMethodCall(this, call, access);
  },

  lowerMapForEachCall(call: ts.CallExpression,
    receiver: IrExpr,
    mapT: IrType & { kind: "map" },): IrExpr {
    return lowerMapForEachCall(this, call, receiver, mapT);
  },

  buildMapForEachFn(name: string,
    mapT: IrType & { kind: "map" },
    arity: number,
    fnRet: IrType,
    loc: SrcLoc,): IrFunction {
    return buildMapForEachFn(this, name, mapT, arity, fnRet, loc);
  },

  lowerSetMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerSetMethodCall(this, call, access);
  },

  lowerSetForEachCall(call: ts.CallExpression,
    receiver: IrExpr,
    setT: IrType & { kind: "set" },): IrExpr {
    return lowerSetForEachCall(this, call, receiver, setT);
  },

  buildSetForEachFn(name: string,
    setT: IrType & { kind: "set" },
    arity: number,
    fnRet: IrType,
    loc: SrcLoc,): IrFunction {
    return buildSetForEachFn(this, name, setT, arity, fnRet, loc);
  },

  lowerRegexLiteral(expr: ts.RegularExpressionLiteral): IrExpr {
    return lowerRegexLiteral(this, expr);
  },

  lowerRegexMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerRegexMethodCall(this, call, access);
  },

  execCompanionFor(call: ts.CallExpression): ExecCompanionUse | null {
    return execCompanionFor(this, call);
  },

  companionRejectionReason(recv: ts.Expression, member: string): string {
    return companionRejectionReason(this, recv, member);
  },

  isMatchSliceType(t: IrType): boolean {
    return isMatchSliceType(this, t);
  },

  lowerStringMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerStringMethodCall(this, call, access);
  },

  lowerBytesNew(expr: ts.NewExpression, symbol: ts.Symbol | null | undefined): IrExpr | null {
    return lowerBytesNew(this, expr, symbol);
  },

  lowerBytesMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerBytesMethodCall(this, call, access);
  },

  lowerBufferStaticCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerBufferStaticCall(this, call, access);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    lowerExpr: (typeof lwExpressionsPart)["lowerExpr"];
    lowerExprUntagged: (typeof lwExpressionsPart)["lowerExprUntagged"];
    lowerIntrinsicProperty: (typeof lwExpressionsPart)["lowerIntrinsicProperty"];
    nodeTypesOnlySymbol: (typeof lwExpressionsPart)["nodeTypesOnlySymbol"];
    npmPackageOf: (typeof lwExpressionsPart)["npmPackageOf"];
    npmMemberFence: (typeof lwExpressionsPart)["npmMemberFence"];
    npmPackageOfSymbol: (typeof lwExpressionsPart)["npmPackageOfSymbol"];
    isStdlibMember: (typeof lwExpressionsPart)["isStdlibMember"];
    isStdlibSymbol: (typeof lwExpressionsPart)["isStdlibSymbol"];
    isStdlibGlobal: (typeof lwExpressionsPart)["isStdlibGlobal"];
    stdlibGlobalMember: (typeof lwExpressionsPart)["stdlibGlobalMember"];
    lowerArrayLiteral: (typeof lwExpressionsPart)["lowerArrayLiteral"];
    lowerObjectLiteral: (typeof lwExpressionsPart)["lowerObjectLiteral"];
    lowerShorthandValue: (typeof lwExpressionsPart)["lowerShorthandValue"];
    rejectThisInObjectMethod: (typeof lwExpressionsPart)["rejectThisInObjectMethod"];
    lowerElementAccess: (typeof lwExpressionsPart)["lowerElementAccess"];
    lowerRecordKeyRead: (typeof lwExpressionsPart)["lowerRecordKeyRead"];
    lowerElementWrite: (typeof lwExpressionsPart)["lowerElementWrite"];
    ensureString: (typeof lwExpressionsPart)["ensureString"];
    lowerTemplate: (typeof lwExpressionsPart)["lowerTemplate"];
    lowerAsExpression: (typeof lwExpressionsPart)["lowerAsExpression"];
    lowerPrefixUnary: (typeof lwExpressionsPart)["lowerPrefixUnary"];
    lowerBinary: (typeof lwExpressionsPart)["lowerBinary"];
    lowerCaughtTypeofTest: (typeof lwExpressionsPart)["lowerCaughtTypeofTest"];
    caughtRead: (typeof lwExpressionsPart)["caughtRead"];
    caughtLocalOf: (typeof lwExpressionsPart)["caughtLocalOf"];
    caughtToString: (typeof lwExpressionsPart)["caughtToString"];
    lowerInstanceOf: (typeof lwExpressionsPart)["lowerInstanceOf"];
    lowerCall: (typeof lwExpressionsPart)["lowerCall"];
    isTopLevelFnSymbol: (typeof lwExpressionsPart)["isTopLevelFnSymbol"];
    lowerNestedFunctionDecl: (typeof lwExpressionsPart)["lowerNestedFunctionDecl"];
    lambdaSignature: (typeof lwExpressionsPart)["lambdaSignature"];
    lowerLambda: (typeof lwExpressionsPart)["lowerLambda"];
    lowerArrayMethodCall: (typeof lwExpressionsPart)["lowerArrayMethodCall"];
    lowerMapMethodCall: (typeof lwExpressionsPart)["lowerMapMethodCall"];
    lowerMapForEachCall: (typeof lwExpressionsPart)["lowerMapForEachCall"];
    buildMapForEachFn: (typeof lwExpressionsPart)["buildMapForEachFn"];
    lowerSetMethodCall: (typeof lwExpressionsPart)["lowerSetMethodCall"];
    lowerSetForEachCall: (typeof lwExpressionsPart)["lowerSetForEachCall"];
    buildSetForEachFn: (typeof lwExpressionsPart)["buildSetForEachFn"];
    lowerRegexLiteral: (typeof lwExpressionsPart)["lowerRegexLiteral"];
    lowerRegexMethodCall: (typeof lwExpressionsPart)["lowerRegexMethodCall"];
    execCompanionFor: (typeof lwExpressionsPart)["execCompanionFor"];
    companionRejectionReason: (typeof lwExpressionsPart)["companionRejectionReason"];
    isMatchSliceType: (typeof lwExpressionsPart)["isMatchSliceType"];
    lowerStringMethodCall: (typeof lwExpressionsPart)["lowerStringMethodCall"];
    lowerBytesNew: (typeof lwExpressionsPart)["lowerBytesNew"];
    lowerBytesMethodCall: (typeof lwExpressionsPart)["lowerBytesMethodCall"];
    lowerBufferStaticCall: (typeof lwExpressionsPart)["lowerBufferStaticCall"];
  }
}
