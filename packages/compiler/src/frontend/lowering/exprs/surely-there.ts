/* Which variables surely hold a value where the program reads them, as only
 * its source tells (GH #1199, SEMANTICS.md S119). Such a read is marked
 * `known`, once, where it is lowered. All that asks whether a value may be
 * missing follows the mark: the lowering (present.ts mayBeMissing) and the
 * pass that puts the other tests in (backend/shared/missing/proof.ts).
 *
 * A read wrongly marked traps where Node throws, so a mark rests only on what
 * is certain at the read itself, never on when a function runs: to know that
 * is to have found every way to it. The variable never changes, and
 *   - its initializer made a value, and the read stands behind it in the same
 *     body; or
 *   - its initializer made a value, and the dead zone is tested at this very
 *     read, which throws the ReferenceError; or
 *   - the program itself found it to hold a value: the read stands in the
 *     branch, or behind the `&&`, of that check.
 * Every other read keeps its test. */
import * as ts from "../../ts7/adapter.js";
import { DYN } from "../../../ir/nodes.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { keepsValue } from "./operand-hold.js";
import { isGlobalUndefined } from "./undef-values.js";

type Read = IrExpr & { kind: "varRef" };

/** The union arms that are no object, by what a check calls them. */
const PRIMITIVES: ReadonlyMap<IrType["kind"], string> = new Map<IrType["kind"], string>([
  ["undefinedT", "undefined"], ["nullT", "null"], ["string", "string"], ["f64", "number"], ["bool", "boolean"], ["bigint", "bigint"], ["symbol", "symbol"],
]);

/** The read `e` of the variable `node`, marked where it surely holds a value. */
export function markThere(L: Lowerer, node: ts.Identifier, e: IrExpr): IrExpr {
  if (e.kind !== "varRef" && !(e.kind === "unionNarrow" && e.value.kind === "varRef")) return e;
  if (e.known === true || (e.type.kind !== "record" && e.type.kind !== "array" && e.type.kind !== "generator")) return e;
  // What a check on the way must have shut out: that the variable is missing
  // and, of a union, every other arm. (The checker may be told a wrong one.)
  const others = new Set(["undefined"]);
  if (e.kind === "unionNarrow") {
    for (const [i, arm] of (L.unions.get(e.unionId)?.arms ?? [DYN]).entries()) {
      if (i === e.tag) continue;
      const name = PRIMITIVES.get(arm.kind);
      // (Nor can an initializer's array or record be any of these.)
      if (name === undefined) return e;
      others.add(name);
    }
  }
  const read = (e.kind === "varRef" ? e : e.value) as Read;
  const symbol = L.peekValueSymbol(node);
  const decl = symbol === null ? null : lexicalDeclaration(L, symbol);
  if (decl === null || !(isInitialized(L, node, symbol!, decl, read) || isChecked(L, node, symbol!, decl, others))) return e;
  return { ...e, known: true };
}

/** Is `e` a value known to be there: a marked read, or a generator just made
 * (startsGenerator)? */
export const isThere = (e: IrExpr): boolean => (e.kind === "varRef" || e.kind === "unionNarrow" || e.kind === "call") && e.known === true;

/** Does a call that runs `decl` answer a generator, whatever its body does?
 * (An async one is refused.) */
export const startsGenerator = (decl: ts.Node): boolean =>
  (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl) || ts.isMethodDeclaration(decl)) &&
  decl.asteriskToken !== undefined &&
  (ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Async) === 0;

/** The one declaration of a `const` or `let`. */
function lexicalDeclaration(L: Lowerer, symbol: ts.Symbol): ts.VariableDeclaration | ts.BindingElement | null {
  const [decl, ...others] = L.checker.declarationsOf(symbol);
  if (decl === undefined || others.length > 0 || !(ts.isVariableDeclaration(decl) || ts.isBindingElement(decl))) return null;
  const kind = ts.getCombinedNodeFlags(decl) & ts.NodeFlags.BlockScoped;
  return (kind === ts.NodeFlags.Const || kind === ts.NodeFlags.Let) && !decl.getSourceFile().isDeclarationFile ? decl : null;
}

/** Does the read `e` of `node` find what the initializer made? */
function isInitialized(L: Lowerer, node: ts.Identifier, symbol: ts.Symbol, decl: ts.VariableDeclaration | ts.BindingElement, e: Read): boolean {
  if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return false;
  if (!makesValue(L, decl.initializer) || !keepsValue(L, symbol)) return false;
  // A `case` jumps past a declaration in the one before it.
  const at = decl.parent.parent;
  if (!ts.isVariableStatement(at) || ts.isCaseClause(at.parent) || ts.isDefaultClause(at.parent)) return false;
  const local = L.ctx.locals.find((l) => l.id === e.localId);
  // Every read of a local with a dead zone of its own tests it (stmts/hoisting.ts),
  // and the pass that guards a module's variables asks the same as here.
  if (local !== undefined ? local.tdz === true : L.moduleTdz !== null && L.moduleTdz.guardedAccess(e.localId, e.loc) !== null) return true;
  // (A namespace's member is no local, and is written through the namespace.)
  if (local === undefined && (!ts.isSourceFile(at.parent) || isJsSourceFile(at.parent))) return false;
  return node.getSourceFile() === decl.getSourceFile() && node.getStart() >= decl.end && bodyAround(node) === bodyAround(decl);
}

/** The body whose run evaluates `node`: the function's around it, or else the
 * module's or namespace's. Each part of a class (its heritage, a member's
 * computed name) counts as a body of its own. */
function bodyAround(node: ts.Node): ts.Node {
  let at = node.parent;
  while (!(ts.isFunctionLike(at) || ts.isModuleBlock(at) || ts.isSourceFile(at) || ts.isClassDeclaration(at.parent) || ts.isClassExpression(at.parent))) at = at.parent;
  return at;
}

/** Is the initializer `e` an array or object literal, or the call of a
 * generator function that nothing assigns over? (A cast through `any` or
 * `unknown` converts the value: it says nothing.) */
function makesValue(L: Lowerer, e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) return makesValue(L, e.expression);
  if (ts.isAsExpression(e)) {
    return (L.checker.getTypeAtLocation(e).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0 && makesValue(L, e.expression);
  }
  if (ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e)) return true;
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined || !ts.isIdentifier(e.expression)) return false;
  const callee = L.peekValueSymbol(e.expression);
  const decls = callee === null ? [] : L.checker.declarationsOf(callee);
  return decls.length === 1 && ts.isFunctionDeclaration(decls[0]!) && decls[0].body !== undefined && startsGenerator(decls[0]) && keepsValue(L, callee!);
}

/** Is `node` read only after the program itself found the `const` to be none
 * of `others`: in the branch, or behind the `&&`, of conditions that test it
 * when they run? A cast and a `!` say nothing, a `typeof q !== "string"` only
 * that. (Read before its declaration ran, it is missing, and the branch is not
 * entered.) */
function isChecked(L: Lowerer, node: ts.Identifier, symbol: ts.Symbol, decl: ts.Node, others: ReadonlySet<string>): boolean {
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return false;
  const left = new Set(others);
  const same = (e: ts.Expression): boolean => ts.isIdentifier(e) && e.text === node.text && L.peekValueSymbol(e) === symbol;
  const drop = (...names: string[]): void => names.forEach((n) => left.delete(n));
  /** Takes from `left` what is shut out where `cond` holds. */
  const holds = (cond: ts.Expression): void => {
    if (ts.isParenthesizedExpression(cond)) return holds(cond.expression);
    if (!ts.isBinaryExpression(cond)) return same(cond) ? drop("undefined", "null") : undefined;
    const op = cond.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      holds(cond.left);
      holds(cond.right);
    } else if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken && ts.isTypeOfExpression(cond.left)) {
      if (same(cond.left.expression) && ts.isStringLiteral(cond.right) && cond.right.text !== "undefined") drop(cond.right.text);
    } else if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken && same(cond.left)) {
      if (isGlobalUndefined(L, cond.right)) drop("undefined");
      else if (cond.right.kind === ts.SyntaxKind.NullKeyword) drop("null");
    } else if (op === ts.SyntaxKind.ExclamationEqualsToken && same(cond.left)) {
      if (isGlobalUndefined(L, cond.right) || cond.right.kind === ts.SyntaxKind.NullKeyword) drop("undefined", "null");
    }
  };
  for (let at: ts.Node = node; at.parent !== undefined && left.size > 0; at = at.parent) {
    const p = at.parent;
    if (ts.isIfStatement(p) && p.thenStatement === at) holds(p.expression);
    else if (ts.isConditionalExpression(p) && p.whenTrue === at) holds(p.condition);
    else if (ts.isBinaryExpression(p) && p.right === at && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) holds(p.left);
  }
  return left.size === 0;
}
