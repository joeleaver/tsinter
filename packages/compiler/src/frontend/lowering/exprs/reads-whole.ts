/* Which uses of a narrowed reference read the value itself (maybeNarrow's
 * subclass narrowings, S122). After `x instanceof D`, tsc types every read
 * of `x` as `D`; a write it did not track, or a type guard that lies, may
 * have put another value there. A read that needs `D` (a member, a slot of
 * type `D`) is narrowed and checked; a read that hands the value on or asks
 * it something every value answers (`typeof x`, `!x`, `x === y`, a slot
 * that takes each of its declared arms) reads it unnarrowed, as Node does,
 * and lowers as it did before the narrowing existed. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType, typeEquals } from "../../../ir/nodes.js";

/** Binary operators either operand of which is read whole: identity and
 * equality (whatever the arm), and `+` (ToPrimitive of the value itself). */
const WHOLE_OPERANDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.PlusToken,
]);

/** Logical operators: an operand is read for its truthiness only when the
 * whole expression is (`if (x && y)`); elsewhere its value is the result. */
const LOGICAL = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/** `node` with the wrappers that change nothing at run time around it. */
function outerOf(node: ts.Node): ts.Node {
  let n = node;
  while (ts.isParenthesizedExpression(n.parent) || ts.isNonNullExpression(n.parent) || ts.isSatisfiesExpression(n.parent)) n = n.parent;
  return n;
}

/** Is `o` (already unwrapped) read only for its truthiness: a condition,
 * `!`'s operand, or an operand of a logical expression that is itself one? */
function truthinessOnly(o: ts.Node): boolean {
  const p = o.parent;
  if ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === o) return true;
  if (ts.isForStatement(p) && p.condition === o) return true;
  if (ts.isConditionalExpression(p) && p.condition === o) return true;
  if (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) return true;
  if (ts.isBinaryExpression(p) && LOGICAL.has(p.operatorToken.kind)) return truthinessOnly(outerOf(p));
  return false;
}

/** Does a slot of checker type `ct` take each arm of `declared` (the
 * reference's IR type before the narrowing): `any`, `unknown`, that type
 * itself, or a union holding each of its arms? */
function slotTakes(L: Lowerer, ct: ts.Type, declared: IrType): boolean {
  if ((ct.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return true;
  const mapped = L.mapTypeOf(ct);
  if (mapped === null) return false;
  if (typeEquals(mapped, declared)) return true;
  if (mapped.kind !== "union") return false;
  const slotArms = L.unions.get(mapped.unionId)?.arms ?? [];
  const own = declared.kind === "union" ? L.unions.get(declared.unionId)?.arms : [declared];
  return own !== undefined && own.every((a) => slotArms.some((s) => typeEquals(s, a)));
}

/** Does this use of `node` read the value itself, so that its narrowing is
 * skipped? `declared` is the value's IR type: a union, or the class a
 * subclass narrowing starts from. */
export function readsWhole(L: Lowerer, node: ts.Node, declared: IrType): boolean {
  const o = outerOf(node);
  const p = o.parent;
  if (ts.isTypeOfExpression(p) || ts.isVoidExpression(p)) return true;
  if (truthinessOnly(o)) return true;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    if (WHOLE_OPERANDS.has(op)) return true;
    // `x instanceof C` walks the value's own prototype chain; the comma's
    // left operand is discarded (its right one is the expression's value).
    if ((op === ts.SyntaxKind.InstanceOfKeyword || op === ts.SyntaxKind.CommaToken) && p.left === o) return true;
  }
  if (ts.isExpressionStatement(p)) return true;
  // A switch compares its discriminant and each case with `===`.
  if (ts.isSwitchStatement(p) || ts.isCaseClause(p)) return true;
  // A template's substitution is converted whole (a tagged template hands
  // the value to its tag, whose parameter is the slot below).
  if (ts.isTemplateSpan(p) && !ts.isTaggedTemplateExpression(p.parent.parent)) return true;
  const ct = L.checker.getContextualType(o as ts.Expression);
  return ct !== undefined && slotTakes(L, ct, declared);
}
