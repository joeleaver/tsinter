/* Assignment operators in VALUE position (exprs/binary.ts's lowerBinary
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  VOID,
  isUnitType,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { nsWritableTarget } from "../namespaces/references.js";
import { expandoWritableTarget } from "../lower-expando.js";
import { lowerMemberAssignValue } from "./assign-capture.js";
import { elementUpdateTarget, lowerElementUpdateValue } from "./element-update.js";
import { symbolFieldInfo } from "./field-target.js";
import { probeLower } from "./probes.js";
import { keptApart } from "../thenables/void-narrow.js";
import { lowerDynPrivateAssign } from "./private-dyn.js";

/** `target = right` in value position. (A void call's value is the
 * assignment's, whatever the variable holds of it: void-narrow.ts.) */
function assignedVariable(L: Lowerer, target: { id: string; type: IrType }, right: ts.Expression, loc: SrcLoc): IrExpr {
  const apart = keptApart(L, right, target.type);
  if (apart !== null && apart.decl !== null && apart.kept !== null) {
    const stmts: IrStmt[] = [apart.decl, { kind: "assign", localId: target.id, value: apart.stored, loc }];
    return { kind: "seqExpr", stmts, result: apart.kept, type: apart.kept.type, loc };
  }
  const value = apart?.stored ?? L.lowerExprExpecting(right, target.type);
  return { kind: "assignExpr", localId: target.id, value, type: target.type, loc };
}

// `x = e` and the compound assignments in VALUE position: the variable,
// module-property, member and destructuring targets that yield a value;
// everything else refuses.
export function lowerAssignmentExpr(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
): IrExpr {
  // `o.#k = v` through a dynamic value: Node's brand check, after the
  // right side (private-dyn.ts).
  const privateWrite = lowerDynPrivateAssign(L, expr);
  if (privateWrite !== null) {
    return { kind: "seqExpr", stmts: privateWrite.stmts, result: privateWrite.value, type: privateWrite.value.type, loc };
  }
  // `x = e` in EXPRESSION position (`while ((idx = s.indexOf("\n")) !== -1)`,
  // `f(x = v)`): evaluate e once, write the binding, yield the assigned
  // value — JS evaluation order. Variable targets only (locals and module
  // globals, captured/boxed included); the RHS coerces into the binding's
  // type exactly like statement position, and the expression's value is
  // the coerced binding-typed value (representation change only — never
  // observably different from JS's raw-RHS yield). Compound operators,
  // property/element targets, and destructuring targets stay fenced.
  if (op === ts.SyntaxKind.EqualsToken && ts.isIdentifier(expr.left)) {
    const target = L.resolveWritable(expr.left);
    if (!target) {
      L.rejectUnresolved(expr.left, `assignment to '${expr.left.text}' (not a writable local or module global)`);
    }
    return assignedVariable(L, target, expr.right, loc);
  }
  // `events.defaultMaxListeners = v` — the module-property write
  // Node validates (validateNumber(n, 'defaultMaxListeners', 0)):
  // the value crosses into the checked-dynamic tree and the runtime ladder throws
  // ERR_INVALID_ARG_TYPE / ERR_OUT_OF_RANGE with Node's exact slot
  // name; valid numbers apply. The expression's value is the RHS
  // (JS's assignment yield).
  if (
    op === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(expr.left) &&
    !expr.left.questionDotToken &&
    expr.left.name.text === "defaultMaxListeners"
  ) {
    const bi = L.builtinMemberOf(expr.left);
    if (bi && bi.module === "events" && bi.member === "defaultMaxListeners") {
      let rhs = L.lowerExpr(expr.right);
      if (isUnitType(rhs.type)) rhs = { kind: "dynFrom", value: rhs, type: DYN, loc: rhs.loc };
      if (rhs.type.kind === "dyn" || L.dynConvertible(rhs.type)) {
        const valTmp = L.declareHiddenLocal("%setVal", rhs.type);
        const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhs.type, loc });
        const dynVal: IrExpr =
          rhs.type.kind === "dyn" ? valRef() : { kind: "dynFrom", value: valRef(), type: DYN, loc };
        return {
          kind: "seqExpr",
          stmts: [
            { kind: "varDecl", localId: valTmp.id, init: rhs, loc },
            {
              kind: "exprStmt",
              expr: {
                kind: "libCall",
                fn: "emitter.setDefaultMaxChk",
                args: [dynVal, { kind: "strLit", value: "defaultMaxListeners", type: STRING, loc }],
                type: VOID,
                loc,
              },
              loc,
            },
          ],
          result: valRef(),
          type: rhs.type,
          loc,
        };
      }
    }
  }
  // Member targets whose storage IS a module global — namespace
  // members (`N.x`) and expando function members (`Foo.baz`): the
  // same assignExpr, since the "member" is a variable.
  if (
    op === ts.SyntaxKind.EqualsToken &&
    (ts.isPropertyAccessExpression(expr.left) || ts.isElementAccessExpression(expr.left)) &&
    !(ts.isPropertyAccessExpression(expr.left) && expr.left.questionDotToken)
  ) {
    const target =
      expandoWritableTarget(L, expr.left) ??
      (ts.isPropertyAccessExpression(expr.left) ? nsWritableTarget(L, expr.left) : null);
    if (target) {
      return assignedVariable(L, target, expr.right, loc);
    }
    // `h.k = v` on an ISLAND receiver in VALUE position: the engine
    // property write (setProp throws the engine's TypeErrors on
    // nullish receivers, bridged catchably), the RHS value threaded
    // through as the expression's value.
    if (ts.isPropertyAccessExpression(expr.left) && !expr.left.questionDotToken && L.isIslandExpr(expr.left.expression)) {
      const recv = L.lowerExpr(expr.left.expression);
      const recvTmp = L.declareHiddenLocal("%setRecv", recv.type);
      let rhsVal = L.lowerExpr(expr.right);
      // A bare unit RHS (`exports.a = exports.b = void 0`, the webpack
      // export reset on a JavaScript `exports` parameter) has no
      // standalone slot: it rides as the engine's own undefined or
      // null, the value the write stores anyway (GH #180).
      if (isUnitType(rhsVal.type)) rhsVal = L.jsvalIn(rhsVal, expr.right);
      const valTmp = L.declareHiddenLocal("%setVal", rhsVal.type);
      const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhsVal.type, loc });
      return {
        kind: "seqExpr",
        stmts: [
          { kind: "varDecl", localId: recvTmp.id, init: recv, loc },
          { kind: "varDecl", localId: valTmp.id, init: rhsVal, loc },
          {
            kind: "exprStmt",
            expr: {
              kind: "jsOp",
              op: "setProp",
              name: expr.left.name.text,
              args: [{ kind: "varRef", localId: recvTmp.id, type: recv.type, loc }, L.jsvalIn(valRef(), expr.right)],
              type: VOID,
              loc,
            },
            loc,
          },
        ],
        result: valRef(),
        type: rhsVal.type,
        loc,
      };
    }
    // `h.k = v` on a CHECKED-DYNAMIC receiver in VALUE position
    // (`var _ = module.exports = foo`): receiver first, then RHS
    // (JS's reference-before-value order), the keyed write, and the
    // RHS value is the expression's value — its OWN type, so the
    // consumer sees exactly what the checker typed.
    if (ts.isPropertyAccessExpression(expr.left) && !expr.left.questionDotToken) {
      const recv = probeLower(L, expr.left.expression);
      if (recv && recv.type.kind === "dyn") {
        const recvTmp = L.declareHiddenLocal("%setRecv", DYN);
        // A bare unit RHS (`a.x = b.y = void 0`, the bundler's export
        // reset) has no standalone slot: it rides as the dyn unit, the
        // value the dyn write stores anyway (GH #107: an undefinedT
        // temp was an ICE).
        let rhsVal = L.lowerExpr(expr.right);
        if (isUnitType(rhsVal.type)) rhsVal = { kind: "dynFrom", value: rhsVal, type: DYN, loc: rhsVal.loc };
        const valTmp = L.declareHiddenLocal("%setVal", rhsVal.type);
        const valRef = (): IrExpr => ({ kind: "varRef", localId: valTmp.id, type: rhsVal.type, loc });
        const stored = L.coerceToExpected(valRef(), DYN);
        if (stored.type.kind !== "dyn") {
          L.unsupported("SC1101", expr.right, `assigning '${L.fmt(rhsVal.type)}' values into a checked-dynamic member`);
        }
        const key: IrExpr = { kind: "strLit", value: expr.left.name.text, type: STRING, loc: locOf(expr.left.name) };
        return {
          kind: "seqExpr",
          stmts: [
            { kind: "varDecl", localId: recvTmp.id, init: recv, loc },
            { kind: "varDecl", localId: valTmp.id, init: rhsVal, loc },
            {
              kind: "exprStmt",
              expr: { kind: "libCall", fn: "dyn.keySet", args: [{ kind: "varRef", localId: recvTmp.id, type: DYN, loc }, key, stored], type: VOID, loc },
              loc,
            },
          ],
          result: valRef(),
          type: rhsVal.type,
          loc,
        };
      }
    }
  }
  if (
    op === ts.SyntaxKind.EqualsToken &&
    (ts.isPropertyAccessExpression(expr.left) || ts.isElementAccessExpression(expr.left)) &&
    !expr.left.questionDotToken
  ) {
    const v = lowerMemberAssignValue(L, expr);
    if (v) return v;
  }
  // Destructuring assignment in VALUE position (`(() => [i] = [i+1])()`,
  // `({} = {x} = a)`, `var d = ([] = src)`): the statement machinery's
  // parts under a seqExpr — the expression's value is the RHS value
  // (JS's GetValue of the right reference), which is exactly the
  // parts' hidden temp.
  if (
    op === ts.SyntaxKind.EqualsToken &&
    (ts.isObjectLiteralExpression(expr.left) || ts.isArrayLiteralExpression(expr.left))
  ) {
    const parts = L.lowerDestructuringAssignParts(expr.left, expr.right, loc);
    return { kind: "seqExpr", stmts: parts.stmts, result: parts.value, type: parts.value.type, loc };
  }
  // GH #254: `x ??= e` in VALUE position over a dynamic variable or a
  // union one: the statement (e only when x is nullish), then x's value
  // afterwards — the expression's value either way. A typed non-union
  // variable keeps the refusal below: its slot can read a zero value
  // where Node has undefined (`let m!: number`, GH #255).
  if (op === ts.SyntaxKind.QuestionQuestionEqualsToken && ts.isIdentifier(expr.left)) {
    const target = L.resolveWritable(expr.left);
    if (target && (target.type.kind === "dyn" || target.type.kind === "jsval" || target.type.kind === "union")) {
      const stmt = L.lowerExprStatement(expr);
      return {
        kind: "seqExpr",
        stmts: [stmt],
        result: { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) },
        type: target.type,
        loc,
      };
    }
  }
  // GH #726: `a[i] op= v`, `a[i] &&= v` … in value position — the update
  // lowering (element-update.ts); a symbol-keyed class field keeps the
  // refusal below.
  if (op !== ts.SyntaxKind.EqualsToken) {
    const el = elementUpdateTarget(expr);
    if (el !== null && !symbolFieldInfo(L, el)) return lowerElementUpdateValue(L, expr);
  }
  L.unsupported(
    "SC1090",
    expr,
    op === ts.SyntaxKind.EqualsToken
      ? "assignment to non-variables as an expression (only `x = e` over a variable yields a value; write property/destructuring assignments as statements)"
      : "compound assignment as an expression (write `x op= e` as a statement, or spell out `x = x op e`)",
  );
}
