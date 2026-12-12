/* Which narrowings of a dynamic value to a program class a run-time test
 * proved. tsc narrows `v` to a class `G` after `v instanceof G` or `#x in v`
 * (G declaring `#x`), but also after a user type predicate (`isG(v)`), an
 * assertion function (`assertG(v)`) or an equality with a typed value, and
 * none of those test what the value IS. Only a read under the first two is
 * unwrapped into a G (maybeNarrow's dynClassNarrow, the island test's
 * exception): its exit cannot stop, the guard having answered the brand.
 * Every other narrowing keeps the read dynamic, as it was, so a predicate
 * that vouches for a plain object still reads that object's fields as
 * Node does (SEMANTICS.md S115's class amendment, Playweft boundSet PR 1).
 *
 * The proof is syntactic: the read sits where an enclosing condition, read
 * as true or false, contains the test of the same reference against the
 * same class — an `if`/`?:` branch, the right of `&&`/`||`, or a statement
 * after `if (!test) <exit>`. An assignment between the test and the read is
 * tsc's concern (it drops the narrowing); a call that replaces the value
 * reaches the exit, which stops by name. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";

/** Did an `instanceof` or `#x in` test of `ref` against the class tsc
 * narrowed it to prove the narrowing at this read? */
export function classGuardProven(L: Lowerer, ref: ts.Node): boolean {
  const target = classSymbolOf(L, L.typeOf(ref).getSymbol());
  if (target === undefined) return false;
  const tests = (cond: ts.Expression, truth: boolean): boolean => proves(L, cond, truth, ref, target);
  let child: ts.Node = ref;
  for (let at = ref.parent; at !== undefined; child = at, at = at.parent) {
    if (ts.isIfStatement(at)) {
      if (child === at.thenStatement && tests(at.expression, true)) return true;
      if (child === at.elseStatement && tests(at.expression, false)) return true;
    } else if (ts.isConditionalExpression(at)) {
      if (child === at.whenTrue && tests(at.condition, true)) return true;
      if (child === at.whenFalse && tests(at.condition, false)) return true;
    } else if (ts.isBinaryExpression(at) && child === at.right) {
      const op = at.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken && tests(at.left, true)) return true;
      if (op === ts.SyntaxKind.BarBarToken && tests(at.left, false)) return true;
    } else if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isCaseClause(at) || ts.isDefaultClause(at)) {
      for (const s of at.statements) {
        if (s === child) break;
        if (ts.isIfStatement(s) && s.elseStatement === undefined && alwaysExits(s.thenStatement) && tests(s.expression, false)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Does `cond` evaluating to `truth` prove the test of `ref` against
 * `target`? Through parentheses, `!`, the arms of `&&` read true and the
 * arms of `||` read false. */
function proves(L: Lowerer, cond: ts.Expression, truth: boolean, ref: ts.Node, target: ts.Symbol): boolean {
  const e = skipParens(cond);
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
    return proves(L, e.operand, !truth, ref, target);
  }
  if (!ts.isBinaryExpression(e)) return false;
  const op = e.operatorToken.kind;
  if ((op === ts.SyntaxKind.AmpersandAmpersandToken && truth) || (op === ts.SyntaxKind.BarBarToken && !truth)) {
    return proves(L, e.left, truth, ref, target) || proves(L, e.right, truth, ref, target);
  }
  // A test proves its class only when it read true.
  if (!truth) return false;
  if (op === ts.SyntaxKind.InstanceOfKeyword && sameReference(L, e.left, ref)) {
    return classSymbolOf(L, L.checker.getSymbolAtLocation(skipParens(e.right))) === target;
  }
  if (op === ts.SyntaxKind.InKeyword && ts.isPrivateIdentifier(e.left) && sameReference(L, e.right, ref)) {
    const owner = privateNameOwner(e.left);
    return owner !== null && !owner.isStatic && owner.decl.name !== undefined &&
      classSymbolOf(L, L.checker.getSymbolAtLocation(owner.decl.name)) === target;
  }
  return false;
}

/** The two expressions name the same storage: the same binding for an
 * identifier, the same text for a property path (`this.x`, `o.a.b`). */
function sameReference(L: Lowerer, a: ts.Node, b: ts.Node): boolean {
  const x = skipParens(a);
  const y = skipParens(b);
  if (ts.isIdentifier(x) && ts.isIdentifier(y)) {
    const sx = L.checker.getSymbolAtLocation(x);
    return sx !== undefined && sx === L.checker.getSymbolAtLocation(y);
  }
  const isPath = (n: ts.Node): boolean =>
    ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || n.kind === ts.SyntaxKind.ThisKeyword;
  return isPath(x) && isPath(y) && x.getText() === y.getText();
}

/** The class declaring the private name `priv` spells: the nearest
 * enclosing class declaring it (JS scoping — an inner class's spelling
 * shadows an outer one's), and whether that member is static. */
export function privateNameOwner(priv: ts.PrivateIdentifier): { decl: ts.ClassLikeDeclaration; isStatic: boolean } | null {
  for (let n: ts.Node | undefined = priv.parent; n; n = n.parent) {
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      const member = n.members.find((m) => {
        const name = (m as { name?: ts.PropertyName }).name;
        return name !== undefined && ts.isPrivateIdentifier(name) && name.text === priv.text;
      });
      if (member) {
        const isStatic =
          ts.canHaveModifiers(member) &&
          ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) === true;
        return { decl: n, isStatic };
      }
    }
  }
  return null;
}

function classSymbolOf(L: Lowerer, s: ts.Symbol | undefined): ts.Symbol | undefined {
  if (s === undefined) return undefined;
  const sym = (s.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(s) : s;
  return (sym.flags & ts.SymbolFlags.Class) !== 0 ? sym : undefined;
}

function skipParens(e: ts.Node): ts.Node {
  let n = e;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

/** A statement that never falls through: return, throw, continue, break,
 * or a block ending in one. */
function alwaysExits(s: ts.Statement): boolean {
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isContinueStatement(s) || ts.isBreakStatement(s)) {
    return true;
  }
  if (ts.isBlock(s)) {
    const last = s.statements[s.statements.length - 1];
    return last !== undefined && alwaysExits(last);
  }
  return false;
}
