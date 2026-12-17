/* Where the overlay writes the assignment that widens a read
 * (docs/design/narrowing-after-calls.md §5.2, "Where the assignment goes").
 * TypeScript sees a reference only through parentheses, a comma and `!`, so
 * an assignment beside the read begins with a `(` where the original has the
 * read's first token, and a `(` can mean more there than that token did:
 *
 *   after a statement without its `;`    `put()⏎x?.m()`: `put()((…` is a call
 *   after `a < b, c >`                   `a<b, c>(…` is a generic call
 *   after a JSDoc comment, in JavaScript `/** @type {T} *\/ (…)` is a cast,
 *                                        and the comment is the `(`'s, not the
 *                                        statement's
 *
 * placeOf knows these and picks a place they cannot happen at: the previous
 * statement gets its `;` (unendedBefore); the copy takes the operation whose
 * operator the `(` would follow; the assignment becomes a statement before
 * the commented one. It need not know every such case. placing.ts compares
 * the trees, and moves a read whose text changes them to the next of
 * widerPlaces. */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget } from "../narrowing/syntax.js";
import { chainEnd, copyTarget, inAssignmentPattern } from "./chain.js";

/** Where a read's assignment is written. */
export type Place =
  /** `((x = x as any), node)`, for `node` the read's chain or an expression
   * around it. */
  | { readonly kind: "copy"; readonly node: ts.Node }
  /** `x = x as any;` at `at`, the end of the statement before the one the
   * read is in (which gets its `;` when `semicolon`), or the start of their
   * list. Between two `;` it can join neither neighbor. */
  | { readonly kind: "before"; readonly at: number; readonly semicolon: boolean };

/** The normal place of `read`. */
export function placeOf(read: ts.Node, file: ts.SourceFile): Place {
  if (isWidenedShorthand(read)) return { kind: "copy", node: read };
  const chain = copyTarget(read);
  if (!isJsFile(file)) return { kind: "copy", node: clearOfAngles(chain, file) };
  // A commented statement keeps its comment, and what it types.
  const start = chain.getStart(file);
  const s = outermostAt(chain, start, file);
  return (ts.isStatement(s) && castBefore(s, start, file) ? beforeStatement(s, file) : null) ?? { kind: "copy", node: chain };
}

/** The other places of `read`, nearest first: a copy of each expression
 * around it, up to its statement or function, then a statement before the
 * one it is in. Each widens `x` earlier than the read, so a read there has
 * to be asked whether something narrowed it again (placing.ts). After a `,`,
 * a `(`, a `=>`, an `&&` or a `?`, a `(` starts an expression and nothing
 * else, so an expression that begins behind one parses in a copy whatever
 * is inside it. */
export function widerPlaces(read: ts.Node, file: ts.SourceFile): Place[] {
  const out: Place[] = [];
  let a = isWidenedShorthand(read) ? read.parent : copyTarget(read);
  for (; a.parent !== undefined && !ts.isStatement(a) && !ts.isFunctionLike(a) && !isInitialized(a); a = a.parent) {
    if (a !== read && canBeCopied(a)) out.push({ kind: "copy", node: a });
  }
  // Out of statements that are the body of another one, to a list; never out
  // of a function, whose code runs later.
  while (ts.isStatement(a) && !ts.isFunctionLike(a) && listOf(a) === null && a.parent !== undefined) a = a.parent;
  const before = ts.isStatement(a) && !ts.isFunctionLike(a) ? beforeStatement(a, file) : null;
  if (before !== null) out.push(before);
  return out;
}

/** Where the region `place` widens begins, when that is before `read`'s own
 * chain: the reads from there on are widened with it. Null otherwise. */
export function widensFrom(place: Place, read: ts.Node, file: ts.SourceFile): number | null {
  if (place.kind === "before") return place.at;
  if (isWidenedShorthand(read)) return place.node === read ? null : place.node.getStart(file);
  return place.node === copyTarget(read) ? null : place.node.getStart(file);
}

/** A property's initializer runs apart from the code around its class. */
function isInitialized(n: ts.Node): boolean {
  return ts.isPropertyDeclaration(n);
}

/** Can `((x = x as any), n)` stand where `n` does? Not a guarantee: the
 * trees are compared after. */
function canBeCopied(n: ts.Node): boolean {
  if (!ts.isExpression(n) || ts.isSpreadElement(n) || ts.isOmittedExpression(n) || ts.isExpressionWithTypeArguments(n)) return false;
  if (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) return false;
  // Part of an optional chain: parentheses would end it.
  if (chainEnd(n) !== n) return false;
  return !isWriteTarget(n) && !inAssignmentPattern(n);
}

/** The place before `s`, or null when it is not in a list. */
function beforeStatement(s: ts.Statement, file: ts.SourceFile): Place | null {
  const list = listOf(s);
  if (list === null) return null;
  const before = statementBefore(s);
  if (before !== null) return { kind: "before", at: before.end, semicolon: lacksSemicolon(before, file) };
  // Not in front of a script's `#!` line.
  const at = s.pos === 0 && file.text.startsWith("#!") ? s.getStart(file) : s.pos;
  return { kind: "before", at, semicolon: false };
}

/** Is `read` the name of a shorthand property? */
export function isWidenedShorthand(read: ts.Node): boolean {
  return ts.isShorthandPropertyAssignment(read.parent) && read.parent.name === read;
}

export function isJsFile(file: ts.SourceFile): boolean {
  return /\.(c|m)?jsx?$/.test(file.fileName);
}

/** `n`, or the operation around it whose operator ends in a `>` right before
 * `n`, when a `<` in front of that could open type arguments the `>` closes:
 * TypeScript takes `f(a < b, c > (…))` and `f(a < b, a < b >> (…))` for
 * generic calls. (JavaScript has no type arguments.)
 *
 * Any `<` counts that precedes in an expression around it: the parser reads
 * on past what is no type before it gives up, brackets included
 * (`f(a < b, (c > (…)))`). One too many only copies more. */
function clearOfAngles(n: ts.Node, file: ts.SourceFile): ts.Node {
  let node = n;
  for (;;) {
    const right = outermostAt(node, node.getStart(file), file);
    const b = right.parent;
    if (b === undefined || !ts.isBinaryExpression(b) || b.right !== right || file.text[b.operatorToken.end - 1] !== ">") break;
    node = b;
  }
  return node !== n && followsAngle(node, n, file) ? node : n;
}

/** Is there a `<` before `n`, in `node` or in an expression around it? */
function followsAngle(node: ts.Node, n: ts.Node, file: ts.SourceFile): boolean {
  const angle = (from: ts.Node, to: number): boolean => file.text.slice(from.getStart(file), to).includes("<");
  if (angle(node, n.getStart(file))) return true;
  for (let a = node; a.parent !== undefined; a = a.parent) {
    // (Not the statements before the one it is in.)
    if (listOf(a) === null && angle(a.parent, a.getStart(file))) return true;
  }
  return false;
}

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
  const before = ts.isStatement(s) ? statementBefore(s) : null;
  return before !== null && lacksSemicolon(before, file) ? before.end : null;
}

/** The statements of the list `s` is in, or null when it is a body of one
 * statement. */
function listOf(s: ts.Node): readonly ts.Statement[] | null {
  return (s.parent as { statements?: readonly ts.Statement[] } | undefined)?.statements ?? null;
}

/** The statement before `s` in its list, or null. A JavaScript file's list
 * holds the declarations its JSDoc comments make (`@typedef`), which are not
 * in the text. */
function statementBefore(s: ts.Node): ts.Statement | null {
  let before: ts.Statement | null = null;
  for (const t of listOf(s) ?? []) {
    if (t === s) break;
    if ((t.flags & ts.NodeFlags.Reparsed) === 0) before = t;
  }
  return before;
}

function lacksSemicolon(s: ts.Statement, file: ts.SourceFile): boolean {
  return file.text[s.end - 1] !== ";" && takesSemicolon(s);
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

/** Is there a JSDoc comment right before `n`, which starts at `start`? In a
 * JavaScript file its `@type` casts a parenthesis after it. (The last
 * comment is the one that counts, so an empty one undoes it.) */
export function castBefore(n: ts.Node, start: number, file: ts.SourceFile): boolean {
  return file.text.slice(n.pos, start).includes("/**");
}
