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
 * And a statement can fail only in a re-lowered copy that does not count (a
 * second generic instance, a mixin's second application, a speculative
 * binding's dynamic arm). A rejection no failed statement answers for is
 * reported with the unreached ones (uncountedRejections), so no report is
 * "fully static" over it. What a failed lowering recorded inside itself is
 * not: one fence stands for all of it, and answers (discardNode). What an
 * instance lowered along the way recorded stays (keepSince).
 *
 * What "fully static" (or "builds with --dynamic") does NOT promise. Of the
 * ledger: a "ladder" or "pass" entry never counts, so a program with no other
 * fence reports fully static and can still stop when it runs: a call with
 * VALID arguments at its ladder's fence (GH #290), a site a sharing judge
 * refused at that site (SEMANTICS.md S115, S125). The report lists both under
 * "deferred to runtime". Outside it, with nothing in the report:
 * - A class EXPRESSION's method that nothing calls is not analyzed (GH #294).
 * - A statement that fails in an npm-static function's copy lowered under a
 *   probe is missing from the build, and from the report (GH #298).
 * - Some run-time stops are never recorded (GH #295, which surveys them).
 *   Some are rejections chosen at compile time (localeCompare with options
 *   on a dynamic string, "toString" in a record, null under a `!`,
 *   import.meta.resolve, a Date value). More depend on a run-time value (an
 *   array that may hold holes, a cast checked when it runs: SC1100).
 * A failed count can also be too high: a statement a probe lowers again
 * counts once per copy (GH #296). */
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { locOf } from "../program.js";
import type * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";

/** What a ledger entry is. Every recording site chooses:
 * - "statement": the rejection that failed the statement being lowered.
 *   Its lowering counts that statement itself, and where that copy does not
 *   count and the counted one did not fail, uncountedRejections reports it.
 *   The capture can also hold a declaration's collection failure from
 *   elsewhere, which counts nobody.
 * - "rejected": a construct with no lowering, deferred to a fence BELOW its statement.
 *   The statement that holds it counts as failed.
 * - "ladder": the last step of a validation ladder. The call lowered, checks
 *   its arguments in Node's order and throws Node's own errors; only a call
 *   that passes them all stops at the fence. Uncounted. An ambient global
 *   use with no checked crossing (ambient-globals.ts guardAmbientThrow) is
 *   the same shape: it throws Node's ReferenceError while the global object
 *   lacks the name, and only a use that finds it defined stops.
 * - "collection": a declaration's own collection failure, not a blocker of
 *   the statement being lowered, which lowers and runs like Node. It counts
 *   nobody. A counted statement that declares it fails in its own turn;
 *   where none does, uncountedRejections reports the declaration. No known
 *   program reaches the two module-global sites (modules/var-globals.ts
 *   deferJsCollectionDiags); the same rule holds for whatever they record.
 * - "pass": a whole-module pass's verdict on a site that lowered (the
 *   sharing judges, SEMANTICS.md S115/S125), made after every statement was
 *   counted. Uncounted, so "fully static" can still contain an S115 or S125
 *   run-time stop. An S125 verdict counts the same either way (a run-time
 *   stop and a build diagnostic both leave 0 failed); no program that gives
 *   S115's build diagnostic was found to compare its run-time stop with. */
export type FenceKind = "statement" | "rejected" | "ladder" | "collection" | "pass";

interface Range {
  file: string;
  start: number;
  end: number;
}

/** One statement (or field initializer, or super() call) being counted. */
interface CountedStmt extends Range {
  /** False while statistics are suppressed (a re-lowered copy). */
  counts: boolean;
  fences: Set<ScrDiagnostic>;
  /** The ledger's length when it opened. */
  mark: number;
  outcome: "open" | "failed" | "island" | "static";
}

interface Rejection {
  /** A declaration's own failure: it flushes once, so a dropped probe that
   * met it keeps it. */
  declaration: boolean;
  /** The uncounted copy of a statement this rejection failed. */
  copy?: CountedStmt;
  /** In a function emitted whatever becomes of the lowering that met it. */
  kept?: boolean;
}

const holds = (s: Range, d: ScrDiagnostic): boolean =>
  s.file === d.loc.file && s.start <= d.loc.start && d.loc.start < s.end;

export class FenceLedger {
  private entries: ScrDiagnostic[] = [];
  /** What uncountedRejections asks about. */
  private readonly rejections = new Map<ScrDiagnostic, Rejection>();
  private readonly open: CountedStmt[] = [];
  private readonly closed = new Map<string, CountedStmt[]>();
  /** The counted statements in the order they closed. */
  private readonly finished: CountedStmt[] = [];

  constructor(private readonly L: Pick<Lowerer, "stats" | "statsByFile" | "bumpFileStat" | "suppressStats">) {}

  get length(): number {
    return this.entries.length;
  }

  get countedLength(): number {
    return this.finished.length;
  }

  all(): ScrDiagnostic[] {
    return this.entries;
  }

  since(mark: number): ScrDiagnostic[] {
    return this.entries.slice(mark);
  }

  record(kind: FenceKind, ...fences: ScrDiagnostic[]): void {
    this.entries.push(...fences);
    if (kind === "collection") for (const d of fences) this.rejections.set(d, { declaration: true });
    if (kind === "statement") {
      // Recorded by the statement's own lowering: it is the innermost open.
      const copy = this.open.at(-1);
      if (copy !== undefined && !copy.counts) {
        for (const d of fences) this.rejections.set(d, { declaration: !holds(copy, d), copy });
      }
    }
    if (kind !== "rejected") return;
    for (const d of fences) {
      if (!this.rejections.has(d)) this.rejections.set(d, { declaration: false });
      const owner = this.ownerOf(d);
      if (owner === null) continue;
      owner.fences.add(d);
      if (owner.outcome === "island" || owner.outcome === "static") this.failLate(owner);
    }
  }

  /** `kind` for a failure that captured no diagnostic of its own: the fence
   * it becomes stops the run all the same. A counted statement's own failure
   * counts without an entry. */
  recordUnexplained(kind: "statement" | "rejected", at: ts.Node, feature: string): void {
    if (kind === "statement" && this.open.at(-1)?.counts !== false) return;
    this.record(kind, unsupportedDiag("SC1090", locOf(at), feature));
  }

  /** Takes `dropped` back out (a held probe nothing used): a construct is
   * met again if it lowers again, a declaration's failure is not. */
  remove(dropped: readonly ScrDiagnostic[]): void {
    const drop = new Set(dropped);
    this.entries = this.entries.filter((d) => !drop.has(d));
    for (const s of this.open) for (const d of drop) s.fences.delete(d);
    for (const d of drop) if (FenceLedger.goesWithItsLowering(this.rejections.get(d))) this.rejections.delete(d);
  }

  /** The source `range` lowers again from `mark` on: what its statements
   * counted and recorded since goes. An instance's record stays (keepSince),
   * and so does a declaration's failure. */
  takeBack(mark: { fences: number; counted: number }, range: Range): void {
    for (const s of this.finished.splice(mark.counted)) {
      if (s.file !== range.file || s.start < range.start || s.end > range.end) {
        this.finished.push(s);
        continue;
      }
      const list = this.closed.get(s.file)!;
      list.splice(list.lastIndexOf(s), 1);
      this.L.stats.statementsTotal--;
      const byFile = this.L.statsByFile.get(s.file);
      if (byFile !== undefined) byFile.total--;
      if (s.outcome === "failed") {
        this.L.stats.statementsFailed--;
        if (byFile !== undefined) byFile.failed--;
      } else if (s.outcome === "island") {
        this.L.stats.statementsIsland--;
        if (byFile !== undefined) byFile.island--;
      }
    }
    this.remove(this.entries.slice(mark.fences).filter((d) => {
      const r = this.rejections.get(d);
      return holds(range, d) && (r === undefined || FenceLedger.goesWithItsLowering(r));
    }));
  }

  /** Starts counting `node`: one more statement in the total. Every begin
   * needs its `finish`, however the lowering ends. */
  begin(node: ts.Node, counts: boolean): CountedStmt {
    const s: CountedStmt = { file: locOf(node).file, start: node.pos, end: node.end, counts, fences: new Set(), mark: this.entries.length, outcome: "open" };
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
    if (lowered === "failed") this.discard(s, s.mark, s);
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
    this.finished.push(s);
  }

  /** The rejections of one analysis (the emit pass and the unreached
   * remainder) nothing else shows: not in `reported`, and no failed counted
   * statement answers for it. For one that failed an uncounted copy, that is
   * the counted copy of the same statement; for any other, the innermost
   * counted statement that contains the construct, if there is one. Asked
   * once every statement is counted. */
  static uncountedRejections(ledgers: readonly FenceLedger[], reported: readonly ScrDiagnostic[]): ScrDiagnostic[] {
    const key = (d: ScrDiagnostic): string => `${d.loc.file}:${d.loc.start}:${d.code}:${d.message}`;
    const seen = new Set(reported.map(key));
    const out: ScrDiagnostic[] = [];
    const counted = (file: string): CountedStmt[] => ledgers.flatMap((l) => l.closed.get(file) ?? []);
    for (const [d, { copy }] of ledgers.flatMap((l) => [...l.rejections])) {
      let answer: CountedStmt[];
      if (copy !== undefined) {
        answer = counted(copy.file).filter((s) => s.start === copy.start && s.end === copy.end);
      } else {
        const around = counted(d.loc.file).filter((s) => holds(s, d));
        const width = Math.min(...around.map((s) => s.end - s.start));
        answer = around.filter((s) => s.end - s.start === width);
      }
      if (answer.some((s) => s.outcome === "failed")) continue;
      if (seen.has(key(d))) continue; // both passes can meet one declaration
      seen.add(key(d));
      out.push(d);
    }
    return out;
  }

  /** An instance lowered since `mark`, in the middle of another lowering, is
   * in the program whether or not that one is thrown away: it lowers once,
   * and the next call of the same types reuses it. */
  keepSince(mark: number): void {
    for (const d of this.entries.slice(mark)) {
      const r = this.rejections.get(d);
      if (r !== undefined) r.kept = true;
    }
  }

  /** The lowering of `node` was thrown away and one fence stands for it all
   * (a lambda, a function, a member). `mark` is the ledger's length when the
   * lowering started: by default, the innermost open statement's. */
  discardNode(node: ts.Node, mark: number = this.open.at(-1)?.mark ?? 0): void {
    this.discard({ file: locOf(node).file, start: node.pos, end: node.end }, mark);
  }

  /** What a lowering that failed as a whole recorded inside its own source
   * is in no build: the failure itself answers for it. */
  private discard(range: Range, mark: number, failed?: CountedStmt): void {
    for (const d of this.entries.slice(mark)) {
      const r = this.rejections.get(d);
      if (!FenceLedger.goesWithItsLowering(r) || !holds(range, d)) continue;
      if (failed === undefined || r?.copy !== failed) this.rejections.delete(d);
    }
  }

  private static goesWithItsLowering(r: Rejection | undefined): boolean {
    return r !== undefined && !r.declaration && r.kept !== true;
  }

  private ownerOf(d: ScrDiagnostic): CountedStmt | null {
    // Innermost open first: a closed statement of the same range (an
    // earlier lowering of it) never takes its place.
    const closed = this.L.suppressStats ? [] : (this.closed.get(d.loc.file) ?? []);
    let owner: CountedStmt | null = null;
    for (const s of [...this.open].reverse().concat(closed)) {
      if (!holds(s, d)) continue;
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
