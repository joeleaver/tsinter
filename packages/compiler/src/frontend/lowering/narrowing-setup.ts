/* What a build's lowering knows of narrowing after calls
 * (docs/design/narrowing-after-calls.md), decided once per build before any
 * pass constructs:
 *
 *   neither switch  no analysis; the lowering is main's.
 *   narrowingAssert the analysis' facts; every narrowing bridge is marked
 *                   for a run-time check (narrowing-assert.ts, unit N1).
 *   narrowingOverlay the analysis' facts and the overlay (frontend/overlay,
 *                   unit N3): every pass lowers against the overlay's
 *                   answers, and the reads it puts back are the checked
 *                   residual (N2), stopping with SC1100. A proven read is
 *                   not checked.
 *   both            the overlay, with assert mode's marks on top.
 *
 * The overlay is released, and the original program's own declared-surface
 * bridge reinstalled, by dispose — after the last pass. */
import type * as ts from "../ts7/adapter.js";
import { analyzeNarrowing, type NarrowingFacts } from "../narrowing/index.js";
import { buildOverlay, type OverlayStats } from "../overlay/index.js";

export interface NarrowingSetup {
  /** The program every pass lowers: the overlay's translated one, or the
   * original. */
  readonly program: ts.Program;
  /** The analysis' facts, or null when neither switch is on. */
  readonly facts: NarrowingFacts | null;
  /** Mark every bridge for assert mode's check (narrowingAssert). */
  readonly marks: boolean;
  /** narrowingOverlay only: what the overlay did. */
  readonly overlayStats: OverlayStats | undefined;
  dispose(): void;
}

export function setUpNarrowing(program: ts.Program, options: { narrowingAssert?: boolean; narrowingOverlay?: boolean }): NarrowingSetup {
  const assert = options.narrowingAssert === true;
  const overlay = options.narrowingOverlay === true;
  if (!assert && !overlay) return { program, facts: null, marks: false, overlayStats: undefined, dispose: () => {} };
  const facts = analyzeNarrowing(program.getTypeChecker(), program.getSourceFiles());
  if (!overlay) return { program, facts, marks: true, overlayStats: undefined, dispose: () => {} };
  const built = buildOverlay(program, facts);
  const o = built.overlay;
  return {
    program: o === null ? program : o.program,
    facts,
    marks: assert,
    overlayStats: built.stats,
    dispose: () => o?.dispose(),
  };
}
