/* The overlay's text (docs/design/narrowing-after-calls.md §5.2): each
 * widened read `x` of a file is written
 *
 *     ((x = x as any), x)                       (TypeScript)
 *     ((x = /** @type {any} *\/ (x)), x)         (JavaScript)
 *
 * and a read under an access chain (`x.k`, `x["k"]`, `x.s.t`, `x!.k`, a
 * callee `x.m`) takes the chain into the trailing copy:
 * `((x = x as any), x.k)`. TypeScript matches a reference through
 * parentheses and a comma's right operand, so `((x = x as any), x).k` is
 * still the reference `x.k`, and keeps a narrowing a condition gave it
 * (`if (x.k === "a")`) past the assignment; inside the copy, `x.k` is read
 * after it, and is its declared type (probed on 7.0.2).
 *
 * Assigning `any` is how TypeScript itself forgets a narrowing: the copy
 * after the comma has the reference's declared type, and whatever the
 * checker derived from the read (a copy, a comparison, an inferred
 * declaration, a generic instantiation) is derived again from that. The
 * text is type-checked only, never compiled. The trailing copy is the
 * read's counterpart in the overlay (translate.ts); everything before it
 * is inserted text, and the checker's errors there are ignored (put-back.ts):
 * a `const`, an import or a `readonly` member is not assignable, and is
 * widened all the same (probed: 2588, 2632, 2540).
 *
 * A read is widened only where the rewrite keeps the tree's shape and the
 * assignment is one TypeScript reads as forgetting (rewritableWhy); every
 * other stale read keeps its narrowing and is checked at run time (the
 * checked residual, §5.3). */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget } from "../narrowing/syntax.js";

/** One widened read in a file. */
export interface Edit {
  /** The read, in the original tree. */
  readonly read: ts.Node;
  /** The node the rewrite replaces: the read with its access chain
   * (copyTarget). */
  readonly node: ts.Node;
  /** The node's text span in the original (from the first token, no
   * trivia). */
  readonly start: number;
  readonly end: number;
  /** Where the inserted prefix starts in the overlay text. */
  readonly overlayStart: number;
  /** Where the trailing copy (the node's counterpart) starts there. */
  readonly copyStart: number;
}

/** A file's overlay text and the edits that made it, in text order. */
export interface FileOverlay {
  readonly file: ts.SourceFile;
  readonly text: string;
  readonly edits: readonly Edit[];
}

/** Why `read` cannot be widened in place, or null when it can. */
export function rewritableWhy(read: ts.Node, checker: ts.TypeChecker): string | null {
  const p = read.parent;
  if (p === undefined) return "no parent";
  if ((read.flags & ts.NodeFlags.OptionalChain) !== 0) return "an optional chain";
  // `a?.b.c`: parentheses around the chain's head would end the chain.
  if ((p.flags & ts.NodeFlags.OptionalChain) !== 0 && (p as { expression?: ts.Node }).expression === read) return "inside an optional chain";
  if (isWriteTarget(read)) return "a write target";
  if (inAssignmentPattern(read)) return "a destructuring target";
  if (ts.isShorthandPropertyAssignment(p)) return "a shorthand property";
  if (ts.isExpressionWithTypeArguments(p) || ts.isHeritageClause(p)) return "a heritage clause";
  if (ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p)) return "a JSX tag name";
  for (let a: ts.Node | undefined = p; a !== undefined; a = a.parent) {
    if (ts.isDecorator(a)) return "a decorator";
    if (ts.isStatement(a) || ts.isFunctionLike(a)) break;
  }
  if (ts.isIdentifier(read)) {
    if (read.text === "arguments") return "arguments";
    if (evolvingVariable(read, checker)) return "a variable typed by its assignments";
  }
  return null;
}

/** `[x] = …`, `({ a: x } = …)`, `for (x of …)`: an assignment pattern's
 * target. */
function inAssignmentPattern(n: ts.Node): boolean {
  let child = n;
  for (let p = n.parent; p !== undefined; child = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) continue;
    if (ts.isPropertyAssignment(p)) {
      if (p.initializer !== child) return false;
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

/** `let e; e = 1` (no annotation, no initializer or `null`/`undefined`):
 * TypeScript types such a variable by its assignments, and an assignment
 * of `any` would make it `any` from there on, not its declared type. */
function evolvingVariable(id: ts.Identifier, checker: ts.TypeChecker): boolean {
  const s = checker.getSymbolAtLocation(id);
  if (s === undefined) return false;
  for (const d of checker.declarationsOf(s)) {
    if (!ts.isVariableDeclaration(d) || d.type !== undefined) continue;
    const init = d.initializer;
    if (init === undefined) return true;
    if (init.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(init) && init.text === "undefined")) return true;
  }
  return false;
}

/** The node a widened read's rewrite replaces: the read, and the access
 * chain over it that TypeScript would still match as a reference outside
 * the rewrite — member and element accesses of it, `!`, parentheses. The
 * chain stops below a write (`x.k = 1`,
 * `delete x.k`, a destructuring target: none of them can be a comma),
 * below an optional chain's link (parentheses would end the chain), and
 * below a node holding another widened read, which is rewritten itself. */
export function copyTarget(read: ts.Node, others: ReadonlySet<ts.Node>): ts.Node {
  let n = read;
  for (let p = n.parent; p !== undefined; n = p, p = p.parent) {
    const link =
      ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n) ||
      ts.isNonNullExpression(p) ||
      ts.isParenthesizedExpression(p);
    if (!link) break;
    if ((p.flags & ts.NodeFlags.OptionalChain) !== 0) break;
    if (isWriteTarget(p) || inAssignmentPattern(p)) break;
    if (holdsAnother(p, n, others)) break;
  }
  return n;
}

/** Does `p` hold a node of `others` outside its child `n`? */
function holdsAnother(p: ts.Node, n: ts.Node, others: ReadonlySet<ts.Node>): boolean {
  let found = false;
  p.forEachChild((c) => {
    if (c === n || found) return;
    ts.walkPreorder(c, (d) => {
      if (others.has(d)) found = true;
      return found ? "skip" : undefined;
    });
  });
  return found;
}

/** The overlay text of `file` with `reads` (disjoint, none inside another)
 * widened. */
export function rewriteFile(file: ts.SourceFile, reads: readonly ts.Node[]): FileOverlay {
  const js = isJsFile(file);
  const all = new Set(reads);
  const spans = reads
    .map((read) => {
      const node = copyTarget(read, all);
      return { read, node, start: node.getStart(file), end: node.end };
    })
    .sort((a, b) => a.start - b.start);
  const text = file.text;
  const parts: string[] = [];
  const edits: Edit[] = [];
  let at = 0;
  let out = 0;
  for (const { read, node, start, end } of spans) {
    if (start < at) throw new Error(`narrowing overlay: overlapping widened reads in ${file.fileName} at ${start}`);
    const before = text.slice(at, start);
    parts.push(before);
    out += before.length;
    const r = text.slice(read.getStart(file), read.end);
    const t = text.slice(start, end);
    const prefix = js ? `((${r} = /** @type {any} */ (${r})), ` : `((${r} = ${r} as any), `;
    edits.push({ read, node, start, end, overlayStart: out, copyStart: out + prefix.length });
    parts.push(prefix, t, ")");
    out += prefix.length + t.length + 1;
    at = end;
  }
  parts.push(text.slice(at));
  return { file, text: parts.join(""), edits };
}

export function isJsFile(file: ts.SourceFile): boolean {
  return /\.(c|m)?jsx?$/.test(file.fileName);
}

/** The overlay position of an original position outside every edit's
 * inserted text: shifted past the edits before it, and into an edit's
 * trailing copy when it lies in the read. */
export function toOverlayPos(fo: FileOverlay, pos: number): number {
  let shift = 0;
  for (const e of fo.edits) {
    if (pos < e.start) break;
    if (pos < e.end) return e.copyStart + (pos - e.start);
    shift = e.copyStart + (e.end - e.start) + 1 - e.end;
  }
  return pos + shift;
}

/** The original position of an overlay position, or null when it lies in
 * inserted text (inside an edit's prefix, or the `)` closing it). The
 * rewritten expression's start, and its comma expression's one character
 * in, stand for the whole read: an error there (an argument the callee
 * cannot take, which the checker places at the comma expression, inside
 * the parentheses) is the read's. */
export function toOriginalPos(fo: FileOverlay, pos: number): number | null {
  let shift = 0;
  for (const e of fo.edits) {
    if (pos < e.overlayStart) break;
    if (pos === e.overlayStart || pos === e.overlayStart + 1) return e.start;
    if (pos < e.copyStart) return null;
    const copyEnd = e.copyStart + (e.end - e.start);
    if (pos < copyEnd) return e.start + (pos - e.copyStart);
    if (pos === copyEnd) return null;
    shift = copyEnd + 1 - e.end;
  }
  return pos - shift;
}
