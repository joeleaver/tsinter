/* Which uses of a value may see it typed instead of dynamic?
 *
 * A dynamic value takes every use and answers as Node does. A typed one takes
 * the uses that have a lowering for its type, and is refused at the others
 * (`e.length` on a list or a string, `Object.keys(e)`, `e || 3`). And where the
 * checker narrowed it to something it is not (a cast let it in), a typed value
 * is a stop. So what isarray-static-read.ts reads typed is only what goes into
 * uses listed here. The list says what is known to work; whatever is not on it,
 * a use nobody thought of too, keeps the dynamic read.
 *
 * Of the uses here only these narrow the name: `typeof e` against a word,
 * `e === null`, `e === undefined`. They ask the value itself, so where one of
 * them says "string" or "neither null nor undefined" that is so. Comparing with
 * a word is a use of a string alone: in `Crop | "weeds"`, `e !== "weeds"` says
 * "a crop" of every other word a cast let in. */
import * as ts from "../ts7/adapter.js";
import { typeEquals } from "../../ir/nodes.js";
import { stdlibTypeName } from "../types/iterator-slot.js";
import type { Lowerer } from "./lowerer.js";

type Kind = "string" | "number" | "bigint" | "boolean" | "unit" | "never" | "other";

const KINDS: readonly (readonly [number, Kind])[] = [
  [ts.TypeFlags.StringLike, "string"],
  [ts.TypeFlags.NumberLike, "number"],
  [ts.TypeFlags.BigIntLike, "bigint"],
  [ts.TypeFlags.BooleanLike, "boolean"],
  [ts.TypeFlags.Undefined | ts.TypeFlags.Null, "unit"],
  [ts.TypeFlags.Never, "never"],
];
const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
const kindOf = (t: ts.Type): Kind => KINDS.find(([flags]) => (t.flags & flags) !== 0)?.[1] ?? "other";

/** The one kind the checker says `t` has, or null where it has several. */
function oneKind(t: ts.Type): Kind | null {
  const kinds = new Set(partsOf(t).map(kindOf));
  return kinds.size === 1 ? [...kinds][0]! : null;
}

/** `n` with the parentheses around it. */
function outer(n: ts.Node): ts.Node {
  return ts.isParenthesizedExpression(n.parent) ? outer(n.parent) : n;
}

const isStrictEquality = (op: ts.SyntaxKind): boolean =>
  op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken;

/** `n`, an operand of a binary operator: the operator and the other operand. */
function besideOperator(n: ts.Node): { op: ts.SyntaxKind; other: ts.Expression; isLeft: boolean } | null {
  const p = n.parent;
  if (!ts.isBinaryExpression(p)) return null;
  const isLeft = p.left === n;
  return { op: p.operatorToken.kind, other: isLeft ? p.right : p.left, isLeft };
}

const isPrinted = (L: Lowerer, n: ts.Node): boolean => {
  const call = n.parent;
  return ts.isCallExpression(call) && call.questionDotToken === undefined && call.expression !== n &&
    ts.isPropertyAccessExpression(call.expression) && L.stdlibGlobalMember(call.expression, "console") === "log";
};

/** Is `n`, a primitive by its type, printed, joined to a string, compared with
 * a word, or assigned to a variable of its kind? */
function usedAsPrimitive(L: Lowerer, n: ts.Node): boolean {
  const type = L.typeOf(n);
  const at = outer(n);
  if (isPrinted(L, at)) return partsOf(type).every((t) => kindOf(t) !== "other");
  const kind = oneKind(type);
  const beside = besideOperator(at);
  if (kind === null || beside === null) return false;
  if (beside.op === ts.SyntaxKind.PlusToken) return (kind === "string" || kind === "never") && oneKind(L.typeOf(beside.other)) === "string";
  if (isStrictEquality(beside.op)) return kind === "string" && (L.typeOf(beside.other).flags & ts.TypeFlags.StringLiteral) !== 0;
  if (beside.op !== ts.SyntaxKind.EqualsToken || beside.isLeft || !ts.isExpressionStatement(at.parent.parent) || !ts.isIdentifier(beside.other)) return false;
  const target = L.peekValueSymbol(beside.other);
  return kind !== "unit" && kind !== "never" && kind !== "other" && target !== null && oneKind(L.checker.getTypeOfSymbol(target)) === kind;
}

/** Is `n` compared with `null` or `undefined`? */
function comparedWithUnit(L: Lowerer, n: ts.Node): boolean {
  const beside = besideOperator(n);
  if (beside === null || !isStrictEquality(beside.op)) return false;
  return beside.other.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(beside.other) && beside.other.text === "undefined" && (L.typeOf(beside.other).flags & ts.TypeFlags.Undefined) !== 0);
}

/** Is `n`, narrowed to one type `type`, looked for in a `Set` of anything, or
 * of that very type? */
function lookedFor(L: Lowerer, n: ts.Node, type: ts.Type): boolean {
  const call = n.parent;
  if (!ts.isCallExpression(call) || call.questionDotToken !== undefined || call.arguments.length !== 1 || call.arguments[0] !== n) return false;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined || callee.name.text !== "has" || type.isUnionType()) return false;
  const set = L.typeOf(callee.expression);
  if (stdlibTypeName(set, L.checker, (sf) => L.isStdlibFile(sf)) !== "Set") return false;
  const elem = L.checker.getTypeArguments(set as ts.TypeReference)[0];
  if (elem === undefined) return false;
  if ((elem.flags & ts.TypeFlags.Unknown) !== 0) return true;
  const [held, given] = [L.mapTypeOf(elem), L.mapTypeOf(type)];
  return held !== null && given !== null && typeEquals(held, given);
}

/** Is `ref`, a read of the name, one of the uses that take it typed? */
function isKnownUse(L: Lowerer, ref: ts.Identifier): boolean {
  const at = outer(ref);
  const p = at.parent;
  if (ts.isTypeOfExpression(p)) return usedAsPrimitive(L, p);
  if (ts.isPropertyAccessExpression(p) && p.expression === at) return p.questionDotToken === undefined && usedAsPrimitive(L, p);
  return comparedWithUnit(L, at) || lookedFor(L, at, L.typeOf(ref)) || usedAsPrimitive(L, ref);
}

const functionAround = (n: ts.Node): ts.Node | undefined => {
  let at: ts.Node | undefined = n.parent;
  while (at !== undefined && !ts.isFunctionLike(at)) at = at.parent;
  return at;
};

/** Is every use of the constant that `decl` declares a known one, in its own
 * function, and nowhere in a closure? False for any other declaration. A
 * constant declared in a block is named nowhere outside it, so all uses are
 * seen before the first is lowered, those in code that never runs too. */
export function onlyKnownUses(L: Lowerer, decl: ts.VariableDeclaration): boolean {
  const name = decl.name;
  const list = decl.parent;
  if (!ts.isIdentifier(name) || !ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const block = list.parent.parent;
  if (!ts.isVariableStatement(list.parent) || !ts.isBlock(block)) return false;
  const sym = L.checker.getSymbolAtLocation(name);
  const home = functionAround(decl);
  if (sym === undefined) return false;
  const known = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n) && n !== name && n.text === name.text && L.peekValueSymbol(n) === sym) {
      return functionAround(n) === home && isKnownUse(L, n);
    }
    let all = true;
    n.forEachChild((c) => { all &&= known(c); });
    return all;
  };
  return known(block);
}

const COUNTS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken,
]);

/** Is `length`, a number by its type, printed, joined to a string, or compared
 * or added up with a number? */
export function countedWith(L: Lowerer, length: ts.Expression): boolean {
  const at = outer(length);
  if (isPrinted(L, at)) return true;
  const beside = besideOperator(at);
  if (beside === null || !COUNTS.has(beside.op)) return false;
  const kind = oneKind(L.typeOf(beside.other));
  return kind === "number" || (kind === "string" && beside.op === ts.SyntaxKind.PlusToken);
}
