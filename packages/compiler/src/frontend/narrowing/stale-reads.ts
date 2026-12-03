/* The stale narrowed reads (unit N3 of docs/design/narrowing-after-calls.md,
 * §5.2): every read of a reference the analysis does not prove fresh and
 * does not call after-stale, where TypeScript narrows the reference. These
 * are the reads the overlay (frontend/overlay) asks the checker about again
 * without their narrowing. An after-stale read is not among them: its type
 * was derived from a stale read's, and the checker re-derives it once that
 * read is widened.
 *
 * Reads of a unit the flow could not follow, or of a program it gave up,
 * are stale without being in the flow's verdicts, so the list walks the
 * code itself and asks each reference read its verdict. */
import * as ts from "../ts7/adapter.js";
import type { Cx } from "./context.js";
import type { Verdict } from "./flow.js";
import { isUnnarrowed } from "./reads.js";
import { refOf } from "./refs.js";
import { isDeclarationName } from "./syntax.js";

/** The stale reads TypeScript narrows, file by file in program order and
 * by position within a file: a fixed order, so the overlay built from them
 * is the same text every build (#223). */
export function staleNarrowedReads(
  cx: Cx,
  files: readonly ts.SourceFile[],
  verdictOf: (n: ts.Node) => Verdict,
): ts.Node[] {
  const out: ts.Node[] = [];
  for (const sf of files) {
    ts.walkPreorder(sf, (n) => {
      if (isReferenceRead(n) && verdictOf(n) === "stale" && isNarrowedReference(cx, n)) out.push(n);
      return undefined;
    });
  }
  return out;
}

/** A reference read (isReferenceRead) of a reference the analysis models,
 * which TypeScript narrows there. */
export function isNarrowedReference(cx: Cx, n: ts.Node): boolean {
  return isReferenceRead(n) && refOf(cx, n) !== null && !isUnnarrowed(cx, n);
}

/** An identifier, `this.…` / `o.…` member access or element access in a
 * value position: what a narrowed read can be. */
export function isReferenceRead(n: ts.Node): boolean {
  if (ts.isIdentifier(n)) {
    const p = n.parent;
    if (p === undefined || isDeclarationName(n)) return false;
    // `o.name`: the name is the access's, not a read of its own.
    if (ts.isPropertyAccessExpression(p) && p.name === n) return false;
    return isValuePosition(n);
  }
  if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) return isValuePosition(n);
  return false;
}

/** Not inside a type (`typeof x` in a type, a type argument). */
function isValuePosition(n: ts.Node): boolean {
  for (let p = n.parent; p !== undefined; p = p.parent) {
    if (ts.isTypeNode(p)) return false;
    if (ts.isStatement(p) || ts.isSourceFile(p) || ts.isFunctionLike(p)) return true;
  }
  return true;
}
