/* The syntax around a read: the access chain it heads, and the assignment
 * patterns it can be a target of (rewrite.ts, place.ts). */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget } from "../narrowing/syntax.js";

/** `[x] = …`, `({ a: x } = …)`, `({ x } = …)`, `for (x of …)`: an
 * assignment pattern's target. (A shorthand's default, `({ v = x } = …)`,
 * is an ordinary read.) */
export function inAssignmentPattern(n: ts.Node): boolean {
  let child = n;
  for (let p = n.parent; p !== undefined; child = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) continue;
    if (ts.isPropertyAssignment(p)) {
      if (p.initializer !== child) return false;
      continue;
    }
    if (ts.isShorthandPropertyAssignment(p)) {
      if (p.name !== child) return false;
      continue;
    }
    if (ts.isBinaryExpression(p)) {
      // A pattern's default (`[x = d] = …`) is the left of an `=`, too.
      if (p.operatorToken.kind !== ts.SyntaxKind.EqualsToken || p.left !== child) return false;
      return child !== n || isPatternOperand(p);
    }
    if (ts.isForOfStatement(p) || ts.isForInStatement(p)) return p.initializer === child && child !== n;
    return false;
  }
  return false;
}

/** `[x = d] = …`: an `=` that is a pattern element's default. */
function isPatternOperand(b: ts.BinaryExpression): boolean {
  const p = b.parent;
  return p !== undefined && (ts.isArrayLiteralExpression(p) || ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p));
}

/** The outermost node of the optional chain `n` heads or is a link of, or
 * `n` when there is none. `a?.b!.c` is one chain: a `!` between links
 * belongs to it, one after the last does not. */
export function chainEnd(n: ts.Node): ts.Node {
  let end = n;
  for (let c = n, p = n.parent; p !== undefined && (p as { expression?: ts.Node }).expression === c; c = p, p = p.parent) {
    if ((p.flags & ts.NodeFlags.OptionalChain) !== 0) end = p;
    else if (!ts.isNonNullExpression(p)) break;
  }
  return end;
}

/** The node a widened read's rewrite replaces: the read, and the access
 * chain over it that TypeScript would still match as a reference outside
 * the rewrite — member and element accesses of it, `!`, parentheses, and
 * an optional chain whole, its calls included. The chain stops below a
 * write (`x.k = 1`, `delete x.k`, a destructuring target: none of them can
 * be a comma). */
export function copyTarget(read: ts.Node): ts.Node {
  let n = read;
  for (let up = linkOver(n); up !== null; up = linkOver(n)) n = up;
  return n;
}

/** The next node copyTarget takes over `n`, or null where it stops. */
function linkOver(n: ts.Node): ts.Node | null {
  const end = chainEnd(n);
  if (end !== n) return isWriteTarget(end) ? null : end;
  const p = n.parent;
  if (p === undefined) return null;
  const link =
    ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n) ||
    ts.isNonNullExpression(p) ||
    ts.isParenthesizedExpression(p);
  return link && !isWriteTarget(p) && !inAssignmentPattern(p) ? p : null;
}

/** The nodes over `read` whose own narrowing widening `read` forgets.
 * Assigning `x` forgets `x.s.t`'s, but not past a `!` or parentheses
 * between two accesses: TypeScript does not see `x` in `x.s!.t` (probed on
 * 7.0.2; `x!.s` it sees). And an element access whose index is rewritten
 * (`a[x]`) is no reference, nor is anything over it. */
export function readsOver(read: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  let reference = true;
  let accessed = false;
  let wrapped = false;
  let n = read;
  for (;;) {
    for (const top = copyTarget(n); n !== top; ) {
      n = n.parent;
      if (ts.isNonNullExpression(n) || ts.isParenthesizedExpression(n)) {
        wrapped = accessed;
        continue;
      }
      if (reference && wrapped) return out;
      accessed = true;
      out.push(n);
    }
    const p = n.parent;
    if (p === undefined || !ts.isElementAccessExpression(p) || p.argumentExpression !== n) return out;
    reference = false;
    out.push((n = p));
  }
}
