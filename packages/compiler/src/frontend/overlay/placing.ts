/* Which place each widened read gets (docs/design/narrowing-after-calls.md
 * §5.2, "Where the assignment goes"). place.ts chooses the normal one. Here
 * nothing is known of syntax: where a file's overlay text does not parse to
 * the original's tree, the reads whose text does that are found by trying
 * parts of them, and only those move, each to the next place whose text
 * parses.
 *
 * A place that begins before the read's own chain widens the variable
 * there, and something in between can narrow it again (`isA(x) && (put(),
 * use(x))`): the read would be as narrow, and as stale, as before. So the
 * overlay's checker is asked for the type at each read that has such a place
 * (narrowedAgain), and one that is not its declared type moves on.
 *
 * A read with no place left keeps its narrowing, and nobody has asked what
 * its use needs: it is owed a check of its whole narrowed type
 * (lowering/narrowing-owed.ts). So is one put back from such a place, unless
 * its own use is sure to be what needs the narrowing (ownUse): then the
 * checker, or the lowering, did answer for the read, as for any other that is
 * put back. Every normal place is the read's own, so without the net nothing
 * is owed.
 *
 * Finding the reads takes about four parses of the file for each that breaks
 * it (2,400 for 600 of them, 15 s). place.ts is what keeps them rare. */
import * as ts from "../ts7/adapter.js";
import { hasDeclaredType } from "../narrowing/reads.js";
import { isReferenceRead } from "../narrowing/stale-reads.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import { copyTarget, readsOver } from "./chain.js";
import { outermostAt, placeOf, widensFrom, widerPlaces, type Place } from "./place.js";
import { rewriteFile } from "./rewrite.js";
import { NodeTranslation, ShapeMismatch } from "./translate.js";

/** A read's places, nearest first, and the one it has (past the last: none
 * is left). */
interface Choice {
  readonly places: readonly Place[];
  at: number;
}

export class Placing {
  private readonly choices = new Map<ts.Node, Choice>();

  constructor(private readonly program: ts.Program) {}

  private choiceOf(read: ts.Node): Choice {
    let c = this.choices.get(read);
    if (c === undefined) {
      const file = read.getSourceFile();
      const normal = placeOf(read, file);
      const others = widerPlaces(read, file).filter((p) => p.kind === "before" || normal.kind === "before" || p.node !== normal.node);
      c = { places: [normal, ...others], at: 0 };
      this.choices.set(read, c);
    }
    return c;
  }

  /** The place each of `reads` has (each has one: see `without`). */
  placesOf(reads: readonly ts.Node[]): Map<ts.Node, Place> {
    return new Map(
      reads.map((r) => {
        const { places, at } = this.choiceOf(r);
        return [r, places[at]!];
      }),
    );
  }

  /** Those of `reads` with no place left. */
  without(reads: Iterable<ts.Node>): ts.Node[] {
    return [...reads].filter((r) => this.choiceOf(r).at >= this.choiceOf(r).places.length);
  }

  /** Where the code `read`'s place widens begins, when that is before it. */
  private from(read: ts.Node): number | null {
    const { places, at } = this.choiceOf(read);
    return at < places.length ? widensFrom(places[at]!, read, read.getSourceFile()) : null;
  }

  /** The text of `file` with `reads` widened parses to another tree: moves
   * the reads that make it, and no other. */
  settle(file: ts.SourceFile, reads: readonly ts.Node[]): void {
    const kept: ts.Node[] = [];
    const admit = (group: readonly ts.Node[]): void => {
      if (this.parses(file, [...kept, ...group])) {
        kept.push(...group);
        return;
      }
      if (group.length > 1) {
        const half = group.length >> 1;
        admit(group.slice(0, half));
        admit(group.slice(half));
        return;
      }
      const read = group[0]!;
      const c = this.choiceOf(read);
      for (c.at++; c.at < c.places.length; c.at++) {
        if (!this.parses(file, [...kept, read])) continue;
        kept.push(read);
        return;
      }
    };
    if (this.parses(file, reads)) throw new Error(`narrowing overlay: the trees of ${file.fileName} parted, and do not when its text is parsed again`);
    admit(reads);
  }

  private parses(file: ts.SourceFile, reads: readonly ts.Node[]): boolean {
    if (reads.length === 0) return true;
    const fo = rewriteFile(file, reads, this.placesOf(reads));
    const q = this.program.overlay(new Map([[file.fileName, fo.text]]));
    try {
      new NodeTranslation([fo], (p) => this.program.getSourceFile(p), (p) => q.getSourceFile(p)).pairAll();
      return true;
    } catch (e) {
      if (!(e instanceof ShapeMismatch)) throw e;
      return false;
    } finally {
      q.dispose();
    }
  }

  /** Moves the reads of `widened` whose place begins before them and which
   * `q` (the overlay made of them) still narrows, or any of `stale` on their
   * chain, which were left to them. Did any move? */
  narrowedAgain(widened: ReadonlySet<ts.Node>, stale: ReadonlySet<ts.Node>, q: ts.TypeChecker, nodes: NodeTranslation): boolean {
    const symbolAt = (n: ts.Node): ts.Symbol | undefined => valueSymbolAt(q, n);
    let moved = false;
    for (const r of widened) {
      if (this.from(r) === null) continue;
      const reads = [r, ...readsOver(r).filter((over) => stale.has(over))];
      if (reads.every((n) => hasDeclaredType(q, symbolAt, nodes.overlayOf(n)))) continue;
      this.choiceOf(r).at++;
      moved = true;
    }
    return moved;
  }

  /** The reads of `widened` that widen what stands at `pos` of `file` only
   * because their place begins before it. */
  wideningAt(file: ts.SourceFile, pos: number, widened: ReadonlySet<ts.Node>): ts.Node[] {
    return [...widened].filter((r) => {
      if (r.getSourceFile() !== file || pos >= r.getStart(file)) return false;
      const from = this.from(r);
      return from !== null && from <= pos;
    });
  }

  /** Is it sure that an error at `pos`, which no place widens from further
   * back (wideningAt), comes from the use of `read` itself? Always, for a read
   * whose place is its own. For another, the code its place widens besides can
   * have changed what stands at the read, too: the error is the read's own
   * when it is in the read's chain, nothing else is named there or in what the
   * chain starts, and what is widened before it does not name the variable. */
  ownUse(read: ts.Node, pos: number): boolean {
    const from = this.from(read);
    if (from === null) return true;
    const file = read.getSourceFile();
    const start = read.getStart(file);
    const chain = copyTarget(read);
    if (pos < start || pos >= chain.end) return false;
    const root = rootOf(read);
    const others = names(outermostAt(chain, start, file)).filter((n) => n !== root);
    const before = names(nodeFrom(read, from, file)).filter((n) => n.getStart(file) < start);
    return others.length === 0 && before.every((n) => n.kind !== root.kind || n.getText(file) !== root.getText(file));
  }
}

/** The variable (or `this`) the reference `read` starts at. */
function rootOf(read: ts.Node): ts.Node {
  let n = read;
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isNonNullExpression(n) || ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

/** Each variable and `this` named in `n`. */
function names(n: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  ts.walkPreorder(n, (c) => {
    if (c.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(c) && isReferenceRead(c))) out.push(c);
    return undefined;
  });
  return out;
}

/** The smallest node around `n` that starts at `from` or before. */
function nodeFrom(n: ts.Node, from: number, file: ts.SourceFile): ts.Node {
  let a = n;
  while (a.parent !== undefined && a.getStart(file) > from) a = a.parent;
  return a;
}
