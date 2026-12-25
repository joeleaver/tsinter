/* lowerExprInner: the expression dispatch, one lowerer per run of expression
 * forms, called in order. The forms live in siblings: expr-early.ts (the
 * Error-family reads and the object-model forms), expr-literals.ts (literals,
 * the erasing wrappers, the globalThis copy fences), expr-island-literal.ts
 * (island object and array literals), expr-typeof.ts, expr-ident.ts
 * (identifier reads), expr-function-forms.ts (function and class values,
 * `this`, `super`, `new`), expr-await.ts, expr-member.ts and
 * expr-member-fallback.ts (member reads). */
import * as ts from "../../ts7/adapter.js";
import { UNSUPPORTED } from "../../../diagnostics/registry/unsupported.js";
import type { Lowerer } from "../lowerer.js";
import { forgetSpreadSnapshots } from "../record-order/copies.js";
import { IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { UNSUPPORTED_EXPR } from "../surfaces/syntax.js";
import { lowerYield } from "../lower-generators.js";
import { lowerBigIntLiteral } from "../lower-bigint.js";
import { lowerTernary } from "./conditional.js";
import { withLiteralOrder } from "./object-literal-order.js";
import { lowerDynChainTail } from "./dyn-chain.js";
import { chainTailClaimed } from "./optional-chain.js";
import { lowerIncDec } from "./unary.js";
import { lowerAwaitExpr } from "./expr-await.js";
import { lowerErrorFamilyRead, lowerObjModelForm } from "./expr-early.js";
import { lowerFunctionValueForm } from "./expr-function-forms.js";
import { lowerIdentBindingRead, lowerIdentGlobalRead } from "./expr-ident.js";
import { lowerIslandLiteral } from "./expr-island-literal.js";
import { lowerGlobalThisCopy, lowerLiteralOrWrapper } from "./expr-literals.js";
import { lowerMemberLastResort } from "./expr-member-fallback.js";
import { lowerMemberModuleOrField, lowerMemberSpecialForm } from "./expr-member.js";
import { lowerTypeofExpr } from "./expr-typeof.js";
import { lowerDynPrivateRead } from "./private-dyn.js";
import { tupleArmsInSlot } from "../tuple-arms.js";

export function lowerExprInner(L: Lowerer, expr: ts.Expression): IrExpr {
    const loc = locOf(expr);
    // Error-family constructor reads (expr-early.ts).
    const errorFamily = lowerErrorFamilyRead(L, expr);
    if (errorFamily !== undefined) return errorFamily;

    // An optional chain's guarded receiver: already evaluated by the
    // enclosing optChain — read the bind temp instead of re-lowering.
    const chainRecv = L.chainRecvByNode.get(expr);
    if (chainRecv) return { ...chainRecv, loc };

    if (ts.isBigIntLiteral(expr)) return lowerBigIntLiteral(expr);
    // The object-model forms (expr-early.ts).
    const objModel = lowerObjModelForm(L, expr, loc);
    if (objModel !== undefined) return objModel;

    // Literals and the erasing wrappers (expr-literals.ts).
    const literal = lowerLiteralOrWrapper(L, expr, loc);
    if (literal !== undefined) return literal;
    // Copies of and reflection over globalThis (expr-literals.ts).
    const globalThisCopy = lowerGlobalThisCopy(L, expr);
    if (globalThisCopy !== undefined) return globalThisCopy;
    // Island object and array literals (expr-island-literal.ts).
    const islandLit = lowerIslandLiteral(L, expr, loc);
    if (islandLit !== undefined) return islandLit;
    // `typeof x` (expr-typeof.ts).
    const typeofExpr = lowerTypeofExpr(L, expr, loc);
    if (typeofExpr !== undefined) return typeofExpr;
    if (ts.isIdentifier(expr)) {
      // Identifier reads: the program's bindings, then the globals and the
      // fences, where a binding nothing lowers is refused (expr-ident.ts).
      const identBinding = lowerIdentBindingRead(L, expr, loc);
      if (identBinding !== undefined) return identBinding;
      return lowerIdentGlobalRead(L, expr, loc);
    }
    // Function and class values, `this`, `super`, `new` (expr-function-forms.ts).
    const fnValue = lowerFunctionValueForm(L, expr, loc);
    if (fnValue !== undefined) return fnValue;
    // `await x` (expr-await.ts).
    const awaited = lowerAwaitExpr(L, expr, loc);
    if (awaited !== undefined) return awaited;
    if (ts.isYieldExpression(expr)) return lowerYield(L, expr);
    if (ts.isPrefixUnaryExpression(expr)) return L.lowerPrefixUnary(expr);
    // `x++` / `x--` in expression position: yields the OLD value.
    if (ts.isPostfixUnaryExpression(expr)) return lowerIncDec(L, expr, false);
    // A tuple or an array, stored where an array is declared (tuple-arms.ts).
    const sharedArms = tupleArmsInSlot(L, expr);
    if (sharedArms !== null) return sharedArms;
    if (ts.isBinaryExpression(expr)) return L.lowerBinary(expr);
    if (ts.isCallExpression(expr)) {
      // The tail of an optional chain whose `?.` sits deeper
      // (`x?.trim().toLowerCase()`): the whole tail short-circuits with
      // the guard, so it lowers as one chain (over a dynamic receiver:
      // dyn-chain.ts).
      if (chainTailClaimed(L, expr)) return L.lowerOptionalChain(expr);
      const dynTail = lowerDynChainTail(L, expr);
      if (dynTail !== null) return dynTail;
      return L.lowerCall(expr);
    }
    if (ts.isArrayLiteralExpression(expr)) return L.lowerArrayLiteral(expr);
    if (ts.isObjectLiteralExpression(expr)) {
      forgetSpreadSnapshots(L, expr);
      return withLiteralOrder(L, expr, L.lowerObjectLiteral(expr));
    }
    if (ts.isElementAccessExpression(expr)) return L.lowerElementAccess(expr);
    if (ts.isConditionalExpression(expr)) return lowerTernary(L, expr);

    if (ts.isPropertyAccessExpression(expr)) {
      // Member reads: the special forms, the module and field reads
      // (expr-member.ts), then the last resorts, where a member nothing lowers is
      // refused (expr-member-fallback.ts). A private member of an `any`
      // value checks its brand first (private-dyn.ts).
      const dynPrivate = lowerDynPrivateRead(L, expr, loc);
      if (dynPrivate !== undefined) return dynPrivate;
      const memberSpecial = lowerMemberSpecialForm(L, expr, loc);
      if (memberSpecial !== undefined) return memberSpecial;
      const memberModule = lowerMemberModuleOrField(L, expr, loc);
      if (memberModule !== undefined) return memberModule;
      return lowerMemberLastResort(L, expr, loc);
    }

    // Meta-properties, named: `new.target` reflects HOW a function was
    // invoked (compiled functions are never constructors of themselves —
    // no runtime invocation record exists), and `import.meta`/
    // `import.defer` are module-loader surface a native binary does not
    // carry.
    if (ts.isMetaProperty(expr)) {
      const name =
        expr.keywordToken === ts.SyntaxKind.NewKeyword ? "new.target" : `import.${expr.name.text}`;
      L.unsupported(
        "SC1090",
        expr,
        name === "new.target"
          ? "'new.target' (no runtime invocation record exists in compiled code)"
          : `'${name}' (module-loader metadata has no equivalent in a compiled binary)`,
      );
    }

    const entry = UNSUPPORTED_EXPR[expr.kind];
    if (entry) L.unsupported(entry.code as `SC${number}` & keyof typeof UNSUPPORTED, expr, entry.feature);
    L.unsupported("SC1090", expr, `syntax '${ts.SyntaxKind[expr.kind]}'`);
  }
