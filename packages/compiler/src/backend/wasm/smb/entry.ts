/* FunctionLowering part: the entry: run (and the refusal that abandons
 * the function), the state split, the test-only entry points, and the
 * eligibility check.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrRecordShape, IrType } from "../../../ir/nodes.js";
import type { WStmt, WFunction } from "./wir.js";
import { anyNode, hasAwaitDyn, hasSelfRef, isTerminator } from "./predicates.js";
import { declCount } from "./box-sites.js";
import { AsyncBail } from "./bail.js";
import { FRAME_LOCAL, FRAME_ANY_LOCAL, EXC_LOCAL, GEN_LOCAL, HOIST_PREFIX } from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbEntryPart = {
  decline(kind: string): never {
    this.refuse(kind, this.fn.loc);
    throw new AsyncBail(kind);
  },

  run(): { wrapper: WFunction; resume: WFunction; frame: IrRecordShape } {
    // GATE LIFTED (A2c slice 5). The guard that used to sit here
    // (`fn:async:generator-wrapper-not-built`, unconditional for every
    // generator) is gone: buildWrapper/catchArm build correct IR
    // (slices 1-3) and the emitter accepts every `%gen.*` seam kind for
    // real (slices 4a-4b) — both preconditions the guard existed to wait
    // on are satisfied, so a real generator now runs this method for
    // real, the same as any async function always has.
    //
    // DEFERRAL, stated exactly (do not loosen this wording — it is the
    // increment's own boundary): this slice means GENERATOR BODIES
    // COMPILE AND THE WRAPPER IS LAZY. It does NOT mean generators WORK
    // on this backend. `.next()`/`.return()`/`.throw()` — genResume's
    // own CONSUMER-side state ladder — is stage A3, wholly unbuilt;
    // nothing a generator's body does once resumed is exercised by
    // anything reachable from compiled user code yet, only by the
    // structural/isolated tests this file and wasm-unions-validate.test.ts
    // already carry. AND yields in unhoistable/finalizer/switch/forof
    // positions decline under named `fn:generator:*` refusals
    // (`linearizationRefusal`) until their own machinery lands, never
    // under the `fn:async:*` names the shared position-checking would
    // otherwise report on a body with no `await` in it. Reading "gate
    // lifted" as "generators work" is exactly the miswording this
    // comment exists to prevent.
    this.checkEligible();
    this.buildFrameFields();
    this.splitStates();

    const frame: IrRecordShape = { id: this.frameShapeId, fields: this.frameFields };
    return { wrapper: this.buildWrapper(), resume: this.buildResume(), frame };
  },

  /** The state-splitting loop shared by run() and the test-only surface
   * below: eligibility already checked, frame fields already built: walk
   * the body into per-state statement lists and close every state that
   * fell off its own end. */
  splitStates(): void {
    // State 0 restores like any other entry. The wrapper never calls
    // resume with the arguments — it parks them in the frame's %l_ slots
    // and hands over the frame — so a param is an UNINITIALIZED local
    // until this runs. Skipping it would read the wasm default before the
    // first await, and (worse) the first suspend's save would write that
    // default back over the wrapper's copy for every later state. The
    // non-param locals restore from struct defaults here, which is what
    // their wasm locals already hold.
    const entry = this.newState();
    this.emit(entry, ...this.restores());
    this.lowerList(this.body, entry);
    // Every state must END: a switch case that runs off its body falls
    // through into the next state's. The one state that legitimately runs
    // off the end is where control leaves the body, and completing there
    // is exactly what falling off an async body means; the rest are join
    // states nothing branched to.
    for (const state of this.states) {
      if (!isTerminator(state[state.length - 1])) state.push(...this.fellThrough());
    }
  },

  /** TEST-ONLY (see the class's own export comment): the frame shape and
   * the raw per-state statement lists, WITHOUT buildResume/buildWrapper —
   * run()'s own guard above still refuses every generator at the
   * function boundary (the emitter's `%gen.*` seam ops are still unbuilt
   * — see the guard's own comment), so this stays the surface the
   * pass-level tests use rather than run() itself. This is how the A2b
   * yield-lowering tests verify the suspend/resume split (%gen.suspend/
   * %gen.injectCheck/%gen.sent) without depending on buildWrapper or
   * buildResume being reachable at all. Callable for an async function
   * too (nothing here is generator-specific), but the real entry point
   * (run()) is the one that matters for async — this exists for
   * generators specifically. */
  runFrameAndStatesForTest(): { frame: IrRecordShape; states: WStmt[][] } {
    this.checkEligible();
    this.buildFrameFields();
    this.splitStates();
    return { frame: { id: this.frameShapeId, fields: this.frameFields }, states: [...this.states] };
  },

  /** TEST-ONLY, same rationale as runFrameAndStatesForTest() above: the
   * wrapper alone. buildWrapper needs only checkEligible()'s side effects
   * (bodyBoxedIds/boxInits/locals) — it references neither
   * buildFrameFields()'s populated field list nor splitStates()'s state
   * graph, so this is the minimal path to it. This is how the A2c
   * lazy-wrapper tests verify %gen.new/frame.%gen-writeback/return-$gen
   * without depending on buildResume/catchArm or run()'s guard lifting. */
  buildWrapperForTest(): WFunction {
    this.checkEligible();
    return this.buildWrapper();
  },

  /** TEST-ONLY, same rationale again: resume alone (the routing table
   * included — catchArm's genType branch, A2c slice 3). Needs the full
   * checkEligible/buildFrameFields/splitStates sequence run() itself
   * runs, since buildResume reads `this.states` (splitStates' own
   * output) and catchArm reads `this.handlerOf`/`this.catchBindings`
   * (populated while splitStates lowers the body). This is how the
   * catchArm tests verify the GENRET fork (routing-table default) and
   * the sentinel prologue (catch-region arms) without run()'s guard
   * lifting — nothing about buildResume itself is unsafe for a generator
   * anymore (unlike buildWrapper before A2c slice 2, catchArm before
   * this slice), but the guard stays UP regardless: the emitter still
   * refuses every %gen.* seam kind by name, so a generator body that
   * reached the emitter today would still fail, just one level down. */
  buildResumeForTest(): WFunction {
    this.checkEligible();
    this.buildFrameFields();
    this.splitStates();
    return this.buildResume();
  },

  /* ── eligibility and the hoisting rewrite ────────────────────────────── */

  /** One phase: the checks that read the SOURCE body, then the rewrite
   * that gives every suspension a statement root of its own, then the
   * checks that read the rewritten body — checkPositions last, as the
   * verifier of the residue hoisting could not fix. */
  checkEligible(this: FunctionLowering): void {
    const fn = this.fn;
    // FENCE: `dyn.this`'s ambient-receiver bracket (dyn.ts's
    // thisPush/thisPop, wired around invoke()'s OBJ-dispatch and FUNC
    // apply/call arms) is a synchronous push-call-pop around exactly ONE
    // callFn() invocation — it assumes that call runs to completion
    // before the pop. A SUSPENDING call breaks that assumption on this
    // backend: calling a resumable function synchronously runs only
    // state 0 (this file's own wrapper/resume split, `run()` below) and
    // returns at the first await/yield, so the pop already ran by the
    // time the driver resumes the rest of the body. Resumption
    // (promises.ts's `drain()`) invokes the parked continuation
    // directly, never back through invoke()/callFn(), so nothing
    // re-establishes the receiver — a `dyn.this` read anywhere in a
    // suspendable body would see whatever the ambient stack happens to
    // hold at RESUME time, not the receiver its own call bound. That is
    // a silent wrong answer no exact-value pin on the synchronous case
    // would ever catch, and pre-this-fence every `this` read simply
    // refused outright (`libCall:dyn.this`) — so a suspendable body
    // reaching this point is a NEWLY OPENED miscompile window, not a
    // pre-existing one, and gets a loud, named refusal instead.
    //
    // C's native lane has no equivalent gap: fibers suspend/resume by
    // switching the OS stack under the call, so a fiber's own C call
    // frame — and the push/pop bracket sitting in it — never returns
    // until the async body is fully done, awaits included. There is
    // nothing to port here; this fence exists only because THIS
    // backend's suspension model (a materialized state machine driven
    // from outside) cannot make the same promise.
    //
    // Refuse the WHOLE body rather than proving a given read sits
    // before the first suspension point (conservative over clever, and
    // simpler than reasoning about a body hoisting/linearization has not
    // touched yet at this point in the pass): any `dyn.this` libCall
    // anywhere in a suspendable function's body — async or generator —
    // declines before any transformation runs.
    // One read IS safe in an ASYNC function (not a generator): its own
    // entry read of its receiver for its arrows' lexical `this` (GH #133
    // review, the frontend's lexThisEntry — `%lexthis` as the body's first
    // statement), which runs before the first await, inside the caller's
    // bracket. A generator's (or async generator's) body — that statement
    // included — first runs at the first next(), under whatever receiver
    // the next() caller has, so it stays fenced.
    const entry = fn.generator === undefined ? fn.body[0] as unknown as Record<string, unknown> | undefined : undefined;
    const entryRead = entry !== undefined && entry["kind"] === "varDecl" &&
      typeof entry["localId"] === "string" && (entry["localId"] as string).startsWith("%lexthis.");
    if (anyNode(entryRead ? fn.body.slice(1) : fn.body, (rec) => rec["kind"] === "libCall" && rec["fn"] === "dyn.this")) {
      this.decline("libCall:dyn.this:suspending");
    }
    // The initializer wrapper writes both caches by ASSIGNING the module
    // global (storeVar's "%g." namespace); a name that is not a global of
    // promise type would silently become a local write.
    for (const id of [fn.asyncCacheGlobal, fn.asyncCycleCacheGlobal]) {
      if (id === undefined) continue;
      const g = (this.mod.globals ?? []).find((c) => c.id === id);
      if (g === undefined || g.type.kind !== "promise") this.decline("fn:async:module-init-global");
    }
    if (
      fn.locals.some(
        (l) =>
          l.id === FRAME_LOCAL ||
          l.id === FRAME_ANY_LOCAL ||
          l.id === EXC_LOCAL ||
          l.id === GEN_LOCAL ||
          l.id.startsWith(HOIST_PREFIX),
      )
    ) {
      this.decline("fn:async:local-id-clash");
    }
    // Adoption: a promise settled WITH a promise. `await` of one would
    // read the inner promise back as the value (a miscompile), and an
    // async function returning one would settle with it.
    if (fn.returnType.kind === "promise") this.decline("fn:async:nested-promise");
    if (
      anyNode(fn.body, (rec) => {
        if (rec["kind"] !== "awaitExpr") return false;
        const t = (rec["value"] as { type?: IrType } | undefined)?.type;
        return t !== undefined && t.kind === "promise" && t.inner.kind === "promise";
      })
    ) {
      this.decline("fn:async:nested-promise");
    }
    if (hasAwaitDyn(fn.body)) this.decline("fn:async:await-dyn");
    if (hasSelfRef(fn.body)) this.decline("fn:async:self-ref");
    const captured = new Set((fn.captures ?? []).map((c) => c.localId));
    this.planBoxes(captured);
    // A `return` crossing a finally settles AFTER the finally runs. That
    // is no longer checked here: lowerStmt EXPLODES every statement whose
    // return crosses a finally (returnCrossesFinally), so the return
    // reaches completeOrPark, which parks the value and runs the finally
    // first — for a finally the linearization owns AND for one that would
    // otherwise be kept verbatim (INC-27 U4; board #173 was the linearized
    // half of this shape, silently skipping the finally).
    // Order-preserving hoisting: after this, every suspension the pass
    // accepts sits at the root of a statement's value slot.
    this.body = this.hoistList(fn.body);
    // ...and after THIS, no `varDecl` of a body box survives: each one is
    // the `assign` that fills the wrapper's box in place — except a box
    // declared inside a loop, whose `varDecl` is kept ON PURPOSE (it mints
    // the per-iteration box; see loopBoxIds). A declaration
    // the rewrite missed would mint a SECOND box in resume and fork the
    // binding the closures already captured — the one silent miscompile
    // this design admits, so it is CHECKED rather than argued. (planBoxes
    // proves there is exactly one declaration at a position the rewrite
    // reaches; reaching here means the two walks disagree, a pass bug.)
    this.body = this.rewriteBoxDecls(this.body);
    for (const id of this.bodyBoxedIds) {
      if (this.loopBoxIds.has(id)) continue;
      if (declCount(this.body, id) !== 0) {
        throw new Error(`async lowering: body box "${id}" kept its varDecl in "${fn.name}"`);
      }
    }
    this.saved = this.locals.filter((l) => l.boxed !== true && l.tdz !== true && !captured.has(l.id));
    if (this.saved.some((l) => l.type.kind === "void")) this.decline("fn:async:void-local");
    this.checkPositions(this.body);
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    decline: (typeof smbEntryPart)["decline"];
    run: (typeof smbEntryPart)["run"];
    splitStates: (typeof smbEntryPart)["splitStates"];
    runFrameAndStatesForTest: (typeof smbEntryPart)["runFrameAndStatesForTest"];
    buildWrapperForTest: (typeof smbEntryPart)["buildWrapperForTest"];
    buildResumeForTest: (typeof smbEntryPart)["buildResumeForTest"];
    checkEligible: (typeof smbEntryPart)["checkEligible"];
  }
}
