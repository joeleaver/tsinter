/* The promise runtime the resumable lowering (statemachine.ts) suspends
 * over: one promise struct, one waiter node, one microtask queue, one
 * ledger of maybe-unhandled rejections, and the drain loop `_start` runs
 * after the entry returns. Emitted lazily, like every other helper family
 * here — a module with no promise in it gets none of this.
 *
 * ONE PROMISE TYPE. Every promise in a module shares `promT` regardless of
 * its inner type, exactly as every union value shares the union base: the
 * payload rides a (kind, f64, ref) triple with the EXCEPTION CELL's
 * encoding (the emitter owns those tags and passes them in), so a
 * fulfilment and a rejection are the same three slots and the awaiting
 * side reads back by its own static type. That is what makes
 * `mapType(promise) → promT` total, and it is why the waiter queue can be
 * one list rather than one per instantiation.
 *
 * EVERY AWAIT SPENDS A TURN. subscribe on an ALREADY-SETTLED promise does
 * not resume inline — it pushes the waiter straight onto the microtask
 * queue, so `await settled` costs exactly one turn, which is what V8 does
 * (post-await-optimization) and therefore what interleaving observes.
 * There is deliberately no settled fast path.
 *
 * NO ADOPTION. Settling with a promise payload would have to subscribe to
 * it and cost two further turns (the spec's thenable job pair); this tier
 * refuses those programs up front (`fn:async:nested-promise`,
 * `expr:newPromise:adopt`) rather than approximate them.
 *
 * THE LEDGER AND THE REPORT. A rejected promise joins an intrusive
 * singly-linked ledger; observing it (an await that re-throws, or a
 * subscribe that lands on it) sets `observed`. When the queue is empty and
 * `_start` is done, the report walks the ledger for the FIRST unobserved
 * rejection — the former C runtime's shape, prints once — writes Node's
 * "Unhandled promise rejection: <reason>" to stderr, and TRAPS: the trap
 * is this tier's exit-1 channel (SEMANTICS.md S007, S010).
 *
 * THE MODULE ROOT IS ITS OWN CHANNEL. A top-level-await program's entry
 * promise belongs to the loader, so it is marked observed at birth and the
 * ledger walk never answers for it. Its rejection is instead decided by
 * the emitter's checkpoint, which calls `rootReport` — the SAME rendered
 * line, the same trap — and thereby stops the event loop before any later
 * timer runs, exactly where scr_loop_run breaks on a rejected root. */
import type { ByteWriter } from "./bytes.js";
import { Code } from "./code.js";
import { F64, I32, ModuleBuilder, type FieldType, type ValType } from "./module.js";
import type { PromiseDeps } from "./promisesb/deps.js";
import {
  PROM_REPORTED_UNHANDLED,
} from "./promisesb/fields.js";
import { installPart } from "../../partial-class/install-part.js";
import { promiseWaitersPart } from "./promisesb/waiters.js";
import { promiseHandledPart } from "./promisesb/handled.js";
import { promiseSettlePart } from "./promisesb/settle.js";
import { promiseReportPart } from "./promisesb/report.js";

export class PromiseBuilder {
  readonly fns = new Map<string, number>();
  promTField: number | null = null;
  /** promT's field list, kept so `appendDynPromFields` can extend the
   * one type entry before the module is serialized (the struct is only
   * ever built by `mint`'s struct.new_default, so appending is
   * representation-safe). */
  promTFields: FieldType[] | null = null;
  dynPromFieldsAppended = false;
  waiterTField: number | null = null;
  allStateField: number | null = null;
  allEntryField: number | null = null;
  raceEntryField: number | null = null;
  queue: { head: number; tail: number } | null = null;
  ledger: { head: number; tail: number } | null = null;
  ledgerGeneration: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    /** The UTF-16 string array type — a STR payload's shape. */
    readonly strType: number,
    readonly deps: PromiseDeps,
  ) {}

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** The waiter node: (resume closure, its frame, next). Interned before
   * promT because promT's list heads name it. */
  get waiterT(): number {
    if (this.waiterTField === null) {
      const clos: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frame: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const als = this.alsG() !== null;
      this.waiterTField = this.mb.selfStructType("%w.waiter", (self) => [
        { storage: clos, mutable: true },
        { storage: frame, mutable: true },
        { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true },
        ...(als ? [{ storage: this.deps.anyRef, mutable: false }] : []),
      ]);
    }
    return this.waiterTField;
  }

  /** The one promise struct (see the header). */
  get promT(): number {
    if (this.promTField === null) {
      const waiter: ValType = { kind: "ref", nullable: true, typeIndex: this.waiterT };
      const anyRef = this.deps.anyRef;
      this.promTField = this.mb.selfStructType("%w.promise", (self) => {
        const fields: FieldType[] = [
          { storage: I32, mutable: true },
          { storage: I32, mutable: true },
          { storage: F64, mutable: true },
          { storage: anyRef, mutable: true },
          { storage: waiter, mutable: true },
          { storage: waiter, mutable: true },
          { storage: I32, mutable: true },
          { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true },
          { storage: I32, mutable: true }, // PROM_PRE (8)
          { storage: I32, mutable: true }, // PROM_REPORTED_UNHANDLED (9), P1-R3
        ];
        this.promTFields = fields;
        return fields;
      });
    }
    return this.promTField;
  }

  promRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.promT };
  }

  /** Append PROM_DYNVIEW and PROM_CONV (see their constants). Called at
   * most once, by the emitter's deferred finalization, only in a module
   * that needs them. */
  appendDynPromFields(): void {
    if (this.dynPromFieldsAppended) return;
    void this.promT;
    const fields = this.promTFields;
    if (fields === null || fields.length !== PROM_REPORTED_UNHANDLED + 1) {
      throw new Error("appendDynPromFields: promise struct fields are not in their expected shape");
    }
    fields.push({ storage: this.deps.anyRef, mutable: true }); // PROM_DYNVIEW (10)
    fields.push({ storage: I32, mutable: true }); // PROM_CONV (11)
    this.dynPromFieldsAppended = true;
  }

  /** The ALS frame global (see PromiseDeps.alsCtx), or null. */
  alsG(): number | null {
    return this.deps.alsCtx?.() ?? null;
  }

  /** A waiter's struct.new tail: the frame current now (ALS modules). */
  pushWaiterCtx(c: Code): void {
    const g = this.alsG();
    if (g !== null) c.globalGet(g);
  }

  waiterRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.waiterT };
  }

  nullWaiter(c: Code): void {
    c.refNull(this.waiterT);
  }

  /** The microtask queue: one FIFO of waiter nodes, module-global. */
  q(): { head: number; tail: number } {
    if (this.queue === null) {
      const t = this.waiterRef();
      const init = (w: ByteWriter): void => {
        w.u8(0xd0);
        w.sleb(this.waiterT);
      };
      this.queue = { head: this.mb.addGlobal(t, true, init), tail: this.mb.addGlobal(t, true, init) };
    }
    return this.queue;
  }

  /** The maybe-unhandled ledger: rejections in rejection order. */
  led(): { head: number; tail: number } {
    if (this.ledger === null) {
      const t = this.promRef();
      const init = (w: ByteWriter): void => {
        w.u8(0xd0);
        w.sleb(this.promT);
      };
      this.ledger = { head: this.mb.addGlobal(t, true, init), tail: this.mb.addGlobal(t, true, init) };
    }
    return this.ledger;
  }

  /** Board #139 (INC-26 B1, design-139-v2 §B): a counter incremented every
   * time a promise joins the maybe-unhandled ledger (settle()'s rejection
   * branch, the ledger's ONE insertion site) — term (ii) of Node's fixed-
   * point loop condition (processPromiseRejections() returning true
   * because NEW unobserved rejections arrived during the pass, not
   * because it dispatched one; nexttick.ts's header carries the full
   * verbatim expression). Read before/after reportInvoked()'s walk.
   * MEASURED (this pass): redundant with term (i) for every row this
   * design covers — the ledger is append-only at the tail and
   * reportInvoked()'s walk re-starts from the head and runs to null on
   * every call, so any append during the pass is reached in that SAME
   * pass no matter where the walk currently sits (N-3) — built anyway,
   * per Node's own literal return expression, as defense-in-depth; no
   * row in this pass's battery observes term (ii) in isolation (N-4). */
  ledgerGenerationGlobal(): number {
    if (this.ledgerGeneration === null) {
      this.ledgerGeneration = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41); // i32.const 0
        w.sleb(0);
      });
    }
    return this.ledgerGeneration;
  }

  /* ── the rejectionHandled FIFO (RULING P1-R5) ───────────────────────────
   * Node's `rejectionHandled` is CHECKPOINT-relative: it fires from a
   * HANDLED pass that runs AFTER the current turn's microtasks/nextTicks
   * have drained, BEFORE the unhandled pass, in FIFO (attach) order —
   * measured directly (rev-26's five-probe preread, this ruling): a late
   * `.catch()`'s own reaction output, and even an unrelated
   * `queueMicrotask`, print BEFORE the event; a per-promise "after this
   * reaction resumes" hook is not needed or built. `subscribe`'s rejected
   * branch (above) enqueues here instead of firing inline;
   * `drainPendingHandled` (below), called from `emitCheckpointCore`
   * itself, does the actual firing — this file owns both ends since the
   * FIFO's payload is a `promRef`, a type only this file has. */
  pendingHandledTField: number | null = null;
  get pendingHandledT(): number {
    if (this.pendingHandledTField === null) {
      this.pendingHandledTField = this.mb.selfStructType("%w.async.pendingHandled", (self) => [
        { storage: this.promRef(), mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true },
      ]);
    }
    return this.pendingHandledTField;
  }
  pendingHandledHeadGlobal: number | null = null;
  pendingHandledTailGlobal: number | null = null;

  /** The countdown one Promise.all's entries share (see the block above). */
  get allStateT(): number {
    this.allStateField ??= this.mb.structType([
      { storage: I32, mutable: true },
      { storage: this.promRef(), mutable: false },
      { storage: this.deps.anyRef, mutable: false },
    ]);
    return this.allStateField;
  }

  allStateRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.allStateT };
  }

  /** One Promise.all entry's reaction frame. */
  get allEntryT(): number {
    this.allEntryField ??= this.mb.subStructType(
      "%w.all.entry",
      [
        { storage: this.allStateRef(), mutable: false },
        { storage: F64, mutable: false },
        { storage: this.promRef(), mutable: false },
      ],
      this.deps.frameBase(),
    );
    return this.allEntryField;
  }

  /** One Promise.race entry's reaction frame. */
  get raceEntryT(): number {
    this.raceEntryField ??= this.mb.subStructType(
      "%w.race.entry",
      [
        { storage: this.promRef(), mutable: false },
        { storage: this.promRef(), mutable: false },
      ],
      this.deps.frameBase(),
    );
    return this.raceEntryField;
  }

  settleBody: { idx: number; bytes: Uint8Array } | null = null;

  subscribeBody: { idx: number; bytes: Uint8Array } | null = null;

  settleProlog: Uint8Array = new Uint8Array(0);
  settleEpilog: Uint8Array = new Uint8Array(0);
}

/* PromiseBuilder's methods that live in part files (promisesb/, partial-class/install-part.ts). */
installPart(PromiseBuilder, promiseWaitersPart);
installPart(PromiseBuilder, promiseHandledPart);
installPart(PromiseBuilder, promiseSettlePart);
installPart(PromiseBuilder, promiseReportPart);
