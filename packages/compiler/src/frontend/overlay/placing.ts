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
 * A read with no place left keeps its narrowing. It, and any other that had
 * such a place and is put back, is owed a check of its whole narrowed type
 * (lowering/narrowing-owed.ts): it was not the checker's answer that put it
 * back, so that nothing needs the check is not known. */
import * as ts from "../ts7/adapter.js";
import { hasDeclaredType } from "../narrowing/reads.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import { readsOver } from "./chain.js";
import { placeOf, widensFrom, widerPlaces, type Place } from "./place.js";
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
  /** The reads that had a place that begins before their chain, or have none
   * left. */
  readonly wide: Set<ts.Node>;

  /** `wide`: those of an earlier overlay of the program. */
  constructor(
    private readonly program: ts.Program,
    wide: ReadonlySet<ts.Node>,
  ) {
    this.wide = new Set(wide);
  }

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
        if (this.from(r) !== null) this.wide.add(r);
        return [r, places[at]!];
      }),
    );
  }

  /** Those of `reads` with no place left. */
  without(reads: Iterable<ts.Node>): ts.Node[] {
    const out = [...reads].filter((r) => this.choiceOf(r).at >= this.choiceOf(r).places.length);
    for (const r of out) this.wide.add(r);
    return out;
  }

  /** Where `read`'s place begins, when that is before its chain. */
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

  /** `read`'s place widens something before it that needs its narrowing:
   * moves it to its own chain, if that is a place not tried yet (place.ts
   * can take more than it has to). Answers whether it did. */
  narrow(read: ts.Node): boolean {
    const c = this.choiceOf(read);
    const file = read.getSourceFile();
    const own = c.places.findIndex((p, i) => i > c.at && widensFrom(p, read, file) === null);
    if (own < 0) return false;
    c.at = own;
    return true;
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
}
