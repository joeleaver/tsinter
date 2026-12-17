/* Narrowing assert mode (CompileOptions.narrowingAssert; unit N1 of
 * docs/design/narrowing-after-calls.md): every narrowing bridge maybeNarrow
 * builds over a read is marked with the narrowing analysis'
 * (frontend/narrowing) verdict, and the WasmGC emitter checks it exactly at
 * run time. A read proven fresh that is not what the checker narrowed it to
 * stops with SC9003 (a write the analysis missed, or a narrowing that never
 * held); a read called stale stops with SC9004 (the replacement the
 * analysis warned of). So a run tells the two apart, and a wrong value a
 * stale read let through never reaches a later, rightly proven read as an
 * SC9003. One instance per lowering pass; the build reports the emit
 * pass's counts. Off, nothing here runs and the lowering is main's.
 *
 * The reads the analysis does not prove fresh are also the checked
 * residual of unit N2 (narrowing-checked.ts): their uses ask only for what
 * they need, and their stop names the reference. The narrowing overlay
 * (unit N3, CompileOptions.narrowingOverlay) reaches it too, through an
 * instance that does not mark: there a proven read is not checked, and a
 * checked residual's stop is SC1100 (S122), not SC9004. */
import type * as ts from "../ts7/adapter.js";
import type { IrExpr, NarrowingAssertMark } from "../../ir/nodes.js";
import type { NarrowingFacts, Verdict } from "../narrowing/index.js";
import { ExactChecks } from "./narrowing-exact.js";
import type { CheckedReads } from "./narrowing-checked.js";

/** What assert mode saw, counted by source read (a generic body lowered
 * per instance counts once). */
export interface NarrowingAssertStats {
  /** Narrowed reads (downcast / unionNarrow bridges) the analysis proved
   * fresh: SC9003 checks them exactly. Every narrowed read is checked wherever it
   * is emitted; the mode lowers as main does, so a fold main makes from a
   * narrowed type (`h === null` false for an `h` narrowed to a class) drops
   * the read, and its check, as main drops the read. */
  checked: number;
  /** Narrowed reads after a stale read of the same reference (fresh only
   * once N3 re-asks the checker): checked as N2's residual, stopping with
   * SC9004. */
  afterStale: number;
  /** Narrowed reads something may have replaced since: checked as N2's
   * residual, stopping with SC9004. */
  stale: number;
  /** Validated scalar extractions (dynCheck): checked already, not by
   * this mode. */
  validated: number;
  /** Why the analysis gave the whole program up, or null. */
  gaveUp: string | null;
  /** The units the analysis could not follow, with why. */
  unitsGivenUp: readonly string[];
}

type Narrowing = Extract<IrExpr, { kind: "downcast" | "unionNarrow" }>;

export class NarrowingAssert implements CheckedReads {
  private readonly verdicts = new Map<ts.Node, Verdict>();
  private readonly validated = new Set<ts.Node>();
  private readonly raw = new Set<ts.Node>();
  /** The asserted reads' checks. */
  readonly exact: ExactChecks;

  constructor(
    private readonly facts: NarrowingFacts,
    /** Mark each bridge with its verdict (assert mode); off, the bridge is
     * left as built and only the checked residual is checked. */
    private readonly marks = true,
    /** The reads the overlay asserts (N4c). */
    asserted: ReadonlySet<ts.Node> = new Set(),
  ) {
    this.exact = new ExactChecks(asserted);
  }

  /** Assert mode's instance: its bridges carry the verdict. */
  get marksBridges(): boolean {
    return this.marks;
  }

  /** A read the analysis did not prove fresh: N2's checked residual. With
   * the overlay alone (no marks), only a reference read TypeScript narrows
   * is one: a bridge of anything else (`a.value as number`) is main's. A
   * proven read the overlay asserts gets no check here, and so loses its
   * assertion (narrowing-exact.ts). */
  isChecked(node: ts.Node): boolean {
    if (this.facts.verdictOf(node) === "proven") return false;
    return this.marks || this.facts.isNarrowedRead(node);
  }

  /** Is the read at `node` known to have the type the checker gives it: not
   * narrowed, proven fresh, or asserted and so checked exactly (dropped
   * otherwise)? */
  isExact(node: ts.Node): boolean {
    return this.exact.owed(node) || this.facts.verdictOf(node) === "proven" || !this.facts.isNarrowedRead(node);
  }

  /** `f()`, lowering the read at `node` without its narrowing (maybeNarrow
   * asks isRaw): narrowing-checked.ts perArmMember reads every arm. */
  withoutNarrowing<T>(node: ts.Node, f: () => T): T {
    this.raw.add(node);
    try {
      return f();
    } finally {
      this.raw.delete(node);
    }
  }

  isRaw(node: ts.Node): boolean {
    return this.raw.size > 0 && this.raw.has(node);
  }

  /** The bridge `e` over the read at `node`, marked with the analysis'
   * verdict on the read (unmarked when this instance does not mark). */
  mark(node: ts.Node, e: Narrowing): Narrowing {
    const v = this.facts.verdictOf(node);
    this.verdicts.set(node, v);
    if (!this.marks) return e;
    const narrowingAssert: NarrowingAssertMark = v === "proven" ? "fresh" : "stale";
    return { ...e, narrowingAssert };
  }

  /** A validated extraction (dynCheck) over the read at `node`. */
  noteValidated(node: ts.Node): void {
    this.validated.add(node);
  }

  stats(): NarrowingAssertStats {
    const count = (v: Verdict): number => [...this.verdicts.values()].filter((x) => x === v).length;
    return {
      checked: count("proven"),
      afterStale: count("afterStale"),
      stale: count("stale"),
      validated: this.validated.size,
      gaveUp: this.facts.gaveUp,
      unitsGivenUp: this.facts.unitsGivenUp,
    };
  }
}
