/* Narrowing assert mode (CompileOptions.narrowingAssert; unit N1 of
 * docs/design/narrowing-after-calls.md): every narrowing bridge maybeNarrow
 * builds over a read the narrowing analysis (frontend/narrowing) proves
 * fresh is marked `assertFresh`, and the WasmGC emitter checks it exactly
 * at run time: SC9003 when the read is not what the checker narrowed it
 * to (a write the analysis missed, or a narrowing that never held). One
 * instance per lowering pass; the build reports the emit pass's counts.
 * Off, nothing here runs and the lowering is main's. */
import type * as ts from "../ts7/adapter.js";
import type { IrExpr } from "../../ir/nodes.js";
import type { NarrowingFacts, Verdict } from "../narrowing/index.js";

/** What assert mode saw, counted by source read (a generic body lowered
 * per instance counts once). */
export interface NarrowingAssertStats {
  /** Narrowed reads (downcast / unionNarrow bridges) the analysis proved
   * fresh: each is checked at run time. */
  checked: number;
  /** Narrowed reads after a stale read of the same reference, not checked
   * (fresh only once N3 re-asks the checker). */
  afterStale: number;
  /** Narrowed reads something may have replaced since, not checked. */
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

  /** The bridge `e` over the read at `node`, checked if the analysis
   * proved the read fresh. */
  mark(node: ts.Node, e: Narrowing): Narrowing {
    const v = this.facts.verdictOf(node);
    this.verdicts.set(node, v);
    return v === "proven" ? { ...e, assertFresh: true } : e;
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
