/* The runtime-fence ledger, and the coverage accounting over it: which
 * counted statement a fence belongs to.
 *
 * A rejection can defer BELOW its statement (an object member, a lambda
 * body, a stub touch) and the statement around it lowers. Such a statement
 * still carries a construct with no lowering, so coverage counts it as
 * failed, never as static or island (GH #266).
 *
 * A rejection belongs to the INNERMOST counted statement whose source range
 * contains it: an outer statement never counts one an inner statement
 * answers for, nor one recorded by a function lowered on demand from here
 * but written elsewhere. One that arrives after its statement closed (an
 * inferred return settled once the body is done) still counts there.
 *
 * Not every rejected construct sits in a counted statement: a class or
 * function declaration (its parameters, its computed names) is never one.
 * And one can arrive BEFORE its statement opens: a generic const arrow a
 * function declaration instantiates, whose own statement then lowers clean.
 * A rejection no failed statement answers for is reported with the unreached
 * ones (uncountedRejections), so no report is "fully static" over it.
 *
 * What "fully static" does NOT promise: a "ladder" or "pass" entry never
 * counts, so a program with no other fence reports fully static and can
 * still stop when it runs: a call with VALID arguments at its ladder's fence
 * (GH #290), a site a sharing judge refused at that site (SEMANTICS.md S115,
 * S125). The report lists both under "deferred to runtime". */
import type { ScrDiagnostic } from "../../diagnostics/diagnostic.js";
import { locOf } from "../program.js";
import type * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";

/** What a ledger entry is. Every recording site chooses:
 * - "statement": the rejection that failed the statement being lowered.
 *   Its lowering counts that statement itself; the capture can also hold a
 *   declaration's collection failure from elsewhere, which counts nobody.
 * - "rejected": a construct with no lowering, deferred to a fence BELOW its statement.
 *   The statement that holds it counts as failed.
 * - "ladder": the last step of a validation ladder. The call lowered, checks
 *   its arguments in Node's order and throws Node's own errors; only a call
 *   that passes them all stops at the fence. Uncounted.
 * - "collection": a declaration's own collection failure, not a blocker of
 *   the statement being lowered, which lowers and runs like Node. It counts
 *   nobody. A counted statement that declares it fails in its own turn;
 *   where none does, uncountedRejections reports the declaration. No known
 *   program reaches the two module-global sites (lower-modules.ts
 *   deferJsCollectionDiags); the same rule holds for whatever they record.
 * - "pass": a whole-module pass's verdict on a site that lowered (the
 *   sharing judges, SEMANTICS.md S115/S125), made after every statement was
 *   counted. Uncounted, so "fully static" can still contain an S115 or S125
 *   run-time stop. An S125 verdict counts the same either way (a run-time
 *   stop and a build diagnostic both leave 0 failed); no program that gives
 *   S115's build diagnostic was found to compare its run-time stop with. */
export type FenceKind = "statement" | "rejected" | "ladder" | "collection" | "pass";

/** One statement (or field initializer, or super() call) being counted. */
interface CountedStmt {
  file: string;
  start: number;
  end: number;
  /** False while statistics are suppressed (a re-lowered copy). */
  counts: boolean;
  fences: Set<ScrDiagnostic>;
  outcome: "open" | "failed" | "island" | "static";
}

export class FenceLedger {
  private entries: ScrDiagnostic[] = [];
  /** What uncountedRejections asks about. */
  private readonly rejections = new Map<ScrDiagnostic, "construct" | "declaration">();
  private readonly open: CountedStmt[] = [];
  private readonly closed = new Map<string, CountedStmt[]>();

  constructor(private readonly L: Pick<Lowerer, "stats" | "statsByFile" | "bumpFileStat" | "suppressStats">) {}

  get length(): number {
    return this.entries.length;
  }

  all(): ScrDiagnostic[] {
    return this.entries;
  }

  since(mark: number): ScrDiagnostic[] {
    return this.entries.slice(mark);
  }

  record(kind: FenceKind, ...fences: ScrDiagnostic[]): void {
    this.entries.push(...fences);
    // A declaration's failure flushes once and is never recorded again.
    if (kind === "collection") for (const d of fences) this.rejections.set(d, "declaration");
    if (kind !== "rejected") return;
    for (const d of fences) {
      if (!this.rejections.has(d)) this.rejections.set(d, "construct");
      const owner = this.ownerOf(d);
      if (owner === null) continue;
      owner.fences.add(d);
      if (owner.outcome === "island" || owner.outcome === "static") this.failLate(owner);
    }
  }

  /** Takes `dropped` back out (a held probe nothing used): a construct is
   * met again if it lowers again, a declaration's failure is not. */
  remove(dropped: readonly ScrDiagnostic[]): void {
    const drop = new Set(dropped);
    this.entries = this.entries.filter((d) => !drop.has(d));
    for (const s of this.open) for (const d of drop) s.fences.delete(d);
    for (const d of drop) if (this.rejections.get(d) === "construct") this.rejections.delete(d);
  }

  /** Starts counting `node`: one more statement in the total. Every begin
   * needs its `finish`, however the lowering ends. */
  begin(node: ts.Node, counts: boolean): CountedStmt {
    const s: CountedStmt = { file: locOf(node).file, start: node.pos, end: node.end, counts, fences: new Set(), outcome: "open" };
    if (counts) {
      this.L.stats.statementsTotal++;
      this.L.bumpFileStat(s.file, "total");
    }
    this.open.push(s);
    return s;
  }

  /** Counts the statement's outcome: failed when it poisoned or holds a
   * rejection deferred below it, else what it lowered to. */
  finish(s: CountedStmt, lowered: "failed" | "island" | "static"): void {
    this.open.splice(this.open.lastIndexOf(s), 1);
    s.outcome = s.fences.size > 0 ? "failed" : lowered;
    if (!s.counts) return;
    if (s.outcome === "failed") {
      this.L.stats.statementsFailed++;
      this.L.bumpFileStat(s.file, "failed");
    } else if (s.outcome === "island") {
      this.L.stats.statementsIsland++;
      this.L.bumpFileStat(s.file, "island");
    }
    let list = this.closed.get(s.file);
    if (list === undefined) this.closed.set(s.file, (list = []));
    list.push(s);
  }

  /** The rejections of one analysis (the emit pass and the unreached
   * remainder) nothing else shows: not in `reported`, and the innermost
   * counted statement that contains the construct, if there is one, did not
   * fail. Asked once every statement is counted. */
  static uncountedRejections(ledgers: readonly FenceLedger[], reported: readonly ScrDiagnostic[]): ScrDiagnostic[] {
    const key = (d: ScrDiagnostic): string => `${d.loc.file}:${d.loc.start}:${d.code}:${d.message}`;
    const seen = new Set(reported.map(key));
    const out: ScrDiagnostic[] = [];
    for (const d of ledgers.flatMap((l) => [...l.rejections.keys()])) {
      const around = ledgers
        .flatMap((l) => l.closed.get(d.loc.file) ?? [])
        .filter((s) => s.start <= d.loc.start && d.loc.start < s.end);
      const width = Math.min(...around.map((s) => s.end - s.start));
      if (around.some((s) => s.end - s.start === width && s.outcome === "failed")) continue;
      if (seen.has(key(d))) continue; // both passes can meet one declaration
      seen.add(key(d));
      out.push(d);
    }
    return out;
  }

  private ownerOf(d: ScrDiagnostic): CountedStmt | null {
    // Innermost open first: a closed statement of the same range (an
    // earlier lowering of it) never takes its place.
    const closed = this.L.suppressStats ? [] : (this.closed.get(d.loc.file) ?? []);
    let owner: CountedStmt | null = null;
    for (const s of [...this.open].reverse().concat(closed)) {
      if (s.file !== d.loc.file || d.loc.start < s.start || d.loc.start >= s.end) continue;
      if (owner === null || s.end - s.start < owner.end - owner.start) owner = s;
    }
    return owner;
  }

  private failLate(s: CountedStmt): void {
    if (s.outcome === "island") {
      this.L.stats.statementsIsland--;
      const byFile = this.L.statsByFile.get(s.file);
      if (byFile !== undefined && byFile.island > 0) byFile.island--;
    }
    s.outcome = "failed";
    this.L.stats.statementsFailed++;
    this.L.bumpFileStat(s.file, "failed");
  }
}
