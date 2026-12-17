/* Where the overlay's text may stand (docs/design/narrowing-after-calls.md
 * §5.2, "What the inserted text may not do"). Every rewrite of rewrite.ts
 * begins with a `(` where the original has the read's first token, and a
 * `(` can mean more there than that token did. Three places, each with the
 * one change that keeps the original's tree:
 *
 *   a statement whose predecessor has no `;`    the predecessor gets one
 *   (`put()⏎x?.m()`: `put()((…` is a call)      (unendedBefore)
 *   after `a < b, c >`                          the comparison goes into the
 *   (`c > x`: `a<b, c>(…` is a generic call)    copy (comparisonOver)
 *   after a JSDoc comment, in JavaScript        an empty one in between
 *   (`/** @type {T} *\/ (…)` is a cast)          (castBefore)
 *
 * They are asked of the original's tree, for every edit alike, so a new
 * kind of rewrite needs nothing of its own. */
import * as ts from "../ts7/adapter.js";

/** The outermost node starting at `start` from `n` up, below (or, when it
 * starts there, at) the statement `n` is in. */
function outermostAt(n: ts.Node, start: number, file: ts.SourceFile): ts.Node {
  let a = n;
  while (!ts.isStatement(a) && a.parent !== undefined && a.parent.getStart(file) === start) a = a.parent;
  return a;
}

/** Where the statement before the one `n` starts needs its `;` written: its
 * end, or null when nothing can join it (`n` does not start a statement, or
 * starts its list's first; the one before has its `;`, or takes none).
 *
 * Only a statement list has a statement before it. The single statement of
 * an `if`, a loop or a label follows a `)`, a keyword or a `:`, and a `;`
 * there would be its body. Where a `;` goes is where the parser inserted
 * one, so writing it changes nothing: not after a `}` that ends a block or
 * a declaration, where it would be a statement of its own. It is written at
 * the end of the statement before, not in front of `n`: the comments between
 * the two belong to `n`'s statement. */
export function unendedBefore(n: ts.Node, start: number, file: ts.SourceFile): number | null {
  const s = outermostAt(n, start, file);
  const list = ts.isStatement(s) ? (s.parent as { statements?: readonly ts.Statement[] } | undefined)?.statements : undefined;
  if (list === undefined) return null;
  // A JavaScript file's list holds the declarations its JSDoc comments make
  // (`@typedef`), which are not in the text.
  let before: ts.Node | undefined;
  for (const t of list) {
    if (t === s) break;
    if ((t.flags & ts.NodeFlags.Reparsed) === 0) before = t;
  }
  return before !== undefined && file.text[before.end - 1] !== ";" && takesSemicolon(before) ? before.end : null;
}

/** Does the text of `s`, which does not end in a `;`, end where the parser
 * took a missing one? */
function takesSemicolon(s: ts.Node): boolean {
  if (ts.isIfStatement(s)) return takesSemicolon(s.elseStatement ?? s.thenStatement);
  if (ts.isForStatement(s) || ts.isForInStatement(s) || ts.isForOfStatement(s) || ts.isWhileStatement(s) || ts.isLabeledStatement(s) || ts.isWithStatement(s)) {
    return takesSemicolon(s.statement);
  }
  // An overload, or an ambient declaration.
  if (ts.isFunctionDeclaration(s) || ts.isModuleDeclaration(s)) return s.body === undefined;
  return (
    ts.isExpressionStatement(s) ||
    ts.isVariableStatement(s) ||
    ts.isReturnStatement(s) ||
    ts.isThrowStatement(s) ||
    ts.isBreakOrContinueStatement(s) ||
    ts.isDebuggerStatement(s) ||
    ts.isDoStatement(s) ||
    ts.isImportDeclaration(s) ||
    ts.isImportEqualsDeclaration(s) ||
    ts.isExportDeclaration(s) ||
    ts.isExportAssignment(s) ||
    ts.isTypeAliasDeclaration(s)
  );
}

/** The comparison `c > n…` whose right side `n` starts, when a `<` before it
 * could open type arguments that its `>` closes: TypeScript takes
 * `f(a < b, c > (…))` and `a < b > (…)` for generic calls. Null otherwise.
 *
 * Any `<` counts that precedes the comparison in an expression around it:
 * the parser reads on past what is no type before it gives up, brackets
 * included (`f(a < b, (c > (…)))`). One too many only copies more. */
export function comparisonOver(n: ts.Node, file: ts.SourceFile): ts.BinaryExpression | null {
  const right = outermostAt(n, n.getStart(file), file);
  const b = right.parent;
  if (b === undefined || !ts.isBinaryExpression(b) || b.operatorToken.kind !== ts.SyntaxKind.GreaterThanToken || b.right !== right) return null;
  const angle = (from: ts.Node, to: number): boolean => file.text.slice(from.getStart(file), to).includes("<");
  if (angle(b.left, b.left.end)) return b;
  for (let a: ts.Node = b; a.parent !== undefined; a = a.parent) {
    if ((a.parent as { statements?: unknown }).statements === undefined && angle(a.parent, a.getStart(file))) return b;
  }
  return null;
}

/** Does `n` start a JavaScript assignment statement whose JSDoc types what
 * it assigns (`/** @type {T} *\/⏎x.k = v`)? The comment is the
 * statement's only while no parenthesis starts it. */
export function startsTypedAssignment(n: ts.Node, file: ts.SourceFile): boolean {
  const start = n.getStart(file);
  const s = outermostAt(n, start, file);
  return ts.isExpressionStatement(s) && s.getStart(file) === start && ts.isBinaryExpression(s.expression) && (s.expression as { type?: ts.Node }).type !== undefined;
}

/** Is there a JSDoc comment right before `n`, which starts at `start`? In a
 * JavaScript file its `@type` casts a parenthesis after it. (The last
 * comment is the one that counts, so an empty one undoes it.) */
export function castBefore(n: ts.Node, start: number, file: ts.SourceFile): boolean {
  return file.text.slice(n.pos, start).includes("/**");
}
