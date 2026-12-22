/* The resumable lowering's output IR (statemachine.ts): the shallow
 * superset of the IR its frames, resumes and wrappers are built in (the
 * frame base type and the backend-private `%async.*` / `%gen.*` nodes),
 * and the casts back to the plain IR types. */
import type { IrExpr, IrFunction, IrModule, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";

/* ── the superset ──────────────────────────────────────────────────────── */

/** The one type the promise runtime knows a frame by: an OPEN struct with
 * no fields that every `%frame.<fn>` shape subtypes. Resume's parameter is
 * typed with it, so every resume shares ONE wasm signature — which is what
 * lets a waiter queue hold (closure, frame) pairs at all. Backend-private
 * like the `%async.*` kinds, and confined to the same shallow superset:
 * the IR nodes that carry it say `IrType` and hold this at runtime. */
export const FRAME_BASE = { kind: "%frameBase" } as const;

/** A type of the lowered IR (shallow superset, exactly like WStmt). */
export type WType = IrType | typeof FRAME_BASE;

export function widenType(t: WType): IrType {
  return t as IrType;
}

/** Expression-position runtime seams. `%async.mint` allocates the pending
 * promise a spawn wrapper hands back; `%async.frameCast` is resume's
 * prologue narrowing its base-typed parameter back to its own frame
 * shape; the two `settled*` reads answer the value a resumed frame was
 * woken with (typed by the await site, so the consumer needs no dynamic
 * check). */
export type AsyncExpr =
  | { kind: "%async.mint"; type: IrType; loc: SrcLoc }
  | { kind: "%async.frameCast"; value: WExpr; type: IrType; loc: SrcLoc }
  | { kind: "%async.settled"; promise: WExpr; type: IrType; loc: SrcLoc }
  /** The union-armed read. `type` is the awaitUnionExpr result union —
   * a DIFFERENT interned union from `value`'s, with its own typeKey-sorted
   * numbering, so the consumer must map every arm by TYPE. Never emitted
   * when the result is void (there is nothing to read). */
  | { kind: "%async.settledUnion"; value: WExpr; promiseTag: number; type: IrType; loc: SrcLoc }
  /** Read $gen.sent — the value a `.next(arg)` resume delivered, typed
   * `nextT` (`type` here). Mirrors `%async.settled` exactly: the pass
   * never touches $gen's own field layout (generators.ts's GeneratorBuilder
   * owns that, backend-side, same as promT for PromiseBuilder) — it hands
   * over the $gen expression and the static type it expects back, and the
   * emitter's own implementation (stage A2c's producer-side emission
   * slice, genResume's consumer-side state ladder is the separate A3
   * blocker) does the field read. Never emitted when nextT is the
   * undefined unit — nothing to read, same rule `%async.settled` follows
   * for a void await. */
  | { kind: "%gen.sent"; gen: WExpr; type: IrType; loc: SrcLoc }
  /** Read $gen.retPark — `.return(v)`'s parked value, typed `retT`
   * (`type` here). Mirrors `%gen.sent` exactly (same "pass hands over the
   * expression and the static type, emitter does the field read" shape),
   * with one caller: catchArm's GENRET exit (statemachine.ts's own
   * "single construction site" — see catchArm's doc comment) feeds this
   * straight into `%gen.complete`'s `value`, so promoting a parked
   * `.return(v)` into `$gen.out` is "complete with this as the value",
   * not a bespoke write — retagging retT→V happens exactly where
   * `%gen.complete` already retags an ordinary `return v;`'s operand,
   * never duplicated here. */
  | { kind: "%gen.retPark"; gen: WExpr; type: IrType; loc: SrcLoc }
  /** Is the exception `%async.exc` (the routing table's own catch binding,
   * `caught` here) actually the GENRET sentinel rather than a real thrown
   * value? Reads the SAME increment-10 cell-kind tag `%gen.injectCheck`'s
   * doc comment describes `%gen.injectCheck` as WRITING before its GENRET
   * unwind — the catch clause's own binding already snapshotted that tag
   * into `%async.exc`'s own kind field (ordinary tryCatch semantics, ports
   * for free), so this op reads a value that already exists rather than
   * asking the runtime for anything new. Boolean-typed (`type` is always
   * BOOL at construction, carried explicitly like every other seam op
   * rather than hardcoded in the emitter, so the pass's own construction
   * site stays the single place that decides it). The catch-region
   * sentinel prologue and the routing-table default both test this, per
   * the design doc's "GENRET re-routes to the enclosing finalizer/default
   * instead of binding" — with stage B's finalizers not yet built, both
   * routes land at the SAME generator exit today (catchArm's comment has
   * the full story). */
  | { kind: "%gen.excIsGenret"; caught: WExpr; type: IrType; loc: SrcLoc }
  /** Allocate a fresh $gen<triple>, given the frame it belongs to and the
   * resume closure the wrapper already built — mirrors `%async.mint`
   * (one-shot allocate, no pass-visible internal layout), but unlike a
   * promise, $gen genuinely needs both at CONSTRUCTION: the consumer side
   * (genResume, stage A3) only ever holds the $gen VALUE, never the
   * frame, so $gen.frame is how it finds its way back to resume — a real
   * reference promT never needed (a promise settles through the FRAME
   * that owns it, never the reverse). `state` starts UNSTARTED, `out`/
   * `sent`/`retPark` at their type defaults — the emitter's job, same as
   * `%async.mint` starting a promise pending needs no argument saying so.
   * The wrapper still has to write `frame.%gen` back to the result
   * afterward (an ordinary `recordSet` — GEN_FIELD is a real frame field,
   * not part of this op) since the frame is built FIRST and $gen needs
   * that frame reference to exist before $gen itself can. */
  | { kind: "%gen.new"; frame: WExpr; resume: WExpr; type: IrType; loc: SrcLoc }
  /** The member read of `recv.<name>(...)` on a dynamic receiver, taken
   * out of its call (hoist.ts splitDynCallee): the emitter's own method
   * lookup, whose answer is null where the call is `invoke`'s to answer.
   * It stands only in the temp a SplitCallee's `member` names. */
  | { kind: "%dyn.method"; recv: WExpr; name: string; type: IrType; loc: SrcLoc }
  /** Is `value` (a union with a null or undefined arm, or a dynamic value)
   * null or undefined? The test `nullish` and `optChain` make, taken out of
   * them when a suspension splits the operator (conditional.ts). */
  | { kind: "%isNullish"; value: WExpr; type: IrType; loc: SrcLoc }
  /** EMITTER-ONLY, never built by this pass: a value the emitter already
   * holds in wasm local `index`, re-entered as an expression of `type` so
   * an IR operand evaluated once can be walked a second time under an
   * existing lowering (board #234's typed adoption re-walks
   * `dynCheck(<the scratch>)` on its non-promise path). */
  | { kind: "%wasm.scratch"; index: number; type: IrType; loc: SrcLoc };

/** Statement-position runtime seams: the two halves of a suspension
 * (register a waiter / enqueue the bare microtask hop), the two halves of
 * completion (fulfill / reject my own promise), and the re-entry check
 * that turns an awaited rejection back into an unwind. */
export type AsyncStmt =
  /** Register (frame, resume) as a waiter on `promise`; when it settles
   * the runtime enqueues a microtask calling resume(frame). */
  | { kind: "%async.subscribe"; promise: WExpr; frame: WExpr; resume: WExpr; loc: SrcLoc }
  /** Enqueue resume(frame) directly — `await <non-thenable>`'s one turn. */
  | { kind: "%async.hop"; frame: WExpr; resume: WExpr; loc: SrcLoc }
  /** `module.await`'s half-suspend: subscribe and RETURN when the
   * dependency is still pending, fall through when it has settled (the
   * module wait costs no promise job — see the header). */
  | { kind: "%async.subscribeIfPending"; promise: WExpr; frame: WExpr; resume: WExpr; loc: SrcLoc }
  /** awaitUnionExpr's suspend: the `promiseTag` arm subscribes, every
   * other (unit) arm hops. */
  | { kind: "%async.subscribeUnion"; value: WExpr; promiseTag: number; frame: WExpr; resume: WExpr; loc: SrcLoc }
  /** Fulfill my own promise (`value: null` = a void fulfillment). */
  | { kind: "%async.settle"; promise: WExpr; value: WExpr | null; loc: SrcLoc }
  /** `return <asyncDelegate>`: call the executor with the resolve and
   * reject closures of my own promise, which stays pending until one of
   * them runs. The executor's own throw rejects it. */
  | { kind: "%async.delegate"; promise: WExpr; executor: WExpr; settles: IrType; loc: SrcLoc }
  /** Reject my own promise with a caught-typed payload. */
  | { kind: "%async.reject"; promise: WExpr; caught: WExpr; loc: SrcLoc }
  /** If the awaited promise REJECTED: copy its payload into the
   * increment-10 exception cell and unwind (which lands in resume's own
   * catch, and so becomes this frame's rejection). Otherwise a no-op. */
  | { kind: "%async.rejectCheck"; promise: WExpr; loc: SrcLoc }
  /** Restore a parked THROW's snapshot (parkThrow's own `%pending.exc`
   * write — see its doc comment for why that snapshot is `excRef`
   * itself, never a fresh cell read) back into the exception cell, then
   * return UNCONDITIONALLY — no check needed, since this op just filled
   * the cell itself, and the resume function is always void. This is
   * `reraisePending`'s own THROW-kind re-raise, and it is NOT `rethrow`
   * (which reads a CAUGHT-typed LOCAL a wasm catch clause bound) for a
   * load-bearing reason: a finally that ITSELF suspends re-raises from a
   * LATER, SEPARATE resume invocation than the one whose catch clause
   * originally bound the exception — wasm locals are per-invocation, so
   * that binding is gone by the time re-raise runs (the null-pointer
   * crash this slice's own regression test caught). `snapshot` is
   * frame-resident (`%pending.exc`, written by parkThrow before the
   * suspend, read back here after) — a struct, not a local, so it
   * survives the invocation boundary the same way every other frame
   * field already does. The caller (genResume's own post-call
   * `emitPendingCheck`, unconditional after every resume call) is what
   * actually propagates the restored cell onward — this op's own job
   * ends at "cell restored, function returned". */
  | { kind: "%async.pendingUnwind"; snapshot: WExpr; loc: SrcLoc }
  /** rejectCheck for an awaited `Promise<T> | units` union: only the
   * `promiseTag` arm can carry a rejection. */
  | { kind: "%async.rejectCheckUnion"; value: WExpr; promiseTag: number; loc: SrcLoc }
  /** A module initializer's cache guard, the first statement of its
   * wrapper: a non-null global is the module's own evaluation promise, so
   * hand it straight back instead of evaluating twice. */
  | { kind: "%async.cacheCheck"; globalId: string; loc: SrcLoc }
  /** Mark a promise OBSERVED without reading it: a module evaluation
   * promise belongs to the loader, so its rejection is the program's
   * root-rejection exit and never an unhandled rejection. */
  | { kind: "%async.markHandled"; promise: WExpr; loc: SrcLoc }
  /** Allocate a body-boxed local's box, empty, into the wrapper's slot —
   * the one statement that lets a body box ride resume's env (see the
   * header). Its payload is struct.new_default's, which is bit for bit
   * what the sync `varDecl` of an uninitialized boxed local emits. */
  | { kind: "%async.boxInit"; localId: string; loc: SrcLoc }
  /** A generator's suspend: write `value` into $gen.out and set
   * $gen.state = SUSPENDED, ATOMICALLY (one seam, not two writes) — the
   * design doc's "yield at site k: ...write out; ...gen.state=SUSPENDED"
   * pair, combined the same way `%async.settle` combines "write the
   * fulfillment value" and "the promise is now fulfilled" into one op.
   * `value` is the RAW yieldT-typed operand (`null` for a bare `yield;`,
   * mirroring yieldExpr's own `value: IrExpr | null`) — NOT pre-retagged
   * into $gen.out's V representation. Retagging (dyn wrap, or a union
   * tag the pass has no way to know without reaching into $gen's backend
   * layout) is the emitter's job when it implements this op (the
   * producer-side emission slice of stage A2c — genResume's CONSUMER-side
   * emission, the state ladder, is stage A3; the two are independent
   * blockers, not the same step under two names), exactly how
   * `%async.settled`'s reader never needed the pass to know promT's tag
   * encoding either — same seam, same reason. */
  | { kind: "%gen.suspend"; gen: WExpr; value: WExpr | null; loc: SrcLoc }
  /** A generator re-entry's injection check — mirrors `%async.rejectCheck`'s
   * role exactly, generalized to three cases instead of one: reads
   * $gen.inject and branches. NEXT is a no-op (falls through — the
   * caller's `%gen.sent` read, emitted separately right after this in
   * lowerSuspension's resume state, is the whole observable effect).
   * THROW copies the CALLER-PREFILLED exception cell payload and unwinds
   * (the design doc: "the caller pre-filled the exception cell — mirror
   * of %async.rejectCheck" — genResume's throw mode fills the SAME
   * increment-10 pending-exception cell before calling resume, so this
   * op's THROW arm is rejectCheck's unwind with the fill already done
   * upstream, not repeated here). GENRET sets the GENRET cell KIND
   * (increment 10's cell grows this tag — carries no payload, retPark
   * already holds the value) and unwinds the SAME way. Both unwind arms
   * land in resume's own catch and its static routing table exactly like
   * any other exception — no new control-flow mechanism, just a new way
   * to ARRIVE at the existing one. This is the op stage B's finalizer
   * work builds on: a finalizer crossed by a GENRET unwind sees the SAME
   * cell kind at its own catch entry, which is why the design doc calls
   * catch's GENRET handling a "sentinel re-unwind prologue" rather than a
   * generator-specific special case. */
  | { kind: "%gen.injectCheck"; gen: WExpr; loc: SrcLoc }
  /** A generator's completion — `return v`'s rewrite target, and the
   * implicit `return;` a void-returning body falls off its end into.
   * Retags `value` (retT-typed, `null` for a void/absent return — the
   * SAME "raw operand, retagging is the emitter's job" contract
   * `%gen.suspend` documents) into $gen.out and sets $gen.state = DONE —
   * mirrors `%async.settle` exactly (write the completion value, mark
   * the channel settled), the return-statement counterpart to
   * `%gen.suspend`'s yield-statement one. Unlike suspend, there is no
   * re-entry to prepare for: DONE has nothing to restore, so this needs
   * no companion `frame.%state` write and no `%await<k>`-style slot —
   * `completion()`/`fellThrough()`'s generator branches emit ONLY this
   * plus a bare `return`, nothing else. */
  | { kind: "%gen.complete"; gen: WExpr; value: WExpr | null; loc: SrcLoc }
  /** GH #677: write $gen.retPark of a generator whose return channel is
   * VOID — the slot carries the value a body returned anyway (the IR
   * `return`'s `park`): `value` (V-typed, retagged into V like
   * `%gen.complete`'s, or a dyn kept as it is), "self" (the generator
   * itself: the mark of a value V has no arm for), or null (cleared).
   * Emitted just ahead of the return's own completion or finally detour,
   * so the last `return` that runs decides. */
  | { kind: "%gen.park"; gen: WExpr; value: WExpr | "self" | null; loc: SrcLoc }
  /** Set `$gen.state = DONE` alone — `out` UNTOUCHED, unlike `%gen.complete`.
   * catchArm's ONLY caller: the routing-table default's real-exception exit
   * (design doc: "real exception → state=DONE, LEAVE THE CELL SET, return"
   * — the cell is what carries the value onward, via `rethrow` right after
   * this op, so there is nothing for `out` to hold and writing it would be
   * a value nobody asked for, not merely a wasted write). The GENRET exit
   * needs no sibling of its own here: it reaches DONE through
   * `%gen.complete` already (see `%gen.retPark`'s doc comment), which
   * writes both `out` and `state` atomically the way a real `return v;`
   * does. */
  | { kind: "%gen.markDone"; gen: WExpr; loc: SrcLoc };

/** What the hoister puts beside a dynamic call's (`jsOp`) operands when a
 * suspension in its arguments parts the callee from the call: JS reads the
 * member before the arguments, and the emitter's call would read it after
 * the resumption. Both are references to temps. */
export interface SplitCallee {
  /** callMethod and callSpread's method form: the answer of `%dyn.method`. */
  member?: IrExpr;
  /** callFn with `recvThis`: the keyed read's receiver, the call's `this`
   * (args[0] is then the member already read, no longer the read). */
  boundRecv?: IrExpr;
}

/** The split callee a lowered `jsOp` carries (empty: the call is whole). */
export function splitCallee(e: WExpr): SplitCallee {
  return e as SplitCallee;
}

/** A statement of the lowered IR. SHALLOW by design — see the header:
 * nested bodies keep their `IrStmt[]` static type while carrying
 * `AsyncStmt`s at runtime, and consumers re-widen at every walk boundary. */
export type WStmt = IrStmt | AsyncStmt;

/** An expression of the lowered IR (shallow, exactly like WStmt). */
export type WExpr = IrExpr | AsyncExpr;

export interface WFunction extends Omit<IrFunction, "body"> {
  body: WStmt[];
}

export interface WModule extends Omit<IrModule, "functions"> {
  functions: WFunction[];
}

/** The lowered module seen as plain IR. Sound for every CONSUMER that
 * walks the JSON generically rather than switching on a closed union —
 * computeMayThrow is the one that matters, and its walk recurses through
 * unknown kinds by Object.keys. */
export function asIrModule(mod: WModule): IrModule {
  return mod as unknown as IrModule;
}

/** The shallow superset's two reconciliation points (see the header). A
 * body list built by this pass really does hold AsyncStmts; the IR node it
 * is stored on says IrStmt[]. */
export function widenBody(body: WStmt[]): IrStmt[] {
  return body as IrStmt[];
}

export function widenExpr(e: WExpr): IrExpr {
  return e as IrExpr;
}
