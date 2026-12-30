/* Static members reached through a class value that may be missing (GH #1283,
 * SEMANTICS.md S119). The member itself is known at compile time, so nothing
 * else looks at the value: the test is all that evaluates it. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, INSTANCEOF_MSG, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { pureReemittable } from "../exprs/operands.js";
import { mayBeMissing, present } from "../exprs/present.js";
import type { Lowerer } from "../lowerer.js";
import { exactClassOfReceiver } from "./statics.js";

/** The class value `recv`, or null where it surely is there: `this`, and a
 * binding of one class that nothing else is ever assigned to. */
function classValueToTest(L: Lowerer, recv: ts.Expression): IrExpr | null {
  if (recv.kind === ts.SyntaxKind.ThisKeyword || exactClassOfReceiver(L, recv) !== null) return null;
  const value = L.lowerExpr(recv);
  return value.type.kind === "classval" && mayBeMissing(L, value) ? value : null;
}

/** `build()`, after Node's TypeError for reading the member off a missing
 * class: a call's arguments run behind it. */
export function afterClassRead(L: Lowerer, access: ts.PropertyAccessExpression, build: () => IrExpr | null): IrExpr | null {
  const value = classValueToTest(L, access.expression);
  const result = build();
  if (value === null || result === null) return result;
  const loc = locOf(access);
  const test: IrStmt = { kind: "exprStmt", expr: present(L, value, { read: access.name.text }), loc };
  return { kind: "seqExpr", stmts: [test], result, type: result.type, loc };
}

/** The write of `value` to the static's variable `globalId`, after Node's
 * TypeError for a missing class: that comes once the value has run. */
export function classWrite(L: Lowerer, target: ts.PropertyAccessExpression, globalId: string, value: () => IrExpr): IrStmt {
  const loc = locOf(target.parent);
  const recv = classValueToTest(L, target.expression);
  if (recv === null) return { kind: "assign", localId: globalId, value: value(), loc };
  const cls = L.declareHiddenLocal("%class", recv.type);
  const given = value();
  const held = L.declareHiddenLocal("%static", given.type);
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: cls.id, init: recv, loc },
      { kind: "varDecl", localId: held.id, init: given, loc },
      {
        kind: "exprStmt",
        expr: present(L, { kind: "varRef", localId: cls.id, type: recv.type, loc }, { text: `Cannot set properties of undefined (setting '${target.name.text}')` }),
        loc,
      },
      { kind: "assign", localId: globalId, value: { kind: "varRef", localId: held.id, type: given.type, loc }, loc },
    ],
    loc,
  };
}

/** `left instanceof right` where the static classes give the `answer`, after
 * Node's TypeError for a missing class. */
export function afterClassTest(L: Lowerer, left: IrExpr, right: ts.Expression, loc: SrcLoc, answer: (left: IrExpr) => IrExpr): IrExpr {
  const value = classValueToTest(L, right);
  if (value === null) return answer(left);
  const test: IrStmt = { kind: "exprStmt", expr: present(L, value, { text: INSTANCEOF_MSG }), loc };
  if (pureReemittable(left)) return { kind: "seqExpr", stmts: [test], result: answer(left), type: BOOL, loc };
  const held = L.declareHiddenLocal("%inst", left.type);
  const first: IrStmt = { kind: "varDecl", localId: held.id, init: left, loc };
  return { kind: "seqExpr", stmts: [first, test], result: answer({ kind: "varRef", localId: held.id, type: left.type, loc }), type: BOOL, loc };
}
