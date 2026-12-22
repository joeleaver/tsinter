/* The `input` of execSync and execFileSync where TypeScript calls it
 * undefined, or a value that may be. Node looks at what the operand gives
 * when the call runs: undefined or null is no input, "" is an empty one.
 *
 * That the type says undefined is not enough to leave the operand out: it
 * may only be narrowed to that, and a call have set the variable, the
 * element or the property since (GH #720). So the operand is read, through
 * the forms that choose between values, down to the places themselves, each
 * with the type it was declared with. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, STRING, VOID, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { unusedOperand, unusedValue } from "../exprs/unused-operand.js";
import { declaredIr } from "../narrowing-checked.js";
import { and, assign, bool, ifs, onArms, optionFence, ref, str, strEq } from "./shared.js";

const UNIT = ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Null;

/** Is `node` undefined to TypeScript, narrowed or not? */
export const typedUndefined = (L: Lowerer, node: ts.Expression): boolean => (L.typeOf(node).flags & ts.TypeFlags.Undefined) !== 0;

/** `node` without parentheses and what only TypeScript sees. */
function bare(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertion(node) || ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

/** The operator of a binary expression that answers one of its operands. */
function choice(node: ts.Expression): { op: "??" | "||" | "&&" | ","; left: ts.Expression; right: ts.Expression } | null {
  if (!ts.isBinaryExpression(node)) return null;
  const { left, right } = node;
  switch (node.operatorToken.kind) {
    case ts.SyntaxKind.QuestionQuestionToken:
      return { op: "??", left, right };
    case ts.SyntaxKind.BarBarToken:
      return { op: "||", left, right };
    case ts.SyntaxKind.AmpersandAmpersandToken:
      return { op: "&&", left, right };
    case ts.SyntaxKind.CommaToken:
      return { op: ",", left, right };
    default:
      return null;
  }
}

/** Is `node` undefined or null whatever ran before it: the literal, a place
 * declared so, or a call (whose type is its own, never narrowed)? A form
 * that chooses answers no: its arms are asked apart. */
export function neverInput(L: Lowerer, node: ts.Expression): boolean {
  const e = bare(node);
  if (ts.isConditionalExpression(e) || choice(e) !== null) return false;
  if ((L.typeOf(e).flags & UNIT) === 0 || ts.isElementAccessExpression(e)) return false;
  if (ts.isPropertyAccessExpression(e) || (ts.isIdentifier(e) && e.text !== "undefined")) {
    const declared = declaredIr(L, e)?.kind;
    return declared === "undefinedT" || declared === "void" || declared === "nullT";
  }
  return true;
}

/** Stops by name for an input that is not a string. (The operands' statements
 * stand inside an expression, where a stop itself cannot: a call can.) */
function notText(L: Lowerer, family: string, loc: SrcLoc): IrStmt {
  const key = `cp.input.stop:${family}`;
  let name = L.widthHelpers.get(key);
  if (name === undefined) {
    name = `%cp.input.stop.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    L.liftedFns.push({ name, params: [], returnType: VOID, locals: [], body: [optionFence(`${family} with an input that is not a string`, loc)], loc });
  }
  return { kind: "exprStmt", expr: { kind: "call", callee: name, args: [], type: VOID, loc }, loc };
}

/** Evaluates the `input` operand `node` on `out`: its text ("" for none),
 * and whether there is one. */
export function lowerInput(L: Lowerer, node: ts.Expression, family: string, out: IrStmt[]): { input: IrExpr; hasInput: IrExpr } {
  const at = locOf(node);
  const text = L.declareHiddenMutableLocal("%input", STRING).id;
  const has = L.declareHiddenMutableLocal("%hasinput", BOOL).id;
  const set = (value: IrExpr, is: boolean, loc: SrcLoc): IrStmt[] => [assign(text, value, loc), assign(has, bool(is, loc), loc)];
  out.push({ kind: "varDecl", localId: text, init: str("", at), loc: at }, { kind: "varDecl", localId: has, init: bool(false, at), loc: at });
  const input = ref(text, STRING, at);
  const hasInput = ref(has, BOOL, at);

  /** Sets the two to what `operand` gives; before it there is no input. */
  const give = (operand: ts.Expression, to: IrStmt[]): void => {
    const e = bare(operand);
    const loc = locOf(e);
    if (ts.isConditionalExpression(e)) {
      const cond = L.lowerCondition(e.condition);
      const [then, else_]: [IrStmt[], IrStmt[]] = [[], []];
      give(e.whenTrue, then);
      give(e.whenFalse, else_);
      to.push(ifs(cond, then, else_, loc));
      return;
    }
    const c = choice(e);
    if (c?.op === ",") {
      to.push(...unusedOperand(L, c.left));
      give(c.right, to);
      return;
    }
    if (c !== null) {
      give(c.left, to);
      const right: IrStmt[] = [];
      give(c.right, right);
      if (c.op === "??") to.push(ifs(hasInput, [], right, loc));
      else {
        const truthy = and(hasInput, strEq(input, str("", loc), loc, true), loc);
        if (c.op === "||") to.push(ifs(truthy, [], [...set(str("", loc), false, loc), ...right], loc));
        else to.push(ifs(truthy, [...set(str("", loc), false, loc), ...right], [], loc));
      }
      return;
    }
    if (neverInput(L, e)) {
      to.push(...unusedOperand(L, e));
      return;
    }
    let value = L.lowerExpr(e);
    const kind = value.type.kind;
    if (kind === "undefinedT" || kind === "nullT" || kind === "void") {
      to.push(...unusedValue(value));
      return;
    }
    if (kind === "jsval" || kind === "dyn") value = L.coerceToExpected(asDynOperand(value), L.envValueType());
    const held = L.declareHiddenLocal("%inputof", value.type).id;
    to.push({ kind: "varDecl", localId: held, init: value, loc });
    const what = `${family} with a computed input`;
    const none = (): IrStmt[] => [];
    const other = (): IrStmt[] => [notText(L, family, loc)];
    const read = ref(held, value.type, loc);
    to.push(...onArms(L, read, value.type, {
      string: (s) => (s === read && mayHoldSlotUndef(value) ? [ifs(isUndefExpr(read, true, loc), set(s, true, loc), null, loc)] : set(s, true, loc)),
      undefinedT: none,
      nullT: none,
      bytes: other,
      f64: other,
      bool: other,
      record: other,
      array: other,
      object: other,
    }, operand, what, loc));
  };
  give(node, out);
  return { input, hasInput };
}
