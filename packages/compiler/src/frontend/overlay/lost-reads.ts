/* The reads that lose their narrowing to a widened one
 * (docs/design/narrowing-after-calls.md §5.2, unit N4c). Widening `x` in
 * `const c = x` forgets the narrowing of every read of `x` after it; where a
 * later one needs its own (`x.a`, after a write made it true again), the
 * overlay writes that read alone as an assertion of the type the original
 * gives it, `(x as N)`, and the earlier one stays widened.
 *
 * Only a read the analysis does not prove is ever asserted: the lowering
 * checks it at run time, exactly (lowering/narrowing-exact.ts), and where it
 * cannot, lowerToIr drops the assertion for good. */
import * as ts from "../ts7/adapter.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import { assertable } from "./rewrite.js";
import type { NodeTranslation } from "./translate.js";

/** `t` in full, as its type is written at `at`. */
function typeText(checker: ts.TypeChecker, t: ts.Type, at: ts.Node): string {
  return checker.typeToString(t, at, ts.NodeBuilderFlags.NoTruncation);
}

/** The text of `t` for comparing two programs' answers: the members of a
 * union have no fixed order between them. */
function comparable(checker: ts.TypeChecker, t: ts.Type, at: ts.Node): string {
  const parts = t.isUnionType() ? t.getTypes() : [t];
  return parts.map((p) => typeText(checker, p, at)).sort().join(" | ");
}

export class LostReads {
  private readonly candidates = new Map<ts.Node, boolean>();

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly facts: NarrowingFacts,
  ) {}

  /** The type the original gives `read`, as the assertion writes it. */
  assertedText(read: ts.Node): string {
    return typeText(this.checker, this.checker.getTypeAtLocation(read), read);
  }

  /** May `n` be asserted, if it is lost: a read TypeScript narrows, not
   * proven (so it is checked), and written where an assertion can be? */
  private isCandidate(n: ts.Node): boolean {
    let is = this.candidates.get(n);
    if (is === undefined) {
      is = this.facts.isNarrowedRead(n) && !ts.isParenthesizedExpression(n) && this.facts.verdictOf(n) !== "proven" && assertable(n, this.checker);
      this.candidates.set(n, is);
    }
    return is;
  }

  /** Does the overlay `q` (a round's program, with no assertion at `n`)
   * give `n` another type than the original? */
  isLost(n: ts.Node, q: ts.TypeChecker, nodes: NodeTranslation): boolean {
    return this.isCandidate(n) && !this.agrees(n, nodes.overlayOf(n), q);
  }

  /** Does the overlay's assertion at `read` have the type it was written
   * for? (A name may mean another type there, or none.) */
  holds(read: ts.Node, q: ts.TypeChecker, nodes: NodeTranslation): boolean {
    const a = nodes.assertionOf(read);
    return a !== undefined && this.agrees(read, a, q);
  }

  private agrees(original: ts.Node, overlay: ts.Node, q: ts.TypeChecker): boolean {
    return comparable(this.checker, this.checker.getTypeAtLocation(original), original) === comparable(q, q.getTypeAtLocation(overlay), overlay);
  }
}
