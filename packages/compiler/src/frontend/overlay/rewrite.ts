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
 * The right operand of `>`, `>>` and `>>>` is written
 * `{v:((x = x as any), x.k)}.v` in TypeScript: a `(` there can make type
 * arguments of the code before it (place.ts operandAfterAngle). Only the
 * checker sees the object literal, and nothing asks it about one.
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
 * Besides reads, an empty list literal can be given the type `any[]`
 * (GH #961, lists.ts): `(/** @type {any[]} *\/ ([]))`, JavaScript only. A `(`
 * starts an expression wherever `[` does, and after an expression an empty
 * `[]` is a syntax error, so no place needs a choice.
 *
 * The text must parse as the original does around it. place.ts says where a
 * read's assignment is written: in front of its copy as above, of a copy of
 * more than its chain, or as a statement of its own, `x = x as any;`,
 * before the one the read is in, whose text then stays as it is. placing.ts
 * tries the others where the normal one changes the tree.
 *
 * A read is widened only where the rewrite keeps the tree's shape and the
 * assignment is one TypeScript reads as forgetting (rewritableWhy); every
 * other stale read keeps its narrowing and is checked at run time (the
 * checked residual, §5.3). */
import * as ts from "../ts7/adapter.js";
import { isWriteTarget, valueSymbolAt } from "../narrowing/syntax.js";
import { chainEnd, inAssignmentPattern } from "./chain.js";
import { castBefore, isJsFile, isWidenedShorthand, operandAfterAngle, placeOf, unendedBefore, type Place } from "./place.js";

export { copyTarget, readsOver } from "./chain.js";

/** One widened read in a file. */
export interface Edit {
  /** The read, in the original tree. */
  readonly read: ts.Node;
  /** The node the rewrite replaces: the read with its access chain
   * (copyTarget), or an expression around it (place.ts). */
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
  /** The reads written with a copy, outermost first at one start. Two can
   * replace the same node: the second is then the first's copy. */
  readonly edits: readonly Edit[];
  /** Where each inserted statement (`x = x as any;`) ends. */
  readonly inserted: ReadonlySet<number>;
  /** The original's text in the overlay's, in order: together the whole
   * original, the last one (perhaps empty) ending both texts. */
  readonly verbatim: readonly Verbatim[];
  /** Positions of inserted text that stand for an original one
   * (toOriginalPos). */
  readonly anchors: ReadonlyMap<number, number>;
  /** The empty list literals written as `any[]`. */
  readonly lists: ReadonlySet<ts.Node>;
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

/** The assignment that widens `read` (its text: `r`). In JavaScript an
 * assignment to a member can declare it (`this.x = …`, `F.x = …`), and the
 * member would be `any` as well. One in a pattern never does. */
function widening(read: ts.Node, r: string, js: boolean): string {
  if (!js) return `${r} = ${r} as any`;
  return ts.isIdentifier(read) ? `${r} = /** @type {any} */ (${r})` : `[${r}] = /** @type {any} */ (${r})`;
}

/** The overlay text of `file` with `reads` (disjoint, none inside another)
 * widened, each at its normal place (placeOf) unless `places` has another,
 * and `lists`, empty list literals of a JavaScript file, typed `any[]`.
 *
 * What is written between two statements (a `;`, a read's statement) is
 * collected by position first, so it is written once, outside every copy,
 * however many edits start there and however they nest. */
export function rewriteFile(file: ts.SourceFile, reads: readonly ts.Node[], places: ReadonlyMap<ts.Node, Place> = new Map(), lists: readonly ts.Node[] = []): FileOverlay {
  const js = isJsFile(file);
  const text = file.text;
  const inOrder = [...reads].sort((a, b) => a.getStart(file) - b.getStart(file));
  inOrder.forEach((r, i) => {
    if (i > 0 && r.getStart(file) < inOrder[i - 1]!.end) throw new Error(`narrowing overlay: overlapping widened reads in ${file.fileName} at ${r.getStart(file)}`);
  });
  const textOf = (read: ts.Node): string => text.slice(read.getStart(file), read.end);
  // (`read` null: a list of `lists`.)
  const todo: { read: ts.Node | null; node: ts.Node; start: number; end: number }[] = [];
  const between = new Map<number, { semicolon: boolean; statements: string[] }>();
  const gap = (at: number): { semicolon: boolean; statements: string[] } => {
    let g = between.get(at);
    if (g === undefined) between.set(at, (g = { semicolon: false, statements: [] }));
    return g;
  };
  for (const read of inOrder) {
    const place = places.get(read) ?? placeOf(read, file);
    if (place.kind === "before") {
      const g = gap(place.at);
      g.semicolon ||= place.semicolon;
      const r = textOf(read);
      g.statements.push(`${widening(read, r, js)};`);
      continue;
    }
    const start = place.node.getStart(file);
    todo.push({ read, node: place.node, start, end: place.node.end });
    const unended = unendedBefore(place.node, start, file);
    if (unended !== null) gap(unended).semicolon = true;
  }
  if (lists.length > 0 && !js) throw new Error(`narrowing overlay: a list typed by a comment in ${file.fileName}`);
  for (const node of lists) todo.push({ read: null, node, start: node.getStart(file), end: node.end });
  // An edit inside another's copy comes after it (so does a list that is
  // the whole copy: it was added last).
  todo.sort((a, b) => a.start - b.start || b.end - a.end);
  const gaps = [...between].sort(([a], [b]) => a - b);
  const parts: string[] = [];
  const edits: Edit[] = [];
  const verbatim: Verbatim[] = [];
  const anchors = new Map<number, number>();
  const inserted = new Set<number>();
  let next = 0;
  let nextGap = 0;
  let out = 0;
  const insert = (s: string): void => {
    parts.push(s);
    out += s.length;
  };
  const keep = (from: number, to: number): void => {
    verbatim.push({ original: from, overlay: out, length: to - from });
    insert(text.slice(from, to));
  };
  /** Keeps the original's [from, to), with what is written between its
   * statements before `to`, and at `to` when `at`. */
  const keepGaps = (from: number, to: number, at: boolean): void => {
    let done = from;
    for (; nextGap < gaps.length; nextGap++) {
      const [pos, { semicolon, statements }] = gaps[nextGap]!;
      if (pos > to || (pos === to && !at)) break;
      if (pos > done) keep(done, pos);
      done = pos;
      if (semicolon) insert(";");
      for (const s of statements) {
        insert(s);
        inserted.add(out);
      }
    }
    if (to > done) keep(done, to);
  };
  /** Writes the original's [from, to) with the edits in it. What goes
   * exactly at its end is its surroundings' to write. */
  const write = (from: number, to: number): void => {
    let at = from;
    while (next < todo.length && todo[next]!.start < to) {
      const { read, node, start, end } = todo[next++]!;
      if (start < at || end > to) throw new Error(`narrowing overlay: crossing rewrites in ${file.fileName} at ${start}`);
      keepGaps(at, start, true);
      if (read === null) {
        const open = `${castBefore(node, start, file) ? "/** */" : ""}(/** @type {any[]} */ (`;
        for (let i = 0; i < open.length; i++) anchors.set(out + i, start);
        insert(open);
        write(start, end);
        insert("))");
        at = end;
        continue;
      }
      const r = textOf(read);
      const shorthand = isWidenedShorthand(read);
      if (js && !shorthand && castBefore(node, start, file)) insert("/** */");
      const overlayStart = out;
      if (shorthand) {
        for (let i = 0; i < r.length; i++) anchors.set(out + i, start + i);
        insert(`${r}: `);
      }
      const [open, close] = !js && !shorthand && operandAfterAngle(node, file) !== null ? ["{v:((", ")}.v"] : ["((", ")"];
      for (let i = 0; i < open.length; i++) anchors.set(out + i, start);
      insert(`${open}${widening(read, r, js)}), `);
      const copyStart = out;
      const index = edits.length;
      edits.push({ read, node, start, end, overlayStart, copyStart, copyEnd: copyStart });
      write(start, end);
      edits[index] = { ...edits[index]!, copyEnd: out };
      insert(close);
      at = end;
    }
    keepGaps(at, to, to === text.length);
  };
  write(0, text.length);
  // Positions at the very end have a run, too.
  const last = verbatim[verbatim.length - 1];
  if (last === undefined || last.original + last.length < text.length || last.overlay + last.length < out) keep(text.length, text.length);
  return { file, text: parts.join(""), edits, inserted, verbatim, anchors, lists: new Set(lists) };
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
 * inserted text (inside an edit's prefix, or what closes it). The
 * rewritten expression's start, up to its comma expression's, stands for
 * the whole read: an error there (an argument the callee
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
