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
 * pass's counts. Off, nothing here runs and the lowering is main's. */
import type * as ts from "../ts7/adapter.js";
import type { IrExpr, NarrowingAssertMark } from "../../ir/nodes.js";
import type { NarrowingFacts, Verdict } from "../narrowing/index.js";

/** What assert mode saw, counted by source read (a generic body lowered
 * per instance counts once). */
export interface NarrowingAssertStats {
  /** Narrowed reads (downcast / unionNarrow bridges) the analysis proved
   * fresh: SC9003 checks them. Every narrowed read is checked wherever it
   * is emitted; the mode lowers as main does, so a fold main makes from a
   * narrowed type (`h === null` false for an `h` narrowed to a class) drops
   * the read, and its check, as main drops the read. */
  checked: number;
  /** Narrowed reads after a stale read of the same reference (fresh only
   * once N3 re-asks the checker): SC9004 checks them. */
  afterStale: number;
  /** Narrowed reads something may have replaced since: SC9004 checks
   * them. */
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

export class NarrowingAssert {
  private readonly verdicts = new Map<ts.Node, Verdict>();
  private readonly validated = new Set<ts.Node>();

  constructor(private readonly facts: NarrowingFacts) {}

  /** The bridge `e` over the read at `node`, marked with the analysis'
   * verdict on the read. */
  mark(node: ts.Node, e: Narrowing): Narrowing {
    const v = this.facts.verdictOf(node);
    this.verdicts.set(node, v);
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
