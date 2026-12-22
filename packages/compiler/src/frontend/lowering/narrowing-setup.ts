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
 * bridge reinstalled, by dispose — after the last pass.
 *
 * Put-back by the lowering (unit N4): when the lowering of the overlay's
 * typing refuses, lowerToIr asks `putBackFor` which widened reads to put
 * back, and sets up again with them kept narrowed (`next`), reusing the
 * analysis' facts. */
import type * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { locOf7 } from "../program/module-forms.js";
import { analyzeNarrowing, type NarrowingFacts } from "../narrowing/index.js";
import { buildOverlay, type OverlayStats } from "../overlay/index.js";
import type { ListsByFile } from "../overlay/lists.js";
import { addPutBack, type PutBack } from "../overlay/put-back.js";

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
  /** The reads whose whole narrowed type is checked (narrowing-owed.ts). */
  readonly owed: ReadonlySet<ts.Node>;
  /** The widened reads to put back for the lowering's `refusals` (empty
   * when nothing is widened: the lowering's answer is final). */
  putBackFor(refusals: readonly { readonly loc: { readonly file: string; readonly start: number } }[]): PutBack;
  /** The set-up again, with `reads` (from putBackFor) put back as well;
   * call after dispose. */
  next(reads: PutBack): NarrowingSetup;
  dispose(): void;
}

type Switches = { narrowingAssert?: boolean; narrowingOverlay?: boolean };

export function setUpNarrowing(program: ts.Program, options: Switches, lists: ListsByFile = new Map()): NarrowingSetup {
  const assert = options.narrowingAssert === true;
  const overlay = options.narrowingOverlay === true;
  const none = (): PutBack => new Map();
  if (!assert && !overlay) {
    return { program, facts: null, marks: false, overlayStats: undefined, owed: new Set(), putBackFor: none, next: () => setUpNarrowing(program, options, lists), dispose: () => {} };
  }
  const facts = analyzeNarrowing(program.getTypeChecker(), program.getSourceFiles());
  if (!overlay) return { program, facts, marks: true, overlayStats: undefined, owed: new Set(), putBackFor: none, next: () => setUpNarrowing(program, options, lists), dispose: () => {} };
  return withOverlay(program, facts, assert, new Map(), lists);
}

/** The refusal of a read whose narrowing has to be checked and cannot be
 * (narrowing-owed.ts). */
export function uncheckedRead(at: ts.Node): ScrDiagnostic {
  return unsupportedDiag("SC1090", locOf7(at), "checking a narrowed variable again, after a call that may have replaced it, in this statement", "read the variable into a new 'const' after the call, in a statement of its own");
}

function withOverlay(program: ts.Program, facts: NarrowingFacts, assert: boolean, kept: PutBack, lists: ListsByFile): NarrowingSetup {
  const built = buildOverlay(program, facts, kept, lists);
  const o = built.overlay;
  return {
    program: o === null ? program : o.program,
    facts,
    marks: assert,
    overlayStats: built.stats,
    owed: built.owed,
    putBackFor: (refusals) => (o === null || refusals.length === 0 ? new Map() : o.putBackFor(refusals)),
    next: (reads) => {
      const all = new Map(kept);
      addPutBack(all, reads);
      return withOverlay(program, facts, assert, all, lists);
    },
    dispose: () => o?.dispose(),
  };
}
