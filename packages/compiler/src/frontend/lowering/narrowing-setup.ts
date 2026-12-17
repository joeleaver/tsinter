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
 * typing refuses, lowerToIr asks `changeFor` which widened reads to put
 * back (or which lost ones to assert), and sets up again with that
 * (`next`), reusing the analysis' facts. So it does when the lowering built
 * no exact check for an asserted read (N4c, narrowing-exact.ts): that
 * assertion is dropped. */
import type * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { locOf7 } from "../program/module-forms.js";
import { analyzeNarrowing, type NarrowingFacts } from "../narrowing/index.js";
import type { IrModule } from "../../ir/nodes.js";
import { buildOverlay, type OverlayStats } from "../overlay/index.js";
import { putBackForRefusals, type Change } from "../overlay/put-back.js";
import type { NarrowingAssert } from "./narrowing-assert.js";
import { uncheckedAssertions } from "./narrowing-exact.js";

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
  /** narrowingOverlay only: the overlay could not be made, and the build is
   * refused with this (nothing is to be lowered). */
  readonly refusal?: ScrDiagnostic;
  /** The reads the overlay asserts, each owed an exact check. */
  readonly asserted: ReadonlySet<ts.Node>;
  /** The asserted reads the passes so far asked about whose exact check
   * `module`, lowered with `checks`, does not have. */
  unchecked(module: IrModule, checks: NarrowingAssert | null): ts.Node[];
  /** The change for the lowering's `refusals` (null when nothing is
   * widened: the lowering's answer is final). */
  changeFor(refusals: readonly { readonly loc: { readonly file: string; readonly start: number } }[]): Change | null;
  /** The set-up again, with `change` made as well; call after dispose. */
  next(change: Change): NarrowingSetup;
  dispose(): void;
}

type Switches = { narrowingAssert?: boolean; narrowingOverlay?: boolean };

export function setUpNarrowing(program: ts.Program, options: Switches): NarrowingSetup {
  const assert = options.narrowingAssert === true;
  const overlay = options.narrowingOverlay === true;
  const plain = { program, overlayStats: undefined, asserted: new Set<ts.Node>(), unchecked: () => [], changeFor: () => null, next: () => setUpNarrowing(program, options), dispose: () => {} };
  if (!assert && !overlay) return { ...plain, facts: null, marks: false };
  const facts = analyzeNarrowing(program.getTypeChecker(), program.getSourceFiles());
  if (!overlay) return { ...plain, facts, marks: true };
  return withOverlay(program, facts, assert, { back: [], assert: [], drop: [] });
}

/** The refusal where the overlay's text does not parse as the original's. */
function misplaced(at: ts.Node): ScrDiagnostic {
  return unsupportedDiag("SC1090", locOf7(at), "checking a narrowed variable again, after a call that may have replaced it, in this statement", "read the variable into a new 'const' after the call, in a statement of its own");
}

function withOverlay(program: ts.Program, facts: NarrowingFacts, assert: boolean, made: Change): NarrowingSetup {
  const built = buildOverlay(program, facts, made);
  const o = built.overlay;
  return {
    program: o === null ? program : o.program,
    facts,
    marks: assert,
    overlayStats: built.stats,
    ...(built.misplaced === undefined ? {} : { refusal: misplaced(built.misplaced) }),
    asserted: o?.asserted ?? new Set(),
    unchecked: (module, checks) => (o === null ? [] : uncheckedAssertions(o.asserted, o.askedAssertions, checks, module)),
    changeFor: (refusals) => (o === null || refusals.length === 0 ? null : putBackForRefusals(refusals, program, o.reads, program.getTypeChecker())),
    next: (c) => withOverlay(program, facts, assert, { back: [...made.back, ...c.back], assert: [...made.assert, ...c.assert], drop: [...made.drop, ...c.drop] }),
    dispose: () => o?.dispose(),
  };
}
