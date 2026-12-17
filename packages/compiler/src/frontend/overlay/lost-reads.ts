/* The reads that lose their narrowing to a widened one
 * (docs/design/narrowing-after-calls.md §5.2, unit N4c). Widening `x` in
 * `const c = x` forgets the narrowing of every read of `x` after it; where a
 * later one needs its own (`x.a`, after a write made it true again), the
 * overlay writes that read alone as an assertion of the type the original
 * gives it, `(x as N)`, and the earlier one stays widened.
 *
 * An asserted read is checked at run time, exactly
 * (lowering/narrowing-exact.ts); where the lowering cannot,
 * lowerToIr drops the assertion for good. */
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

/** Text of a type with a part that has no name (a record, a function, a
 * constructor, a mapped type, a tuple's named member), or that looks it. */
const UNNAMED = /[{:]|=>/;

/** How the checker prints an instance of a class without a name (a mixin's),
 * which is no type's text: it would break the parse around it. */
const ANONYMOUS_CLASS = "(Anonymous class)";

/** Can `n` follow `typeof` in a type: names and dots, from a variable or
 * `this`? */
function isQueryable(n: ts.Node): boolean {
  let e = n;
  while (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.name) && e.questionDotToken === undefined) e = e.expression;
  return ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword;
}

export class LostReads {
  private readonly candidates = new Map<ts.Node, boolean>();

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly facts: NarrowingFacts,
  ) {}

  /** The type the original gives `read`, as the assertion writes it. A type
   * without a name, written out, would be declared anew, in inserted text,
   * which is no declaration of the original's: it is picked out of the
   * type the read's variable or property is declared with. */
  assertedText(read: ts.Node): string {
    const text = this.narrowedText(read);
    return UNNAMED.test(text) ? `Extract<${this.declaredText(read)}, ${text}>` : text;
  }

  /** Can an assertion be written at the read `n`? */
  mayAssert(n: ts.Node): boolean {
    if (!assertable(n, this.checker) || (!isQueryable(n) && UNNAMED.test(this.narrowedText(n)))) return false;
    return !this.assertedText(n).includes(ANONYMOUS_CLASS);
  }

  /** The type of the reference `e` before it is narrowed: asked of the
   * reference, whose narrowing is lost, or, under a base that is narrowed
   * itself (and lost, too), of the base's narrowed type. */
  private declaredText(e: ts.Node): string {
    if (!ts.isPropertyAccessExpression(e) || !this.overNarrowed(e.expression)) return `typeof ${e.getText()}`;
    const base = e.expression;
    return `${this.facts.isNarrowedRead(base) ? `(${this.assertedText(base)})` : this.declaredText(base)}[${JSON.stringify(e.name.text)}]`;
  }

  /** Is `e`, or a part of the reference it ends, narrowed? */
  private overNarrowed(e: ts.Node): boolean {
    return this.facts.isNarrowedRead(e) || (ts.isPropertyAccessExpression(e) && this.overNarrowed(e.expression));
  }

  private narrowedText(read: ts.Node): string {
    return typeText(this.checker, this.checker.getTypeAtLocation(read), read);
  }

  private isCandidate(n: ts.Node): boolean {
    let is = this.candidates.get(n);
    if (is === undefined) {
      is = this.facts.isNarrowedRead(n) && !ts.isParenthesizedExpression(n);
      this.candidates.set(n, is);
    }
    return is;
  }

  /** Does the overlay `q` (a round's program, with no assertion at `n`)
   * give `n`, a read TypeScript narrows, another type than the original? */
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
