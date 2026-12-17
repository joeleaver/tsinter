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
 * An optional chain goes into the copy whole, `((x = x as any), x?.n.m())`:
 * parentheses around a part of it would end the chain there, and its tail
 * would no longer be skipped with the rest. Another widened read inside any
 * copy (an argument, an index) is rewritten within it. A read that is an
 * optional chain itself is written `((a?.b = a?.b as any), a?.b)`: no legal
 * assignment (2779), and TypeScript forgets the narrowing all the same
 * (probed).
 *
 * A shorthand `{ x }` has no place for an expression, so it is written
 * `{ x: ((x = x as any), x) }`: the one rewrite that changes a node's kind.
 * translate.ts pairs the shorthand with the property assignment, its name
 * with the property's name (the checker answers both for the property), and
 * checker.ts asks the copy for the symbol of the value.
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
 * A read that lost its narrowing to a widened one before it (lost-reads.ts)
 * is written with the type the original gives it, `(x as N)`, and a
 * shorthand of it `{ x: (x as N) }`.
 *
 * The text must parse as the original does around it: place.ts has the
 * places where a `(` would not, and what is written there.
 *
 * A read is widened only where the rewrite keeps the tree's shape and the
 * assignment is one TypeScript reads as forgetting (rewritableWhy); every
 * other stale read keeps its narrowing and is checked at run time (the
 * checked residual, §5.3). */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget, valueSymbolAt } from "../narrowing/syntax.js";
import { castBefore, comparisonOver, startsTypedAssignment, unendedBefore } from "./place.js";

/** One widened read in a file. */
export interface Edit {
  /** The read, in the original tree. */
  readonly read: ts.Node;
  /** The node the rewrite replaces: the read with its access chain
   * (copyTarget), or a comparison it ends (comparisonOver). */
  readonly node: ts.Node;
  /** The node's text span in the original (from the first token, no
   * trivia). */
  readonly start: number;
  readonly end: number;
  /** Where the inserted prefix starts in the overlay text. */
  readonly overlayStart: number;
  /** Where the trailing copy (the node's counterpart) starts there, and
   * ends: it is longer than the node when it holds another edit. */
  readonly copyStart: number;
  readonly copyEnd: number;
}

/** A run of original text in the overlay text, unchanged. */
interface Verbatim {
  readonly original: number;
  readonly overlay: number;
  readonly length: number;
}

/** A file's overlay text and the edits that made it, in text order. */
export interface FileOverlay {
  readonly file: ts.SourceFile;
  readonly text: string;
  readonly edits: readonly Edit[];
  /** The reads written as an assertion, `(x as N)`. */
  readonly asserted: ReadonlySet<ts.Node>;
  /** The original's text in the overlay's, in order: together the whole
   * original, the last one (perhaps empty) ending both texts. */
  readonly verbatim: readonly Verbatim[];
  /** Positions of inserted text that stand for an original one
   * (toOriginalPos). */
  readonly anchors: ReadonlyMap<number, number>;
}

/** Why `read` cannot be widened in place, or null when it can. */
export function rewritableWhy(read: ts.Node, checker: ts.TypeChecker): string | null {
  const p = read.parent;
  if (p === undefined) return "no parent";
  if (isWriteTarget(read)) return "a write target";
  // `delete x?.a`: the chain is a target, and cannot go into the copy.
  if (isWriteTarget(chainEnd(read))) return "inside a deleted optional chain";
  if (inAssignmentPattern(read)) return "a destructuring target";
  if (ts.isShorthandPropertyAssignment(p) && p.name === read && isCommonJsExport(p)) return "a CommonJS export";
  if (ts.isImportEqualsDeclaration(p) || ts.isQualifiedName(p)) return "an import alias";
  if (ts.isExpressionWithTypeArguments(p) || ts.isHeritageClause(p)) return "a heritage clause";
  if (ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p)) return "a JSX tag name";
  if (startsTypedAssignment(read, read.getSourceFile())) return "an assignment typed by its JSDoc";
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

/** A property of a JavaScript file's `module.exports = { … }`: TypeScript
 * exports a shorthand there as an alias of the variable, and a property
 * assignment as a property, so the rewrite would change the export. */
function isCommonJsExport(prop: ts.ShorthandPropertyAssignment): boolean {
  if (!isJsFile(prop.getSourceFile())) return false;
  let n: ts.Node = prop.parent;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const b = n.parent;
  return ts.isBinaryExpression(b) && b.operatorToken.kind === ts.SyntaxKind.EqualsToken && b.right === n && /^(module\s*\.\s*)?exports$/.test(b.left.getText());
}

/** `[x] = …`, `({ a: x } = …)`, `({ x } = …)`, `for (x of …)`: an
 * assignment pattern's target. (A shorthand's default, `({ v = x } = …)`,
 * is an ordinary read.) */
function inAssignmentPattern(n: ts.Node): boolean {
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

/** `let e; e = 1` (no annotation, no initializer or `null`/`undefined`):
 * TypeScript types such a variable by its assignments, and an assignment
 * of `any` would make it `any` from there on, not its declared type. */
function evolvingVariable(id: ts.Identifier, checker: ts.TypeChecker): boolean {
  const s = valueSymbolAt(checker, id);
  if (s === undefined) return false;
  for (const d of checker.declarationsOf(s)) {
    if (!ts.isVariableDeclaration(d) || d.type !== undefined) continue;
    const init = d.initializer;
    if (init === undefined) return true;
    if (init.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(init) && init.text === "undefined")) return true;
  }
  return false;
}

/** Can `read` be written `(x as N)` in place? Not where it cannot be
 * widened, not in a JavaScript file (no `as`), not for a link inside an
 * optional chain, which the parentheses would end, and not where its `(`
 * would make a comparison a generic call (there is no copy to take the
 * comparison, and parentheses around it do not help: comparisonOver). */
export function assertable(read: ts.Node, checker: ts.TypeChecker): boolean {
  const file = read.getSourceFile();
  if (isJsFile(file) || rewritableWhy(read, checker) !== null || (!isShorthandName(read) && comparisonOver(read, file) !== null)) return false;
  return (read.flags & ts.NodeFlags.OptionalChain) === 0 || chainEnd(read) === read;
}

/** The outermost node of the optional chain `n` heads or is a link of, or
 * `n` when there is none. `a?.b!.c` is one chain: a `!` between links
 * belongs to it, one after the last does not. */
function chainEnd(n: ts.Node): ts.Node {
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

/** The node a rewrite stands for, and is its copy: the read's chain, or the
 * comparison its `(` would break (comparisonOver). */
function rewritten(read: ts.Node, file: ts.SourceFile): ts.Node {
  const node = copyTarget(read);
  return comparisonOver(node, file) ?? node;
}

/** The overlay text of `file` with `reads` (disjoint, none inside another)
 * widened, and each read of `asserted` (none of them in `reads`) asserted
 * to the type of its text. */
export function rewriteFile(file: ts.SourceFile, reads: readonly ts.Node[], asserted: ReadonlyMap<ts.Node, string> = new Map()): FileOverlay {
  const js = isJsFile(file);
  // An edit inside another's copy comes after it; an assertion of the very
  // node a copy takes is inside that copy.
  const todo = [
    ...reads.map((read) => ({ read, node: isShorthandName(read) ? read : rewritten(read, file), as: null as string | null })),
    ...[...asserted].map(([read, as]) => ({ read, node: read, as: as as string | null })),
  ]
    .map((e) => ({ ...e, start: e.node.getStart(file), end: e.node.end }))
    .sort((a, b) => a.start - b.start || b.end - a.end || Number(a.as !== null) - Number(b.as !== null));
  const text = file.text;
  const parts: string[] = [];
  const edits: Edit[] = [];
  const verbatim: Verbatim[] = [];
  const anchors = new Map<number, number>();
  let next = 0;
  let out = 0;
  let ended = -1;
  const insert = (s: string): void => {
    parts.push(s);
    out += s.length;
  };
  const keep = (from: number, to: number): void => {
    verbatim.push({ original: from, overlay: out, length: to - from });
    insert(text.slice(from, to));
  };
  /** Writes the original's [from, to) with the edits in it. */
  const write = (from: number, to: number): void => {
    let at = from;
    while (next < todo.length && todo[next]!.start < to) {
      const { read, node, as, start, end } = todo[next++]!;
      const readStart = read.getStart(file);
      // Text the prefix repeats as it is: another widened read there would
      // be widened in the copy alone.
      const inside = (e: (typeof todo)[number]): boolean => e.as === null && e.end > readStart && e.start < read.end;
      if (start < at || end > to || (as === null && todo.slice(next).some(inside))) {
        throw new Error(`narrowing overlay: overlapping widened reads in ${file.fileName} at ${start}`);
      }
      const unended = unendedBefore(node, start, file);
      // Once: a copy and an assertion in it can start the same statement.
      if (unended !== null && unended > ended) {
        keep(at, unended);
        insert(";");
        at = ended = unended;
      }
      if (start > at) keep(at, start);
      const r = text.slice(readStart, read.end);
      const shorthand = isShorthandName(read);
      if (js && !shorthand && castBefore(node, start, file)) insert("/** */");
      const overlayStart = out;
      if (shorthand) {
        for (let i = 0; i < r.length; i++) anchors.set(out + i, start + i);
        insert(`${r}: `);
      }
      anchors.set(out, start);
      if (as !== null) {
        insert("(");
        write(start, end);
        insert(` as ${as})`);
        at = end;
        continue;
      }
      anchors.set(out + 1, start);
      insert(js ? `((${r} = /** @type {any} */ (${r})), ` : `((${r} = ${r} as any), `);
      const copyStart = out;
      const index = edits.length;
      edits.push({ read, node, start, end, overlayStart, copyStart, copyEnd: copyStart });
      write(start, end);
      edits[index] = { ...edits[index]!, copyEnd: out };
      insert(")");
      at = end;
    }
    if (to > at || to === text.length) keep(at, to);
  };
  write(0, text.length);
  return { file, text: parts.join(""), edits, asserted: new Set(asserted.keys()), verbatim, anchors };
}

/** Is `read` the name of a shorthand property? */
function isShorthandName(read: ts.Node): boolean {
  return ts.isShorthandPropertyAssignment(read.parent) && read.parent.name === read;
}

export function isJsFile(file: ts.SourceFile): boolean {
  return /\.(c|m)?jsx?$/.test(file.fileName);
}

/** The last run starting at or before `pos` in `side`'s text. */
function runAt(fo: FileOverlay, side: "original" | "overlay", pos: number): Verbatim {
  let lo = 0;
  let hi = fo.verbatim.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fo.verbatim[mid]![side] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return fo.verbatim[lo]!;
}

/** The overlay position of an original position: in an edit's trailing
 * copy when it lies in the node the edit replaces. */
export function toOverlayPos(fo: FileOverlay, pos: number): number {
  const run = runAt(fo, "original", pos);
  return run.overlay + (pos - run.original);
}

/** The original position of an overlay position, or null when it lies in
 * inserted text (inside an edit's prefix, or the `)` closing it). The
 * rewritten expression's start, and its comma expression's one character
 * in, stand for the whole read: an error there (an argument the callee
 * cannot take, which the checker places at the comma expression, inside
 * the parentheses) is the read's. So does the property's name a rewritten
 * shorthand gets, where the checker places a value the property cannot
 * take. */
export function toOriginalPos(fo: FileOverlay, pos: number): number | null {
  const anchor = fo.anchors.get(pos);
  if (anchor !== undefined) return anchor;
  const run = runAt(fo, "overlay", pos);
  const within = pos - run.overlay;
  const last = run === fo.verbatim[fo.verbatim.length - 1];
  return within >= 0 && (within < run.length || (last && within === run.length)) ? run.original + within : null;
}
