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
 * rejection — scr_async.c's shape, prints once — writes Node's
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
import { emitFlatCast } from "./stringsb/flat.js";
import { FD_STDERR } from "./abi.js";
import { F64, I32, ModuleBuilder, type FieldType, type ValType } from "./module.js";

/** What the runtime needs from the emitter that owns it. Everything here
 * is resolved LAZILY (the first helper that needs it interns it), so a
 * module that mints a promise but never rejects one still pays for the
 * number formatter — the report is the only reader, and it is emitted
 * with the rest of the runtime. */
export interface PromiseDeps {
  /** The open struct every `%frame.<fn>` subtypes — what a waiter carries.
   * (The runtime never reads a frame; it hands it back to its resume.) */
  frameBase: () => number;
  /** The ONE resume signature's (closure struct, func type) pair. */
  resumeClos: () => { clos: number; fn: number };
  /** The exception cell's payload tags — the promise payload uses the
   * identical encoding, so a caught snapshot copies across field-wise. */
  tags: { f64: number; bool: number; str: number; obj: number };
  /** `(ref null any)` — the one slot every ref payload shares. */
  anyRef: ValType;
  /** The builtin-error struct: an OBJ payload's only shape. */
  errT: () => number;
  /** Consumes an i32 interval position, leaves 1 when it falls inside the
   * builtin Error hierarchy. The emitter owns it because the bounds are
   * its class graph's. */
  errInterval: (c: Code) => void;
  f64ToStr: () => number;
  errToStr: () => number;
  /** The output staging trio (stage/putc/flush) the report writes with. */
  out: () => { stage: number; putc: number; flush: number };
  lit: (c: Code, s: string) => void;
  /** INC-26 P1 drain site 6/6 (design §4.4): pushes code 1 and drains the
   * 'exit' listeners — emitter.ts's `%w.proc.exitDrain`, composed into one
   * zero-argument closure (the code is always 1 here, unlike
   * timers.ts's `drainAtQuiescence`, which needs 0-or-13) so this file
   * never needs to know the drain helper exists. A no-op for a module
   * that never reaches process.exit/onExit/offExit (emitter.ts's static
   * `needsExitDrain` prescan gates it, not this file). */
  exitDrainFatal: (c: Code) => void;
  /** INC-26 P1 (§3.2, process.onUnhandledRejection): the DEFAULT report
   * (`fallback`, a JS closure that emits `emitReport`'s OWN bytecode when
   * invoked during code generation — never a runtime call) is what this
   * file did unconditionally before P1; now it is what happens ONLY when
   * no listener is registered. `p`/`k` are the SAME locals `emitReport`
   * itself would use, so `fallback` can reference them directly. A no-op
   * wrapper (calls `fallback()` immediately) for a module that never
   * reaches process.onUnhandledRejection (emitter.ts's static
   * `needsUnhandledRejectionDispatch` prescan gates the real branch). */
  dispatchOrReport: (c: Code, p: number, k: number, fallback: () => void) => void;
  /** RULING P1-R5 (supersedes P1-R3's inline-at-attach shape): fire every
   * registered `process.on("rejectionHandled", ...)` listener with a
   * boxed dyn value — called from `drainPendingHandled` ONCE PER QUEUED
   * PROMISE, never from `subscribe`/`subscribeHandled` directly anymore
   * (the read-and-clear of `PROM_REPORTED_UNHANDLED` and the enqueue onto
   * the FIFO both live in THIS file now, needing no DI hook — they touch
   * only `promT` fields this file already owns). `promiseLocal` is the
   * CALLER's own local holding the promise ref (board #140, INC-26 B1: S076
   * RETIRED — the dyn boxing is now a DK.PROMISE-kind box over THIS ref,
   * never a fresh generic object, so identity survives; this file passes
   * its own `CUR` node's field-0 promise ref, never the node itself). A
   * no-op for a module that never reaches `process.onRejectionHandled`
   * (emitter.ts's static `needsRejectionHandledDispatch` prescan gates the
   * real branch). */
  fireRejectionHandled: (c: Code, promiseLocal: number) => void;
  /** RULING P1-R5: a plain TypeScript-level boolean (not a wasm value) —
   * emitter.ts's static `needsRejectionHandledDispatch` prescan, threaded
   * through so `subscribe`'s rejected branch can skip emitting the
   * check-and-clear-and-enqueue machinery ENTIRELY for a module that
   * never reaches `process.onRejectionHandled` (pays nothing for it,
   * same discipline as every other static gate in this pass), rather
   * than emitting always-false dead code. */
  needsRejectionHandled: () => boolean;
  /** Board #139 (INC-26 B1): the SAME TypeScript-level-boolean discipline
   * as needsRejectionHandled above, for settle()'s rejection branch — the
   * ledger-generation-counter increment (design-139-v2 §B term (ii)) must
   * NOT be emitted into settle() for a module where
   * emitCheckpointCore.needsListenerLoopTerm is false, or settle()'s own
   * bytecode (called by EVERY rejection, listener or not) would move for
   * every module that ever rejects a promise — breaking §C's byte-
   * identity guarantee for the common (no listener) case. */
  needsListenerLoopTerm: () => boolean;
  /** Unit B (AsyncLocalStorage — dc.ts): the global holding the current
   * AsyncContextFrame (anyref) in a module that reaches
   * AsyncLocalStorage, else null. When set, every waiter carries the frame
   * current when it was CREATED (hop/subscribe: an await, a `.then`, a
   * reaction, queueMicrotask — Node captures the frame when the job is
   * scheduled) and `drain` installs it around the job. Null keeps the
   * waiter type and those three functions byte-identical. Decided by a
   * static prescan, so it is stable before waiterT is interned. */
  alsCtx?: () => number | null;
}

/* promT's fields. The first four and `observed` are exported because the
 * emitter reads them inline: %async.rejectCheck moves a rejection's
 * payload into the exception cell, which is one field-wise copy and not
 * worth a call. */
export const PROM_STATE = 0; // 0 pending, 1 fulfilled, 2 rejected
export const PROM_KIND = 1; // the payload tag (the exception cell's encoding)
export const PROM_F64 = 2; // number payloads, and bools as 0/1
export const PROM_REF = 3; // string / error / other ref payloads
const P_WAIT_HEAD = 4;
const P_WAIT_TAIL = 5;
export const PROM_OBSERVED = 6; // a rejection somebody looked at
const P_NEXT = 7; // the maybe-unhandled ledger's intrusive link
/** An OBJ payload's class interval position — the exception cell's 4th
 * slot, carried here so a rejection that re-enters as an exception
 * restores the class it was thrown with. -1 when the payload is not an
 * object. Appended rather than placed beside the other payload fields so
 * no existing index moves. */
export const PROM_PRE = 8;
/** RULING P1-R3: was this rejection REPORTED as unhandled while nobody
 * had a reaction attached — distinct from `PROM_OBSERVED` (which ALSO
 * becomes 1 the instant any reaction attaches, `subscribeHandled`'s own
 * unconditional mark, and would otherwise make "was this ever reported"
 * unrecoverable by the time a later handler asks). Set ONLY at the one
 * place `report()`'s ledger walk hands a rejection to a registered
 * `onUnhandledRejection` listener instead of trapping (emitter.ts's
 * `dispatchOrReport` closure) — the DEFAULT (no-listener) path traps
 * immediately, so no later code could ever attach a handler anyway, and
 * the module ROOT's own rejection is marked OBSERVED at birth and never
 * reaches the ledger walk, so it never reaches this field either (Node's
 * own rule: a top-level-await rejection is not this event's subject).
 * Read and CLEARED (fire-once) by `subscribe`/`subscribeHandled` — the
 * two places a handler can attach. */
export const PROM_REPORTED_UNHANDLED = 9;
/** INC-27 U4: the two fields a promise carries ONLY in a module that
 * boxes a statically typed promise into dyn (or runs a dyn receiver's
 * then/catch/finally) — appended by `appendDynPromFields` at the
 * emitter's deferred finalization, after every function has been walked,
 * so every other module keeps its promise struct byte-identical. No
 * existing index moves.
 *
 * PROM_DYNVIEW: the promise's settled value as ONE dyn value, computed
 * the first time a dyn reader needs it and reused by every later one —
 * two reactions on one boxed promise see the same object (Node's
 * identity), and a composite fulfilment is converted once. anyref rather
 * than a $dyn ref: a field may only name a type interned BEFORE this one
 * outside a rec group, and the dyn tree's type can be interned later;
 * readers cast it back, and only a $dyn is ever stored.
 *
 * PROM_CONV: how a fulfilment converts — 0 is the runtime-tag route (the
 * payload's own kind tag decides: numbers, booleans, strings, void, an
 * Error, a value that is already dyn), k >= 1 names a per-type converter
 * the emitter registered for a composite inner type (array, record,
 * union), written by the boxing site when it first boxes the promise. */
export const PROM_DYNVIEW = 10;
export const PROM_CONV = 11;

/* waiterT's fields — one node type, used both for a promise's own waiter
 * list and for the microtask queue (a node moves between them). */
const W_CLOS = 0;
const W_FRAME = 1;
const W_NEXT = 2;
/** The captured AsyncContextFrame — present only in an ALS module. */
const W_CTX = 3;

/* ── the combinators' reaction nodes ──────────────────────────────────
 * Promise.all and Promise.race need NO promise-shape change: a reaction
 * is an ORDINARY WAITER — same waiterT, same FIFO, same subscribe, same
 * settle, same drain — whose "resume closure" is one of the emitter's
 * interned reaction functions and whose "frame" is one of the two nodes
 * below (both subtype %frameBase, exactly like a real async frame; the
 * runtime never reads either, it just hands them back).
 *
 * THAT IS ALSO THE RIGHT SEMANTICS, not merely the cheap one. A
 * combinator in ECMAScript is `.then(onFulfilled, onRejected)` on every
 * entry, so an entry's settlement ENQUEUES its reaction job — the result
 * promise settles one microtask turn AFTER the deciding entry, and an
 * awaiter of the result resumes a turn after that. Riding the waiter
 * queue reproduces that for free. (scr_async.c instead runs its `cbs`
 * synchronously inside settle, which lands the result a full turn early;
 * measured against Node, that is where the C lane and this one part
 * company — Node is the oracle, so this lane queues.)
 *
 * The `+1 for the iteration` of the spec's remaining-count needs no
 * counterpart: nothing decrements until a reaction runs, and no reaction
 * can run before the subscribing loop ends, so an EMPTY all is the only
 * case that fulfills during construction — which is what the spec says
 * too. */

/* %w.all.state's fields — the countdown one Promise.all's entries share.
 * `values` is the pre-sized result array held as a bare anyref so this
 * type stays ONE type: which vector it really is belongs to the reaction
 * function, which is interned per element representation anyway. Null for
 * a void-inner all (`Promise.all(voids)` fulfills void). */
export const ALL_REMAINING = 0;
export const ALL_RESULT = 1;
export const ALL_VALUES = 2;

/* %w.all.entry's fields — one entry's reaction frame. The index is f64
 * because that is what the vector helpers take. */
export const ALLE_STATE = 0;
export const ALLE_INDEX = 1;
export const ALLE_SRC = 2;

/* %w.race.entry's fields — one entry's reaction frame: where to settle,
 * and what settled. */
export const RACEE_DST = 0;
export const RACEE_SRC = 1;

export class PromiseBuilder {
  private readonly fns = new Map<string, number>();
  private promTField: number | null = null;
  /** promT's field list, kept so `appendDynPromFields` can extend the
   * one type entry before the module is serialized (the struct is only
   * ever built by `mint`'s struct.new_default, so appending is
   * representation-safe). */
  private promTFields: FieldType[] | null = null;
  private dynPromFieldsAppended = false;
  private waiterTField: number | null = null;
  private allStateField: number | null = null;
  private allEntryField: number | null = null;
  private raceEntryField: number | null = null;
  private queue: { head: number; tail: number } | null = null;
  private ledger: { head: number; tail: number } | null = null;
  private ledgerGeneration: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    /** The UTF-16 string array type — a STR payload's shape. */
    private readonly strType: number,
    private readonly deps: PromiseDeps,
  ) {}

  private cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** The waiter node: (resume closure, its frame, next). Interned before
   * promT because promT's list heads name it. */
  private get waiterT(): number {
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
  private alsG(): number | null {
    return this.deps.alsCtx?.() ?? null;
  }

  /** A waiter's struct.new tail: the frame current now (ALS modules). */
  private pushWaiterCtx(c: Code): void {
    const g = this.alsG();
    if (g !== null) c.globalGet(g);
  }

  private waiterRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.waiterT };
  }

  private nullWaiter(c: Code): void {
    c.refNull(this.waiterT);
  }

  /** The microtask queue: one FIFO of waiter nodes, module-global. */
  private q(): { head: number; tail: number } {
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
  private led(): { head: number; tail: number } {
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
  private ledgerGenerationGlobal(): number {
    if (this.ledgerGeneration === null) {
      this.ledgerGeneration = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41); // i32.const 0
        w.sleb(0);
      });
    }
    return this.ledgerGeneration;
  }

  /** %w.async.mint() → a fresh PENDING promise (every field's default). */
  mint(): number {
    return this.cached("mint", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [this.promRef()]), "%w.async.mint");
      const c = new Code();
      c.structNewDefault(this.promT);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.async.hop(clos, frame) — enqueue a microtask calling clos(frame).
   * The bare `await <non-thenable>` turn, and the tail every settled
   * subscribe takes. */
  hop(): number {
    return this.cached("hop", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef, frameRef], []), "%w.async.hop");
      const q = this.q();
      const c = new Code();
      const CLOS = 0, FRAME = 1, N = 2;
      c.localGet(CLOS);
      c.localGet(FRAME);
      this.nullWaiter(c);
      this.pushWaiterCtx(c);
      c.structNew(this.waiterT);
      c.localSet(N);
      c.globalGet(q.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(N);
      c.globalSet(q.head);
      c.else_();
      c.globalGet(q.tail);
      c.localGet(N);
      c.structSet(this.waiterT, W_NEXT);
      c.end();
      c.localGet(N);
      c.globalSet(q.tail);
      this.mb.setBody(idx, [this.waiterRef()], c.bytes());
      return idx;
    });
  }

  /** %w.async.subscribe(p, clos, frame) — park (clos, frame) on `p`, or
   * (already settled) spend the turn straight away. Landing on a rejected
   * promise OBSERVES it: the awaiting frame is about to re-throw, so it is
   * not unhandled. */
  subscribe(): number {
    return this.cached("subscribe", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), closRef, frameRef], []),
        "%w.async.subscribe",
      );
      const hop = this.hop();
      const c = new Code();
      const P = 0, CLOS = 1, FRAME = 2, N = 3;
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(CLOS);
        c.localGet(FRAME);
        this.nullWaiter(c);
        this.pushWaiterCtx(c);
        c.structNew(this.waiterT);
        c.localSet(N);
        c.localGet(P);
        c.structGet(this.promT, P_WAIT_TAIL);
        c.refIsNull();
        c.ifVoid();
        c.localGet(P);
        c.localGet(N);
        c.structSet(this.promT, P_WAIT_HEAD);
        c.else_();
        c.localGet(P);
        c.structGet(this.promT, P_WAIT_TAIL);
        c.localGet(N);
        c.structSet(this.waiterT, W_NEXT);
        c.end();
        c.localGet(P);
        c.localGet(N);
        c.structSet(this.promT, P_WAIT_TAIL);
      }
      c.else_();
      {
        c.localGet(P);
        c.structGet(this.promT, PROM_STATE);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        c.localGet(P);
        c.i32Const(1);
        c.structSet(this.promT, PROM_OBSERVED);
        // RULING P1-R5 (supersedes P1-R3's inline-fire shape): this
        // landing is exactly "a handler attached to a rejected promise"
        // — if the ledger walk already handed it to a registered
        // onUnhandledRejection listener (dispatchOrReport), Node's own
        // rejectionHandled event is CHECKPOINT-relative, not reaction-
        // relative (measured: it fires after the TURN's remaining
        // microtasks/nextTicks drain, in a HANDLED pass that runs BEFORE
        // the unhandled pass — see emitCheckpointCore's own
        // drainPendingHandled call). So: read-and-clear
        // PROM_REPORTED_UNHANDLED here (fire-once, UNCHANGED from P1-R3 —
        // only the ATTACH site's OWN action changed) and ENQUEUE `p` onto
        // the FIFO instead of firing inline; the checkpoint drains it
        // later, in FIFO/attach order. `subscribeHandled` (combinators)
        // reaches here too, via its own unconditional call into
        // `subscribe` below — one check covers both entry points. Gated
        // on the TS-level `needsRejectionHandled` static fact (not a wasm
        // `ifVoid`) — a module that never reaches
        // `process.onRejectionHandled` emits NONE of this, same
        // pays-nothing discipline the rest of this pass follows; a stray
        // `PROM_REPORTED_UNHANDLED=1` sitting unread in that case is
        // harmless (nothing left in the module ever looks at it).
        if (this.deps.needsRejectionHandled()) {
          c.localGet(P);
          c.structGet(this.promT, PROM_REPORTED_UNHANDLED);
          c.ifVoid();
          c.localGet(P);
          c.i32Const(0);
          c.structSet(this.promT, PROM_REPORTED_UNHANDLED);
          c.localGet(P);
          c.call(this.enqueuePendingHandled());
          c.end();
        }
        c.end();
        c.localGet(CLOS);
        c.localGet(FRAME);
        c.call(hop);
      }
      c.end();
      this.mb.setBody(idx, [this.waiterRef()], c.bytes());
      this.subscribeBody = { idx, bytes: c.bytes() };
      return idx;
    });
  }

  /** %w.async.subscribeHandled(p, clos, frame) — subscribe(), plus the
   * mark every combinator owes its entries. Attaching a handler is what
   * makes a rejection HANDLED in JS, and a combinator subscribes to
   * EVERYTHING, so an entry that loses the race (or arrives after the
   * first rejection won an all) is never an unhandled-rejection report.
   * Marked at ATTACH time, like V8's [[PromiseIsHandled]] — not at
   * reaction time, so a report triggered by some other promise before the
   * reaction runs still sees these as handled. */
  subscribeHandled(): number {
    return this.cached("subscribeHandled", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.resumeClos().clos };
      const frameRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.frameBase() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), closRef, frameRef], []),
        "%w.async.subscribeHandled",
      );
      const subscribe = this.subscribe();
      const c = new Code();
      const P = 0, CLOS = 1, FRAME = 2;
      c.localGet(P);
      c.i32Const(1);
      c.structSet(this.promT, PROM_OBSERVED);
      c.localGet(P);
      c.localGet(CLOS);
      c.localGet(FRAME);
      c.call(subscribe);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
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
  private pendingHandledTField: number | null = null;
  private get pendingHandledT(): number {
    if (this.pendingHandledTField === null) {
      this.pendingHandledTField = this.mb.selfStructType("%w.async.pendingHandled", (self) => [
        { storage: this.promRef(), mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true },
      ]);
    }
    return this.pendingHandledTField;
  }
  private pendingHandledRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pendingHandledT };
  }
  private pendingHandledHeadGlobal: number | null = null;
  private pendingHandledTailGlobal: number | null = null;
  private pendingHandledHeadG(): number {
    if (this.pendingHandledHeadGlobal === null) {
      this.pendingHandledHeadGlobal = this.mb.addGlobal(this.pendingHandledRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingHandledT);
      });
    }
    return this.pendingHandledHeadGlobal;
  }
  private pendingHandledTailG(): number {
    if (this.pendingHandledTailGlobal === null) {
      this.pendingHandledTailGlobal = this.mb.addGlobal(this.pendingHandledRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingHandledT);
      });
    }
    return this.pendingHandledTailGlobal;
  }

  /** %w.async.enqueuePendingHandled(p: promRef) — append at the tail,
   * `onExitAppend`/`onUnhandledRejectionAppend`'s exact FIFO shape
   * (process.ts) — the third use of this pattern in the codebase, not a
   * new one invented for this ruling. */
  private enqueuePendingHandled(): number {
    return this.cached("enqueuePendingHandled", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.promRef()], []), "%w.async.enqueuePendingHandled");
      const c = new Code();
      const P = 0, NODE = 1;
      c.localGet(P);
      c.refNull(this.pendingHandledT);
      c.structNew(this.pendingHandledT);
      c.localSet(NODE);
      c.globalGet(this.pendingHandledTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.pendingHandledHeadG());
      c.else_();
      c.globalGet(this.pendingHandledTailG());
      c.localGet(NODE);
      c.structSet(this.pendingHandledT, 1);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.pendingHandledTailG());
      this.mb.setBody(idx, [this.pendingHandledRef()], c.bytes());
      return idx;
    });
  }

  /** %w.async.drainPendingHandled() — fire every queued promise's
   * `rejectionHandled` listeners, in FIFO/attach order, then empty the
   * queue. Called from `emitCheckpointCore`, AFTER the turn's
   * microtask/nextTick drain loop exhausts and BEFORE `report()` — Node's
   * own HANDLED-before-unhandled pass order. Each node's OWN promRef is
   * read but not otherwise used: `deps.fireRejectionHandled`'s dyn boxing
   * is a fresh generic object regardless of which promise triggered it
   * (unchanged from P1-R3 — this ruling moved WHEN the call happens, not
   * WHAT it boxes or WHO it calls), so the walk exists to fire the
   * correct NUMBER of times, in the correct ORDER, not to hand anything
   * promise-specific downstream. A no-op when the queue is empty (the
   * common case — most modules never populate it), one `ref.is_null`
   * check. */
  drainPendingHandled(): number {
    return this.cached("drainPendingHandled", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.drainPendingHandled");
      const c = new Code();
      const CUR = 0, PROM = 1;
      c.globalGet(this.pendingHandledHeadG());
      c.localSet(CUR);
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledHeadG());
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledTailG());
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // Board #140 (INC-26 B1): extract CUR's own promise ref (field 0)
      // into its own local so deps.fireRejectionHandled can box THAT ref
      // (DK.PROMISE, identity-preserving) rather than the pendingHandledT
      // node itself.
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 0);
      c.localSet(PROM);
      this.deps.fireRejectionHandled(c, PROM);
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 1);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.pendingHandledRef(), this.promRef()], c.bytes());
      return idx;
    });
  }

  /** %w.async.settleFrom(dst, src) — copy a settled promise's WHOLE
   * outcome (payload triple and state alike) into `dst`. Both combinators
   * settle their result this way on a rejection, and race does it on a
   * fulfilment too whenever no payload conversion is needed;
   * first-settle-wins needs no guard of its own because settle already
   * ignores a non-pending destination. */
  settleFrom(): number {
    return this.cached("settleFrom", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), this.promRef()], []),
        "%w.async.settleFrom",
      );
      const settle = this.settle();
      const c = new Code();
      const DST = 0, SRC = 1;
      c.localGet(DST);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_KIND);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_F64);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_REF);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_PRE);
      c.localGet(SRC);
      c.structGet(this.promT, PROM_STATE);
      c.call(settle);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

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

  /** %w.async.settle(p, kind, f64, ref, pre, state) — FIRST SETTLE WINS: a
   * second call on the same promise is a no-op (JS's resolve/reject
   * idempotence). `state` is 1 (fulfilled) or 2 (rejected); a rejection
   * additionally joins the ledger. The parked waiters move to the
   * microtask queue's TAIL with their order preserved. */
  settle(): number {
    return this.cached("settle", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.promRef(), I32, F64, this.deps.anyRef, I32, I32], []),
        "%w.async.settle",
      );
      const q = this.q();
      const led = this.led();
      const c = new Code();
      const P = 0, KIND = 1, VAL = 2, REF = 3, PRE = 4, STATE = 5;
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(P);
      c.localGet(KIND);
      c.structSet(this.promT, PROM_KIND);
      c.localGet(P);
      c.localGet(VAL);
      c.structSet(this.promT, PROM_F64);
      c.localGet(P);
      c.localGet(REF);
      c.structSet(this.promT, PROM_REF);
      c.localGet(P);
      c.localGet(PRE);
      c.structSet(this.promT, PROM_PRE);
      c.localGet(P);
      c.localGet(STATE);
      c.structSet(this.promT, PROM_STATE);
      // A rejection is maybe-unhandled until something observes it.
      c.localGet(STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.globalGet(led.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(P);
      c.globalSet(led.head);
      c.else_();
      c.globalGet(led.tail);
      c.localGet(P);
      c.structSet(this.promT, P_NEXT);
      c.end();
      c.localGet(P);
      c.globalSet(led.tail);
      // Board #139 (INC-26 B1): a rejection joining the ledger is term
      // (ii) of reportInvoked()'s fixed-point loop condition (design-139-
      // v2 §B) — bump the generation counter, but ONLY for a module that
      // will ever call reportInvoked() at all (deps.needsListenerLoopTerm,
      // a TypeScript-level BUILD-TIME check, same discipline as
      // needsRejectionHandled just below): settle() is called by EVERY
      // rejection, listener or not, so an unconditional increment here
      // would move settle()'s own bytecode for every module that ever
      // rejects a promise, breaking §C's byte-identity guarantee for the
      // common (no listener) case.
      if (this.deps.needsListenerLoopTerm()) {
        c.globalGet(this.ledgerGenerationGlobal());
        c.i32Const(1);
        c.i32Add();
        c.globalSet(this.ledgerGenerationGlobal());
      }
      c.end();
      // Splice the whole waiter list onto the queue in one go — order
      // preserved, which is what makes two frames awaiting one promise
      // resume in subscription order.
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(q.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.globalSet(q.head);
      c.else_();
      c.globalGet(q.tail);
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_HEAD);
      c.structSet(this.waiterT, W_NEXT);
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_WAIT_TAIL);
      c.globalSet(q.tail);
      c.localGet(P);
      this.nullWaiter(c);
      c.structSet(this.promT, P_WAIT_HEAD);
      c.localGet(P);
      this.nullWaiter(c);
      c.structSet(this.promT, P_WAIT_TAIL);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      this.settleBody = { idx, bytes: c.bytes() };
      return idx;
    });
  }

  private settleBody: { idx: number; bytes: Uint8Array } | null = null;

  /** Whether this module built settle (so a prologue has a body to go on). */
  settleBuilt(): boolean {
    return this.settleBody !== null;
  }

  /** INC-27 U4: put `prolog` (self-contained instructions over settle's own
   * six parameters, no locals) in front of settle's body. Called only by
   * the emitter's deferred finalization, in a module where a promise can be
   * fulfilled with a dyn value, to ADOPT a dyn promise value (boards #176
   * #177 #182 #184 — the emitter's adoptInSettle). False when the module
   * never built settle. */
  prependSettleProlog(prolog: Uint8Array): boolean {
    if (this.settleBody === null) return false;
    this.settleProlog = prolog;
    this.recomposeSettle();
    return true;
  }

  /** Unit P: put `epilog` (self-contained instructions over settle's own
   * six parameters, no locals) AFTER settle's body — it runs only when the
   * body ran to its end, i.e. when `p` was pending and is now settled
   * (an already-settled promise and a resolution the prologue took over
   * both return early). The emitter's `Promise<any[]>` bridge settles its
   * static promise there, the moment its island source settles. False
   * when the module never built settle. */
  appendSettleEpilog(epilog: Uint8Array): boolean {
    if (this.settleBody === null) return false;
    this.settleEpilog = epilog;
    this.recomposeSettle();
    return true;
  }

  private subscribeBody: { idx: number; bytes: Uint8Array } | null = null;

  /** Whether this module built subscribe. */
  subscribeBuilt(): boolean {
    return this.subscribeBody !== null;
  }

  /** Unit P: put `prolog` (instructions over subscribe's own three
   * parameters, which may reassign the promise parameter 0, no locals) in
   * front of subscribe's body. The emitter's `Promise<any[]>` bridge uses
   * it to park a waiter on a pending bridged promise on the island source
   * instead, so the two sides' waiters keep one attach order. False when
   * the module never built subscribe. */
  prependSubscribeProlog(prolog: Uint8Array): boolean {
    if (this.subscribeBody === null) return false;
    const body = this.subscribeBody;
    const out = new Uint8Array(prolog.length + body.bytes.length);
    out.set(prolog, 0);
    out.set(body.bytes, prolog.length);
    this.mb.setBody(body.idx, [this.waiterRef()], out);
    return true;
  }

  private settleProlog: Uint8Array = new Uint8Array(0);
  private settleEpilog: Uint8Array = new Uint8Array(0);

  private recomposeSettle(): void {
    const body = this.settleBody!;
    const out = new Uint8Array(this.settleProlog.length + body.bytes.length + this.settleEpilog.length);
    out.set(this.settleProlog, 0);
    out.set(body.bytes, this.settleProlog.length);
    out.set(this.settleEpilog, this.settleProlog.length + body.bytes.length);
    this.mb.setBody(body.idx, [], out);
  }


  /** %w.async.drain() — run microtasks to quiescence. No pending check
   * after the call: a resume never returns with the exception cell set
   * (its own tryCatch absorbs everything into a rejection), which is the
   * invariant that lets the loop stay this small. */
  drain(): number {
    return this.cached("drain", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.drain");
      const pair = this.deps.resumeClos();
      const q = this.q();
      const c = new Code();
      const N = 0;
      c.loop();
      c.globalGet(q.head);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(q.head);
      c.localSet(N);
      c.localGet(N);
      c.structGet(this.waiterT, W_NEXT);
      c.globalSet(q.head);
      c.globalGet(q.head);
      c.refIsNull();
      c.ifVoid();
      this.nullWaiter(c);
      c.globalSet(q.tail);
      c.end();
      // Unlink before the call: the node is dead, and a live `next` would
      // keep the whole drained prefix reachable for the GC.
      c.localGet(N);
      this.nullWaiter(c);
      c.structSet(this.waiterT, W_NEXT);
      // Unit B: an ALS module runs the job in the frame it captured.
      const als = this.alsG();
      const SAVE = 1;
      if (als !== null) {
        c.globalGet(als);
        c.localSet(SAVE);
        c.localGet(N);
        c.structGet(this.waiterT, W_CTX);
        c.globalSet(als);
      }
      c.localGet(N);
      c.structGet(this.waiterT, W_CLOS); // arg0: the closure itself
      c.localGet(N);
      c.structGet(this.waiterT, W_FRAME);
      c.localGet(N);
      c.structGet(this.waiterT, W_CLOS);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      if (als !== null) {
        c.localGet(SAVE);
        c.globalSet(als);
      }
      c.br(0);
      c.end();
      this.mb.setBody(idx, als !== null ? [this.waiterRef(), this.deps.anyRef] : [this.waiterRef()], c.bytes());
      return idx;
    });
  }

  /** The rejection line itself: `Unhandled promise rejection: <reason>` to
   * fd 2, then the trap that IS this tier's exit 1 (SEMANTICS.md S010).
   * `p` holds the rejected promise and `k` is a scratch i32; both the
   * ledger walk (report) and the module ROOT's own stop-and-trap
   * (rootReport) render through here, so the two lines cannot drift. */
  private emitReport(c: Code, p: number, k: number): void {
    // INC-26 P1 drain site 6/6 (design §4.4): INSIDE this function, at the
    // top, before anything renders — covers BOTH callers (the ledger
    // walk's `report()` and the TLA root's `rootReport()`) by construction.
    // Fatal path: code is always 1 (an unhandled rejection is always
    // exit-1, S010).
    this.deps.exitDrainFatal(c);
    const out = this.deps.out();
    const tags = this.deps.tags;
    this.deps.lit(c, "Unhandled promise rejection: ");
    c.call(out.stage);
    c.localGet(p);
    c.structGet(this.promT, PROM_KIND);
    c.localSet(k);
    // The payload's four renderable shapes, scr_async.c's report
    // exactly; anything else prints "[object]" like the C default.
    c.localGet(k);
    c.i32Const(tags.f64);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_F64);
    c.call(this.deps.f64ToStr());
    c.call(out.stage);
    c.else_();
    c.localGet(k);
    c.i32Const(tags.bool);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_F64);
    c.f64Const(0);
    c.f64Ne();
    c.ifVoid();
    this.deps.lit(c, "true");
    c.call(out.stage);
    c.else_();
    this.deps.lit(c, "false");
    c.call(out.stage);
    c.end();
    c.else_();
    c.localGet(k);
    c.i32Const(tags.str);
    c.i32Eq();
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_REF);
    emitFlatCast(c, this.strType);
    c.call(out.stage);
    c.else_();
    c.localGet(k);
    c.i32Const(tags.obj);
    c.i32Eq();
    c.ifVoid();
    // An OBJ payload is an error only when its interval says so — any
    // class can be rejected with now, and the errT cast would trap on
    // one that is not (scr_error_is, as an interval test). A non-error
    // reason renders as Node's plain object spelling; the report is
    // stderr on a nonzero exit, which S010 already says is not Node's.
    c.localGet(p);
    c.structGet(this.promT, PROM_PRE);
    this.deps.errInterval(c);
    c.ifVoid();
    c.localGet(p);
    c.structGet(this.promT, PROM_REF);
    c.refCast(this.deps.errT());
    c.call(this.deps.errToStr());
    c.call(out.stage);
    c.else_();
    this.deps.lit(c, "[object Object]");
    c.call(out.stage);
    c.end();
    c.else_();
    this.deps.lit(c, "[object]");
    c.call(out.stage);
    c.end();
    c.end();
    c.end();
    c.end();
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    // Node exits 1 on an unhandled rejection; the trap is how this
    // artifact says that (SEMANTICS.md S010).
    c.unreachable();
  }

  /** %w.async.rootReport(p) — the TOP-LEVEL-AWAIT root's own stop: a
   * rejected module evaluation promise ends the program at the checkpoint
   * that observed it, before any later timer can run (S010, and
   * scr_loop_run's root break). The root is marked handled the moment it
   * exists, so the ledger walk deliberately skips it and this is the only
   * place it is answered for. Never returns. */
  rootReport(): number {
    return this.cached("rootReport", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.promRef()], []), "%w.async.rootReport");
      const c = new Code();
      const P = 0, K = 1;
      this.emitReport(c, P, K);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.async.report() — the quiescent unhandled-rejection check. Walks
   * the ledger, and on the FIRST rejection nobody observed writes Node's
   * line to stderr and traps (S010: the trap IS the exit-1 channel, and
   * the harness skips the stderr compare on a nonzero exit). Returns
   * normally when every rejection was handled.
   *
   * No stdout flush first, where the C runtime needs one: console output
   * here goes through the host's `write` synchronously per statement, so
   * the staging region is always empty between statements — there is no
   * buffered stdout to lose ahead of the stderr line. */
  report(): number {
    return this.cached("report", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.async.report");
      const led = this.led();
      const c = new Code();
      const P = 0, K = 1;
      c.globalGet(led.head);
      c.localSet(P);
      c.loop();
      c.localGet(P);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(P);
      c.structGet(this.promT, PROM_OBSERVED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // INC-26 P1 (§3.2): a registered onUnhandledRejection listener
      // takes over from here — the default report/trap is the FALLBACK,
      // not rootReport's own path (design: the module ROOT's rejection is
      // marked observed at birth and never reaches this ledger walk at
      // all, so it is unaffected and stays wired to `emitReport` directly).
      this.deps.dispatchOrReport(c, P, K, () => this.emitReport(c, P, K));
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_NEXT);
      c.localSet(P);
      c.br(0);
      c.end();
      this.mb.setBody(idx, [this.promRef(), I32], c.bytes());
      return idx;
    });
  }

  /** %w.async.reportInvoked() — board #139 (INC-26 B1, design-139-v2 §B/§C).
   * SAME walk as report(), a SEPARATE cached entry under a SEPARATE name
   * (never touching report()'s own []→[] signature — changing THAT would
   * move the type index for every hasProms module, listener-free or not,
   * §C) — built and called ONLY when emitCheckpointCore's
   * needsListenerLoopTerm is true (unhandledRejectionReachable(mod) ||
   * rejectionHandledReachable(mod), assembler/loop/checkpoint.ts). Returns i32: TRUE when
   * this pass (i) dispatched to a listener (found a qualifying promise —
   * the ONLY other arm is emitReport's S010 trap, which never returns, so
   * finding one implies a real dispatch) OR (ii) the ledger's generation
   * counter moved during the walk (term (ii), redundant with (i) for
   * every row this pass measured — see ledgerGenerationGlobal's own
   * comment). A listener-free module never builds this function at all
   * (the `cached()`-by-name discipline). */
  reportInvoked(): number {
    return this.cached("reportInvoked", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.async.reportInvoked");
      const led = this.led();
      const c = new Code();
      const P = 0, K = 1, INVOKED = 2, GEN_BEFORE = 3;
      c.globalGet(this.ledgerGenerationGlobal());
      c.localSet(GEN_BEFORE);
      c.i32Const(0);
      c.localSet(INVOKED);
      c.globalGet(led.head);
      c.localSet(P);
      c.loop();
      c.localGet(P);
      c.refIsNull();
      c.ifVoid();
      c.localGet(INVOKED);
      c.globalGet(this.ledgerGenerationGlobal());
      c.localGet(GEN_BEFORE);
      c.i32Ne();
      c.i32Or();
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(this.promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(P);
      c.structGet(this.promT, PROM_OBSERVED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // Term (i): finding a qualifying promise here IS "dispatched" —
      // dispatchOrReport's only other arm traps and never returns (see
      // report()'s own comment above, unchanged reasoning).
      c.i32Const(1);
      c.localSet(INVOKED);
      this.deps.dispatchOrReport(c, P, K, () => this.emitReport(c, P, K));
      c.end();
      c.localGet(P);
      c.structGet(this.promT, P_NEXT);
      c.localSet(P);
      c.br(0);
      c.end();
      // The loop's only exit is the return_() inside the null-check arm
      // above (unlike report()'s own []→[] twin, this function's [I32]
      // result means the validator requires a value at fallthrough —
      // `unreachable` tells it this point is provably never reached).
      c.unreachable();
      this.mb.setBody(idx, [this.promRef(), I32, I32, I32], c.bytes());
      return idx;
    });
  }

  /** %w.async.drainPendingHandledInvoked() — board #139's twin of
   * reportInvoked() for the rejectionHandled queue (design-139-v2 §B/§C).
   * SEPARATE cached entry, drainPendingHandled() itself untouched. Returns
   * i32: TRUE iff the pending-handled queue was non-empty at entry (the
   * loop below runs at least once — this queue's own contract, unlike the
   * ledger, doesn't need a generation counter: it is fully drained and
   * emptied every call, `board reportInvoked's ledger stays populated
   * forever (entries are only ever marked observed, never unlinked), so
   * "non-empty at entry" here already means "the loop body runs", exactly
   * term (i)'s reasoning applied to a queue that empties instead of one
   * that accumulates). */
  drainPendingHandledInvoked(): number {
    return this.cached("drainPendingHandledInvoked", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.async.drainPendingHandledInvoked");
      const c = new Code();
      const CUR = 0, INVOKED = 1, PROM = 2;
      c.globalGet(this.pendingHandledHeadG());
      c.localSet(CUR);
      c.localGet(CUR);
      c.refIsNull();
      c.i32Eqz();
      c.localSet(INVOKED);
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledHeadG());
      c.refNull(this.pendingHandledT);
      c.globalSet(this.pendingHandledTailG());
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      // Board #140 (INC-26 B1): same identity-preserving extraction as
      // drainPendingHandled()'s own twin above.
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 0);
      c.localSet(PROM);
      this.deps.fireRejectionHandled(c, PROM);
      c.localGet(CUR);
      c.structGet(this.pendingHandledT, 1);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(INVOKED);
      this.mb.setBody(idx, [this.pendingHandledRef(), I32, this.promRef()], c.bytes());
      return idx;
    });
  }
}
