/* The `input` of execSync and execFileSync where it may be undefined. Node
 * looks at what the operand gives when the call runs: undefined or null is
 * no input, "" is an empty one. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, STRING, UNDEFINED_T, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { declaredIr } from "../narrowing-checked.js";
import type { OperandOrder } from "./in-order.js";
import { armsOf, bool, str } from "./shared.js";

/** Its text ("" for none), and whether there is one. */
export interface ChildInput {
  input: IrExpr;
  hasInput: IrExpr;
}

/** Side-effect-free read shapes — identifiers and (optional) property
 * access chains over them (`options?.input`) — the shapes a lowering may
 * evaluate more than once (the readOpt re-read discipline). */
function isPureReadShape(e: ts.Expression): boolean {
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword) return true;
  if (ts.isPropertyAccessExpression(e)) return isPureReadShape(e.expression);
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return isPureReadShape(e.expression);
  return false;
}

/** `node` without parentheses and what only TypeScript sees. */
function bare(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertion(node) || ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)) node = node.expression;
  return node;
}

/** The input `node`, whose type TypeScript says is undefined. That may only
 * be narrowed: a variable declared to hold text may have been set by a call
 * since (GH #720), so a plain variable is read. What it holds counts if it
 * is text; anything else is no input, as is every other operand of that
 * type, which is not evaluated (SEMANTICS.md S168). */
export function narrowedInput(L: Lowerer, node: ts.Expression, order: OperandOrder): ChildInput | null {
  const variable = bare(node);
  if (!ts.isIdentifier(variable) || variable.text === "undefined") return null;
  const declared = declaredIr(L, variable);
  if (declared === null || armsOf(L, declared).every((a) => a.kind !== "string")) return null;
  const value = L.lowerExpr(variable);
  if (value.type.kind !== "union") return null;
  const tag = L.armTag(value.type.unionId, STRING);
  if (tag < 0) return null;
  const { loc } = value;
  const read = order.value(value);
  const { unionId } = value.type;
  const hasInput: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: read, type: BOOL, loc };
  return { hasInput, input: textWhere(hasInput, read, unionId, tag, loc) };
}

/** The input `node`, of a union type with text and undefined. Null where
 * its type is another. What it holds beside text, undefined and null
 * stops by name. */
export function optionalInput(L: Lowerer, node: ts.Expression, order: OperandOrder, family: string, loc: SrcLoc): ChildInput | null {
  const t: IrType | null = L.mapTypeOf(L.typeOf(node));
  if (t?.kind !== "union") return null;
  const { unionId } = t;
  const text = L.armTag(unionId, STRING);
  if (text < 0 || L.armTag(unionId, UNDEFINED_T) < 0) return null;
  const pure = isPureReadShape(node);
  const value = pure || ts.isCallExpression(bare(node)) ? L.lowerExpr(node) : null;
  if (value === null || (!pure && (value.type.kind !== "union" || value.type.unionId !== unionId))) {
    L.noLowering(`${family} with a computed optional input`, node, "the undefined test re-reads the expression — bind the input to a const first");
  }
  const read = pure ? order.value(value) : order.hold(value);
  // (`&&` over the tags: there is text, or something the narrowing stops at.)
  const hasInput = armsOf(L, t).flatMap((arm): IrExpr[] => (arm.kind === "undefinedT" || arm.kind === "nullT"
    ? [{ kind: "unionIsTag", unionId, tag: L.armTag(unionId, arm), negated: true, value: read, type: BOOL, loc }]
    : [])).reduce((left, right) => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc }));
  return { hasInput, input: textWhere(hasInput, read, unionId, text, loc) };
}

const textWhere = (is: IrExpr, read: IrExpr, unionId: string, tag: number, loc: SrcLoc): IrExpr => ({
  kind: "ternary",
  cond: is,
  then: { kind: "unionNarrow", unionId, tag, value: read, type: STRING, loc },
  else_: str("", loc),
  type: STRING,
  loc,
});

/** No input. */
export const noInput = (loc: SrcLoc): ChildInput => ({ input: str("", loc), hasInput: bool(false, loc) });
