/* A `let` without a value in a loop body (`let s!: string;`) starts as
 * `undefined` on every turn in Node. Its wasm local keeps what the previous
 * turn stored, so the declaration has to write the slot's undefined.
 *
 * It does so only where every use of the variable is on the list below
 * (SEMANTICS.md S167): uses that answer as Node does for an empty slot of
 * every type in SLOTS, and that hand the value on to nothing else. The list
 * names what is safe. Any other use, one this file does not know included,
 * leaves the variable as it was: it keeps the previous turn's value.
 *
 * The declaration is only marked while the program lowers, so that every
 * analysis reads it as the declaration without a value it is;
 * writeEmptiedLets puts the write in once they are done. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrFunction, IrType } from "../../../ir/nodes.js";
import { isClassLike } from "../../narrowing/context.js";
import { consoleMaySwap } from "../console-swap.js";
import { consoleCallMember } from "../builtins/timers-console.js";
import { isGlobalUndefined } from "../exprs/undef-values.js";

/** The slot types the list is checked for. (Printing an empty symbol slot
 * traps, so a symbol is not among them.) */
const SLOTS: ReadonlySet<IrType["kind"]> = new Set([
  "string", "record", "object", "array", "map", "set", "func", "promise", "union", "bigint", "regex", "bytes",
]);

/** Does `decl`, a `let` without a value whose slot is a `type`, empty that
 * slot each time it runs? */
export function emptiesEachTurn(L: Lowerer, decl: ts.VariableDeclaration, type: IrType): boolean {
  if (!SLOTS.has(type.kind) || !ts.isIdentifier(decl.name) || !inLoopBody(decl)) return false;
  const name = decl.name;
  const symbol = L.checker.getSymbolAtLocation(name);
  if (symbol === undefined) return false;
  const declared = L.checker.getTypeAtLocation(name);
  const safe = (n: ts.Node, nested: boolean): boolean => {
    if (ts.isIdentifier(n) && n !== name && n.text === name.text) {
      // (`{ s }` names the property's symbol, not the variable's)
      const named = ts.isShorthandPropertyAssignment(n.parent) ? undefined : L.checker.getSymbolAtLocation(n);
      if (named === undefined || (named === symbol && (nested || !isSafeUse(L, n, declared, type)))) return false;
    }
    const inner = nested || ts.isFunctionLike(n) || isClassLike(n);
    return ts.forEachChild(n, (c) => (safe(c, inner) ? undefined : true)) !== true;
  };
  // the declaration's list, its statement, and the block that holds it
  const list = decl.parent;
  return safe(ts.isForStatement(list.parent) ? list.parent : list.parent.parent, false);
}

/** Is `decl` in the body of a loop of its own function? */
function inLoopBody(decl: ts.VariableDeclaration): boolean {
  for (let n: ts.Node = decl; n.parent !== undefined && !ts.isFunctionLike(n); n = n.parent) {
    if (isLoop(n.parent) && n.parent.statement === n) return true;
  }
  return false;
}

function isLoop(n: ts.Node): n is ts.IterationStatementBase {
  return ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n);
}

/** The list of safe uses. */
function isSafeUse(L: Lowerer, id: ts.Identifier, declared: ts.Type, type: IrType): boolean {
  let e: ts.Expression = id;
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  const p = e.parent;
  // `s = v`: writes, and answers v
  if (ts.isBinaryExpression(p) && p.left === e && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return true;
  // Where the checker has narrowed the variable, the code goes by a type an
  // empty slot is not of.
  if (L.checker.getTypeAtLocation(id) !== declared) return false;
  if (ts.isTypeOfExpression(p) || isCondition(e)) return true;
  if (ts.isTemplateSpan(p)) return !ts.isTaggedTemplateExpression(p.parent.parent);
  if (ts.isCallExpression(p)) {
    if (!p.arguments.some((a) => a === e)) return false;
    if (consoleCallMember(L, p) === "log") return !consoleMaySwap(L);
    return p.arguments.length === 1 && p.questionDotToken === undefined && L.isStdlibGlobal(p.expression, "String");
  }
  if (!ts.isBinaryExpression(p)) return false;
  const other = p.left === e ? p.right : p.left;
  switch (p.operatorToken.kind) {
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
    case ts.SyntaxKind.EqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsToken:
      return other.kind === ts.SyntaxKind.NullKeyword || isGlobalUndefined(L, other);
    case ts.SyntaxKind.PlusToken:
      // (an empty bigint slot traps in a concatenation)
      return type.kind !== "bigint" && (ts.isStringLiteralLike(other) || ts.isTemplateExpression(other));
    case ts.SyntaxKind.QuestionQuestionToken:
    case ts.SyntaxKind.QuestionQuestionEqualsToken:
      return p.left === e && type.kind === "string" && sameType(L, other, declared);
    default:
      return false;
  }
}

/** Is `e`'s truth all that is read of it? (An operand of `&&` or `||` is
 * not: the operator's value is of a type the two share, and wrapping an
 * empty union slot into that stops.) */
function isCondition(e: ts.Expression): boolean {
  const p = e.parent;
  if (ts.isParenthesizedExpression(p)) return isCondition(p);
  if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) return p.expression === e;
  return (ts.isConditionalExpression(p) || ts.isForStatement(p)) && p.condition === e;
}

function sameType(L: Lowerer, e: ts.Expression, declared: ts.Type): boolean {
  return L.checker.getBaseTypeOfLiteralType(L.checker.getTypeAtLocation(e)) === declared;
}

/** Turns every declaration marked `empties` into one that writes its
 * slot's undefined. */
export function writeEmptiedLets(functions: readonly IrFunction[]): void {
  for (const f of functions) {
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        n.forEach(visit);
        return;
      }
      const r = n as Record<string, unknown>;
      if (r["kind"] === "varDecl" && r["empties"] === true) {
        const local = f.locals.find((l) => l.id === r["localId"]);
        if (local === undefined) throw new Error(`lowering bug: "${String(r["localId"])}" is no local of ${f.name}`);
        delete r["empties"];
        r["init"] = { kind: "slotUndef", type: local.type, loc: r["loc"] };
        return;
      }
      for (const k of Object.keys(r)) if (k !== "loc" && k !== "type") visit(r[k]);
    };
    visit(f.body);
  }
}
