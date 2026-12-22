/* Prefix unary operators and increment/decrement. */
import { programHoldsBigint } from "../big-widen.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, IrType, JSVAL, RUNTIME_ERROR_CLASSES } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { bigLitOf, lowerBigIncDec, lowerBigUnary, lowerBigUnaryPlus } from "../lower-bigint.js";
import { elementUpdateTarget, lowerElementUpdateValue } from "./element-update.js";
import { symbolFieldInfo, symbolFieldTarget } from "./field-target.js";
import { undefRecvGuard } from "./undef-guards.js";
import { toNumberCanon } from "./undef-values.js";

/** An island operand (any/unknown on the one-world lanes) seen by a
 * checked-dynamic lowering: the same \$dyn value under the dyn type. */
export function asDynOperand(e: IrExpr): IrExpr {
  if (e.type.kind !== "jsval") return e;
  // A checked-dynamic value marshaled in right here: that value itself
  // (the folds over `dynCheck(dynFrom(f))` see their own shape).
  if (e.kind === "jsMarshal" && e.value.type.kind === "dyn") return e.value;
  return { kind: "dynFromJsval", value: e, type: DYN, loc: e.loc };
}

export function lowerPrefixUnary(L: Lowerer, expr: ts.PrefixUnaryExpression): IrExpr {
    const loc = locOf(expr);
    switch (expr.operator) {
      case ts.SyntaxKind.MinusToken: {
        const operand = L.lowerExpr(expr.operand);
        if (operand.type.kind === "jsval") {
          return { kind: "jsOp", op: "neg", args: [operand], type: JSVAL, loc };
        }
        // GH #187 (big-widen.ts): a checked-dynamic operand (a JavaScript
        // source's `any`) where the program can hold a bigint negates in
        // the island: a bigint stays one.
        if (operand.type.kind === "dyn" && L.sharedDynamic && L.bigWiden) {
          return { kind: "jsOp", op: "neg", args: [L.jsvalIn(operand, expr.operand)], type: JSVAL, loc };
        }
        // GH #961: an element of a borrowed slice's list: Node's ToNumber.
        if (operand.type.kind === "dyn" && L.borrowed.operators.has(expr)) {
          return { kind: "unary", op: "-", operand: { kind: "libCall", fn: "dyn.toNumber", args: [operand], type: F64, loc }, type: F64, loc };
        }
        if (operand.type.kind === "bigint") return lowerBigUnary("-", operand, loc);
        if (operand.type.kind !== "f64") L.unsupported("SC1043", expr);
        if (operand.kind === "numLit") return { ...operand, value: -operand.value, loc };
        return { kind: "unary", op: "-", operand, type: F64, loc };
      }
      case ts.SyntaxKind.PlusToken: {
        const operand = L.lowerExpr(expr.operand);
        // Unary + is ToNumber; on an already-number operand it's identity,
        // and a STRING operand runs the runtime's ECMA-exact StringToNumber
        // (num.fromString — Number(aString)'s lowering).
        if (operand.type.kind === "jsval") {
          return { kind: "jsOp", op: "plus", args: [operand], type: JSVAL, loc };
        }
        if (operand.type.kind === "string") {
          return { kind: "libCall", fn: "num.fromString", args: [operand], type: F64, loc };
        }
        if (operand.type.kind === "bigint") return lowerBigUnaryPlus(operand, loc);
        // A checked-dynamic operand (a JavaScript source's `any`, moment's
        // `+posNegDuration > 0`): plain ToNumber — the dyn tree's own
        // conversion (undefined NaN, null 0, booleans 1/0, strings by the
        // StringNumericLiteral grammar). Not `Number(x)`'s lowering: that is
        // `dyn.numberCall`, ToNumeric and then a BigInt to its Number, where
        // `+` on a BigInt throws. Where the program can hold a bigint, the
        // island's `+` (Node's TypeError on one).
        if (operand.type.kind === "dyn") {
          if (L.sharedDynamic && L.bigWiden) {
            return { kind: "jsOp", op: "plus", args: [L.jsvalIn(operand, expr.operand)], type: JSVAL, loc };
          }
          return { kind: "libCall", fn: "dyn.toNumber", args: [operand], type: F64, loc };
        }
        if (operand.type.kind !== "f64") L.unsupported("SC1043", expr);
        return toNumberCanon(L, operand);
      }
      case ts.SyntaxKind.ExclamationToken: {
        // `!x` is ToBoolean-then-negate: f64/string operands go through toBool.
        const operand = L.ensureBool(L.lowerExpr(expr.operand), expr.operand);
        return { kind: "unary", op: "!", operand, type: BOOL, loc };
      }
      case ts.SyntaxKind.TildeToken: {
        // `~x`: ToInt32, complement, back to f64 (JS-exact, incl. NaN → -1).
        let operand = L.lowerExpr(expr.operand);
        if (operand.type.kind === "bigint") return lowerBigUnary("~", operand, loc);
        // An implicit-any JS operand (picocolors' `~index`): the binary
        // operators' checked-number stance (SEMANTICS.md S015's amendment)
        // — the value CHECKS as a number and computes natively; any other
        // kind stops at the SC1100 "expected number" fence (not
        // catchable), never a silent ToNumber.
        if (operand.type.kind === "dyn" && isJsSourceFile(expr.getSourceFile())) {
          // (GH #961: an element of a borrowed slice's list converts.)
          operand = !L.bigWiden && L.borrowed.operators.has(expr)
            ? { kind: "libCall", fn: "dyn.toNumber", args: [operand], type: F64, loc: operand.loc }
            : { kind: "dynCheck", value: operand, type: F64, loc: operand.loc };
        }
        if (operand.type.kind !== "f64") L.unsupported("SC1043", expr);
        return { kind: "unary", op: "~", operand, type: F64, loc };
      }
      case ts.SyntaxKind.PlusPlusToken:
      case ts.SyntaxKind.MinusMinusToken:
        // `++x` / `--x` in expression position: yields the NEW value.
        return lowerIncDec(L, expr, true);
    }
    L.unsupported("SC1090", expr, `syntax '${ts.SyntaxKind[expr.kind]}'`);
  }

/** `x++`/`x--`/`++x`/`--x` in EXPRESSION position — the incDec node:
   * read, write ±1, yield old (postfix) or new (prefix) value. Receivers
   * are f64 LOCALS or module globals (captured/boxed included — the
   * backend reads/writes through the box); record fields and array
   * elements keep the fence in value position (statement-position `obj.f++`
   * still desugars through the compound-field path). */
  export function lowerIncDec(
    L: Lowerer,
    expr: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    prefix: boolean,
  ): IrExpr {
    const loc = locOf(expr);
    const op = expr.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-";
    if (!ts.isIdentifier(expr.operand)) {
      // CLASS-FIELD receivers (`if (--this.limit === 0)` — countdown.js's
      // dec(); `--this[kLimit]` — its symbol-keyed spelling): a single-
      // evaluation read-modify-write over the instance, yielding old/new
      // like the local form. f64 fields are JS-exact; CHECKED-DYNAMIC
      // fields (implicit-any ctor assignments in JS) take the dyn
      // arithmetic stance — the number validates out (dynCheck's
      // catchable TypeError, never a silent ToNumber; SEMANTICS.md
      // S009's third amendment). Array elements, record fields, and
      // accessor-backed names keep the fence.
      if (
        (ts.isPropertyAccessExpression(expr.operand) || ts.isElementAccessExpression(expr.operand)) &&
        !expr.operand.questionDotToken
      ) {
        const target = ts.isPropertyAccessExpression(expr.operand)
          ? L.fieldTarget(expr.operand)
          : symbolFieldTarget(L, expr.operand);
        if (
          target?.container === "class" &&
          !RUNTIME_ERROR_CLASSES.has(target.className) &&
          (target.fieldType.kind === "f64" ||
            ((target.fieldType.kind === "dyn" || (L.sharedDynamic && target.fieldType.kind === "jsval")) && isJsSourceFile(expr.getSourceFile())))
        ) {
          return {
            kind: "fieldIncDec",
            op,
            prefix,
            // Unit U (S119 (a)): `k.v++` reads first, Node's TypeError names it.
            obj: expr.operand.expression.kind === ts.SyntaxKind.ThisKeyword ? target.obj : undefRecvGuard(L, target.obj, target.field, loc),
            className: target.className,
            field: target.field,
            // One world (U1b): an island field is the same $dyn slot.
            fieldDyn: target.fieldType.kind === "dyn" || target.fieldType.kind === "jsval",
            type: F64,
            loc,
          };
        }
      }
      // GH #726: an element (`a[i]++`, `--xs[k]`) — the update lowering
      // (element-update.ts). Record fields and symbol-keyed fields the
      // form above does not take keep the refusal: statement position has
      // their desugar; value position does not yet.
      if (ts.isElementAccessExpression(expr.operand) && !symbolFieldInfo(L, expr.operand) && elementUpdateTarget(expr) !== null) {
        return lowerElementUpdateValue(L, expr);
      }
      L.unsupported(
        "SC1045",
        expr,
        "increment/decrement of record fields or elements in expression position",
      );
    }
    const target = L.resolveWritable(expr.operand);
    if (!target) {
      L.rejectUnresolved(expr.operand, `increment/decrement of '${expr.operand.text}' (not a writable local or module global)`);
    }
    if (target.type.kind === "bigint") return lowerBigIncDec(L, target, op, prefix, loc);
    if ((target.type.kind === "dyn" || target.type.kind === "jsval") && !isJsSourceFile(expr.getSourceFile())) {
      return lowerAnyIncDec(L, expr, target, prefix);
    }
    if (target.type.kind !== "f64") L.unsupported("SC1043", expr);
    return { kind: "incDec", op, prefix, localId: target.id, type: F64, loc };
  }

/** `x++` / `--x` over an 'any'-typed VARIABLE in a TypeScript source (a
 * `noImplicitAny: false` loop counter, `let i, l` -- Vue's render helpers):
 * Node's update expression exactly. OldValue = ToNumeric(x) -- ONE
 * conversion, so an object's own valueOf/toString runs once and its throw
 * propagates; a string converts by the StringNumericLiteral grammar
 * ("1" -> 2, never "11"); undefined NaN, null 0, booleans 1/0 -- then x
 * takes OldValue +/- 1 and the expression yields OldValue (postfix) or the
 * new value (prefix). Where the program can hold a bigint, a bigint stays
 * one (1n steps it) through the island operators; a program that holds
 * bigints without them stops by name rather than convert one to a number.
 * (JavaScript sources keep their S009 number-validating stance.) */
export function lowerAnyIncDec(
  L: Lowerer,
  expr: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
  target: { id: string; type: IrType },
  prefix: boolean,
): IrExpr {
  const loc = locOf(expr);
  const read: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc };
  const step = anyIncDecSteps(L, expr, read, expr.operator === ts.SyntaxKind.PlusPlusToken);
  return {
    kind: "seqExpr",
    stmts: [...step.stmts, { kind: "assign", localId: target.id, value: L.coerceInto(expr, step.next, target.type), loc }],
    result: prefix ? step.next : step.old,
    type: step.type,
    loc,
  };
}

/** The value half of lowerAnyIncDec over `read` (an 'any' value): the
 * statements that compute OldValue = ToNumeric(read) and OldValue ± 1 into
 * hidden locals, and reads of both (`type` is theirs). The caller writes
 * `next` back — a variable (lowerAnyIncDec) or an element
 * (element-update.ts). */
export function anyIncDecSteps(
  L: Lowerer,
  expr: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
  read: IrExpr,
  plus: boolean,
): { stmts: IrStmt[]; old: IrExpr; next: IrExpr; type: IrType } {
  const loc = locOf(expr);
  if (L.bigWiden) {
    // ToNumeric through the island: neg(neg(x)) converts once (the inner
    // neg runs the object protocol; the outer one sees a primitive) and
    // keeps a bigint a bigint (and -0 as -0).
    const oldT = L.declareHiddenLocal("%anyOld", JSVAL);
    const newT = L.declareHiddenLocal("%anyNew", JSVAL);
    const old = (): IrExpr => ({ kind: "varRef", localId: oldT.id, type: JSVAL, loc });
    const neg1: IrExpr = { kind: "jsOp", op: "neg", args: [L.jsvalIn(read, expr.operand)], type: JSVAL, loc };
    const numeric: IrExpr = { kind: "jsOp", op: "neg", args: [neg1], type: JSVAL, loc };
    const step = (one: IrExpr): IrExpr => ({ kind: "jsOp", op: plus ? "add" : "sub", args: [old(), L.jsvalIn(one, expr)], type: JSVAL, loc });
    const next: IrExpr = {
      kind: "ternary",
      cond: { kind: "dynTest", test: "number", value: { kind: "dynFromJsval", value: old(), type: DYN, loc }, type: BOOL, loc },
      then: step({ kind: "numLit", value: 1, type: F64, loc }),
      else_: step(bigLitOf(1n, loc)),
      type: JSVAL,
      loc,
    };
    return {
      stmts: [
        { kind: "varDecl", localId: oldT.id, init: numeric, loc },
        { kind: "varDecl", localId: newT.id, init: next, loc },
      ],
      old: old(),
      next: { kind: "varRef", localId: newT.id, type: JSVAL, loc },
      type: JSVAL,
    };
  }
  if (programHoldsBigint(L.program, L.moduleOrder)) {
    L.unsupported("SC1090", expr.operand, "increment/decrement of an 'any' value in a program that holds bigints on this lane");
  }
  const oldT = L.declareHiddenLocal("%anyOld", F64);
  const newT = L.declareHiddenLocal("%anyNew", F64);
  const old = (): IrExpr => ({ kind: "varRef", localId: oldT.id, type: F64, loc });
  const next: IrExpr = { kind: "bin", op: plus ? "+" : "-", left: old(), right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc };
  const numeric: IrExpr = { kind: "libCall", fn: "dyn.toNumber", args: [asDynOperand(read)], type: F64, loc };
  return {
    stmts: [
      { kind: "varDecl", localId: oldT.id, init: numeric, loc },
      { kind: "varDecl", localId: newT.id, init: next, loc },
    ],
    old: old(),
    next: { kind: "varRef", localId: newT.id, type: F64, loc },
    type: F64,
  };
}
