/* The call entry (lowerCall, around calls/call-inner.ts's dispatch) and
 * small call-site helpers several call forms share. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { releaseHeldProbe } from "../exprs/probes.js";
import { isDtsMirrorPath } from "../../npm-static.js";
import { dtsCallResult } from "../lower-dts.js";
import { lowerCallInner } from "./call-inner.js";
import { lowerDynPrivateCall } from "../exprs/private-dyn.js";
import { soleClassMethodSignature } from "../../types/sole-class.js";

/** SEMANTICS.md S133: a call the checker resolved against an npm package's
 * DECLARED surface (a mirrored .d.ts signature) whose implementation is
 * the package's compiled JS. Every call form lowers the implementation
 * (the facade maps the declaration to it); its result then crosses into
 * the program's declared return type — the resolved-overload rule
 * (reconcileOverloadReturn): a union narrows to the declared arm with a
 * check, a dynamic result stays dynamic and checks at the typed leaf it
 * reaches, anything else converts where the types differ. */
export function lowerCall(L: Lowerer, expr: ts.CallExpression): IrExpr {
  try {
    // A private method of an `any` value checks its brand first (exprs/private-dyn.ts).
    return dtsCallResult(L, expr, lowerDynPrivateCall(L, expr) ?? lowerCallInner(L, expr));
  } finally {
    // A receiver probe this call held and no lowering took ends with it.
    if (ts.isPropertyAccessExpression(expr.expression)) releaseHeldProbe(L, expr, expr.expression.expression);
  }
}

  /** V8's spelling of a simple callee (`f`, `a.b`, `this.f`) in "<x> is not
   * a function"; null otherwise. */
  export function calleeSpelling(e: ts.Expression): string | null {
    let n = e;
    while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n)) n = n.expression;
    if (ts.isIdentifier(n)) return n.text;
    if (n.kind === ts.SyntaxKind.ThisKeyword) return "this";
    if (ts.isPropertyAccessExpression(n) && !n.questionDotToken && ts.isIdentifier(n.name)) {
      const b = calleeSpelling(n.expression);
      return b === null ? null : `${b}.${n.name.text}`;
    }
    // V8's CallPrinter: a string key prints as a member, a number or a name
    // in brackets (`f[0]`, `f[i]`, `o["k"]` is `o.k`).
    if (ts.isElementAccessExpression(n) && !n.questionDotToken) {
      const b = calleeSpelling(n.expression);
      if (b === null) return null;
      const k = n.argumentExpression;
      if (ts.isStringLiteral(k)) return `${b}.${k.text}`;
      if (ts.isNumericLiteral(k) || ts.isIdentifier(k)) return `${b}[${k.text}]`;
      // A member-chain key prints as its own spelling (`o[info.node]`).
      const ks = ts.isPropertyAccessExpression(k) || ts.isElementAccessExpression(k) ? calleeSpelling(k) : null;
      if (ks !== null) return `${b}[${ks}]`;
    }
    return null;
  }

/** Reconciles a direct call's recorded type with the checker's answer at
   * the site when the callee is OVERLOADED: tsc resolved the call against
   * one overload SIGNATURE, so every downstream lowering sees that
   * overload's return type — but the value arrives through the
   * implementation's ABI (the only compiled body). Same mapped type: the
   * call stands (overloads differing only in parameters). A union
   * implementation return whose resolved type is one ARM: the CHECKED
   * extraction (narrowedArmHelper — the `x!` machinery), because nothing
   * ever CHECKED the implementation's body against the resolved signature
   * (tsc only checks it against the implementation signature), so a lying
   * implementation throws the catchable TypeError instead of a misread
   * payload. Everything else rides the ordinary coercion path — sub-union
   * re-tags bridge (stranded arms trap, the lying-cast stance), and pairs
   * with no honest bridge keep coerceInto's exactness fences. Calls that
   * resolved to the implementation itself (non-overloaded callees) pass
   * through untouched. */
  export function reconcileOverloadReturn(L: Lowerer, expr: ts.CallExpression | ts.TaggedTemplateExpression, call: IrExpr): IrExpr {
    const rsig = L.checker.getResolvedSignature(expr);
    const rdecl = rsig ? L.checker.signatureDeclaration(rsig) : undefined;
    // A method signature of an interface represented by its one class
    // (SEMANTICS.md S157) resolves like the class's own overloads: the
    // call runs the class's implementation.
    const overloadDecl =
      rdecl !== undefined &&
      (ts.isFunctionDeclaration(rdecl) || ts.isMethodDeclaration(rdecl) || soleClassMethodSignature(L.typeCtx.soleClass, L.checker, rdecl));
    if (!rsig || !rdecl || !overloadDecl || ("body" in rdecl && rdecl.body)) {
      return call;
    }
    // A declared npm surface (SEMANTICS.md S133) crosses at lowerCall's
    // own exit (lower-dts.ts), naming the declaration in its check.
    if (isDtsMirrorPath(rdecl.getSourceFile().fileName)) return call;
    const rt = L.mapTypeOf(L.checker.getReturnTypeOfSignature(rsig));
    // Unmappable, void, or unit resolved returns keep the implementation's
    // type: a discarded result never looks, a USED one meets its use
    // site's own mapping (and that site's honest fences). Unit narrowing
    // follows maybeNarrow's stance — a unit arm has no payload to extract.
    if (!rt || rt.kind === "void" || isUnitType(rt) || typeEquals(rt, call.type)) return call;
    // An ISLAND-valued implementation return (`any` under --dynamic): the
    // resolved overload's return type is a claim tsc never checked against
    // the body — extracting it HERE would throw the boundary TypeError
    // where Node just lets the value flow (functionOverloads35: the
    // implementation returns its object argument under a number-returning
    // overload signature; Node exits clean). The checker-trust trap keeps
    // governing edges the checker actually vouches for; this edge it never
    // did. The handle stays the value's only story: bindings store it
    // (uncheckedOverloadHandleCall's rule at the declaration sites), and
    // uses dispatch to engine ops like any island value.
    if (call.type.kind === "jsval") return call;
    // The CHECKED-DYNAMIC twin of the island rule: an `any`-returning
    // implementation under a typed overload signature is the same
    // never-vouched-for edge (functionOverloads35's shape without
    // --dynamic) — extracting the resolved type HERE would throw the
    // boundary TypeError where Node lets the value flow. Uses stay
    // checked per read like every any-origin value.
    if (call.type.kind === "dyn") return call;
    if (call.type.kind === "union" && rt.kind !== "union") {
      const helper = L.narrowedArmHelper(call.type.unionId, rt, call.loc);
      if (helper) return { kind: "call", callee: helper, args: [call], type: rt, loc: call.loc };
    }
    return L.coerceInto(expr, call, rt);
  }

/** True when the identifier resolves (through import aliases) to a
   * top-level function declaration of ANY program file (not merely a
   * same-named local shadowing one). Functions declared directly in a
   * FLATTENED namespace block count — splitFiles hoisted them into the
   * same collection lists top-level declarations ride. */
  export function isTopLevelFnSymbol(L: Lowerer, ident: ts.Identifier): boolean {
    const symbol = L.resolveValueSymbol(ident);
    const decl = symbol ? L.checker.declarationsOf(symbol)[0] : undefined;
    return (
      !!decl &&
      ts.isFunctionDeclaration(decl) &&
      (ts.isSourceFile(decl.parent) || L.nsBlocks.get(decl.parent) === "flattened")
    );
  }
