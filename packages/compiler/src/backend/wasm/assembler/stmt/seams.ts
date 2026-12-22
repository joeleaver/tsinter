/* Assembler part: walkStmt's arms for the resumable lowering's seam ops
 * (%async.* and %gen.*).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { typeKey } from "../../../../ir/nodes.js";
import { PROM_OBSERVED, PROM_STATE } from "../../promisesb/fields.js";
import { EQ_HEAP, GEN_DONE, GEN_SUSPENDED, INJECT_GENRET } from "../../generators.js";
import type { ValType } from "../../module.js";
import type { WStmt } from "../../smb/wir.js";
import { EXC_GENRET } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import { isTypedDynResolution } from "../state.js";

export const stmtSeamsPart = {
  /** walkStmt's arms for the resumable lowering's seam ops (%async.* and
   * %gen.*): a segment of its switch (unit E12 cut it into ordered
   * segments). walkStmt routes each of this switch's labels here. */
  walkStmtSeams(s: WStmt): void {
    const code = this.fn.code;
    switch (s.kind) {

      /* ── the resumable lowering's runtime seam (statemachine.ts) ──── */

      /** Park (resume, frame) on the awaited promise — or, when it has
       * already settled, spend the one microtask turn anyway. */
      case "%async.subscribe":
        this.walkExpr(s.promise);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        return;

      /** `await <non-thenable>`: no promise, just the turn. */
      case "%async.hop":
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.hop());
        return;

      /** The loader's dependency wait (`module.await`): park ONLY on a
       * pending dependency. A settled one falls through and the state
       * machine drops into its resume state through the dispatch loop, so
       * the importer continues in the same turn — ECMAScript's internal
       * module wait costs no promise job (statemachine.ts's header). */
      case "%async.subscribeIfPending": {
        const p = this.acquireScratch(this.proms.promRef());
        this.walkExpr(s.promise);
        code.localSet(p);
        code.localGet(p);
        code.structGet(this.proms.promT, PROM_STATE);
        code.i32Eqz();
        this.openIf();
        code.localGet(p);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        code.return_();
        this.close();
        this.releaseScratch(this.proms.promRef(), p);
        return;
      }

      /** A module initializer's cache guard — the first statement of its
       * wrapper. A non-null global is this module's own evaluation
       * promise (already evaluating, or evaluated): hand it back instead
       * of running the body a second time. */
      case "%async.cacheCheck": {
        const g = this.globalById.get(s.globalId);
        if (g === undefined) throw new Error(`async cache global "${s.globalId}" not in module`);
        const index = this.globalIndex(g, s.loc);
        code.globalGet(index);
        code.refIsNull();
        code.i32Eqz();
        this.openIf();
        code.globalGet(index);
        code.return_();
        this.close();
        return;
      }

      /** A body-boxed local's box, made in the SPAWN WRAPPER so resume can
       * capture it (statemachine.ts's BOXES THE BODY OWNS). Bit for bit
       * the initializer-free `varDecl` above — struct.new_default leaves a
       * ref payload null, which is also the TDZ sentinel — and the body's
       * declaration is the `assign` that fills it through the box. */
      case "%async.boxInit": {
        const local = this.fn.localById.get(s.localId);
        if (local?.boxed !== true) throw new Error(`%async.boxInit on non-boxed local "${s.localId}"`);
        code.structNewDefault(this.boxTypeForLocal(local));
        this.rawSlotSet(s.localId);
        return;
      }

      /** The loader owns a module evaluation promise: its rejection is the
       * program's root-rejection exit, never an unhandled rejection, so it
       * is observed the moment it exists. */
      case "%async.markHandled":
        this.walkExpr(s.promise);
        code.i32Const(1);
        code.structSet(this.proms.promT, PROM_OBSERVED);
        return;

      /** Fulfil my own promise. The value's STATIC type picks the payload
       * slot, emitThrowValue's dispatch exactly — the two share the cell's
       * encoding, which is what lets a rejection copy across field-wise. */
      case "%async.settle":
        // Board #234: a TYPED `return x` with `x` an `any` adopts a held
        // promise before the cast (emitTypedDynSettle).
        if (isTypedDynResolution(s.value) && this.emitTypedDynSettle(s.promise, s.value, s.loc)) return;
        // A dyn-typed fulfilment (an async function's `return x` with `x`
        // an `any`) may be a promise to adopt — settle's prologue does it.
        if (s.value !== null && (s.value.type.kind === "jsval" || s.value.type.kind === "dyn")) this.needSettleAdopt();
        this.walkExpr(s.promise);
        this.emitPayload(this.settled(s.value, s.loc), "settle", s.loc);
        code.i32Const(1);
        code.call(this.proms.settle());
        return;

      case "%async.delegate": {
        const own = this.acquireScratch(this.proms.promRef());
        this.walkExpr(s.promise);
        code.localSet(own);
        this.emitExecutorCall(own, s.executor, "expr:asyncDelegate", s.loc);
        this.releaseScratch(this.proms.promRef(), own);
        return;
      }

      /** Reject my own promise with a caught snapshot: the three slots
       * move over unread — a rejection payload IS a thrown payload. */
      case "%async.reject": {
        const exc = this.exc();
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(s.caught);
        code.localSet(c);
        this.walkExpr(s.promise);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.i32Const(2);
        code.call(this.proms.settle());
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /** Re-entry after an await: a REJECTED promise re-throws here —
       * observe it (it is handled, by this frame), copy the payload into
       * the exception cell (kind LAST, the commit) and unwind, which lands
       * in resume's own catch and becomes this frame's rejection. */
      case "%async.rejectCheck": {
        const pr = this.acquireScratch(this.proms.promRef());
        this.walkExpr(s.promise);
        code.localSet(pr);
        this.emitRejectCheckOn(pr);
        this.releaseScratch(this.proms.promRef(), pr);
        return;
      }

      /** awaitUnionExpr's suspend over `Promise<T> | units`: the promise
       * arm parks on its promise, every other arm is a unit and takes the
       * plain `await <non-thenable>` hop. One tag read decides. */
      case "%async.subscribeUnion": {
        const arm = this.awaitUnionArm(s.value, s.promiseTag, s.loc);
        if (arm === null) return;
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(s.value);
        code.localSet(u);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.i32Const(s.promiseTag);
        code.i32Eq();
        this.openIf();
        code.localGet(u);
        code.refCast(arm);
        code.structGet(arm, 1);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        code.else_();
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.hop());
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /** The same re-entry check for a union-armed await. Only the promise
       * arm can carry a rejection; a unit arm resumed through the hop and
       * has nothing to check. */
      case "%async.rejectCheckUnion": {
        const arm = this.awaitUnionArm(s.value, s.promiseTag, s.loc);
        if (arm === null) return;
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(s.value);
        code.localSet(u);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.i32Const(s.promiseTag);
        code.i32Eq();
        this.openIf();
        const pr = this.acquireScratch(this.proms.promRef());
        code.localGet(u);
        code.refCast(arm);
        code.structGet(arm, 1);
        code.localSet(pr);
        this.emitRejectCheckOn(pr);
        this.releaseScratch(this.proms.promRef(), pr);
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /** A generator's suspend: retag `value` into $gen.out
       * (emitGenOutValue — shared with %gen.complete, see its own doc
       * comment) and set $gen.state = SUSPENDED, ATOMICALLY (one seam,
       * not two writes — the design doc's own framing, mirrored from
       * `%async.settle`'s "write the value, mark the channel settled"
       * pairing). `genKey` is a stable per-triple string, never a
       * unionId genResultRecord minted — unions.ts's own doc has the
       * "structural, not nominal" reasoning for why that is safe. */
      case "%gen.suspend": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        this.emitGenOutValue(s.value, info, `gen.out:${typeKey(s.gen.type)}`, s.loc);
        code.structSet(info.struct, info.idx.out);
        code.localGet(g);
        code.i32Const(GEN_SUSPENDED);
        code.structSet(info.struct, info.idx.state);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** A generator's completion — `return v`'s rewrite target and the
       * implicit `return;` a void-returning body falls off its end into.
       * Same retag as `%gen.suspend` (emitGenOutValue), state=DONE
       * instead of SUSPENDED, no re-entry to prepare for (DONE has
       * nothing to restore — statemachine.ts's own doc comment on this
       * op). */
      case "%gen.complete": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        this.emitGenOutValue(s.value, info, `gen.out:${typeKey(s.gen.type)}`, s.loc);
        code.structSet(info.struct, info.idx.out);
        code.localGet(g);
        code.i32Const(GEN_DONE);
        code.structSet(info.struct, info.idx.state);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** GH #677: the parked return value of a VOID return channel
       * (wir.ts). The slot is an eqref (GeneratorBuilder): a $dyn, a V
       * value, or the generator itself as the no-arm mark. */
      case "%gen.park": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        this.walkExpr(s.gen);
        if (s.value === null) code.refNull(EQ_HEAP);
        else if (s.value === "self") this.walkExpr(s.gen);
        else if (s.value.type.kind === "dyn") this.walkExpr(s.value);
        else this.emitGenOutValue(s.value, info, `gen.out:${typeKey(s.gen.type)}`, s.loc);
        code.structSet(info.struct, info.idx.retPark);
        return;
      }

      /** A generator re-entry's injection check (statemachine.ts's own
       * doc comment has the full design). GENRET carries no payload of
       * its own — unlike THROW, whose cell genResume pre-fills before
       * calling resume — so this writes the tag itself, then both arms
       * share ONE unwind: `emitPendingCheck()`, the SAME pending-flag
       * check every may-throw call site already gets, reused rather than
       * duplicated (NEXT leaves the cell at 0, so it is a no-op there —
       * the three-way branch the design doc describes collapses to one
       * conditional tag-write plus one always-run check). */
      case "%gen.injectCheck": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        code.structGet(info.struct, info.idx.inject);
        code.i32Const(INJECT_GENRET);
        code.i32Eq();
        this.openIf();
        code.i32Const(EXC_GENRET);
        code.globalSet(this.exc().kindG);
        this.close();
        this.releaseScratch(this.gens.genRef(info), g);
        this.emitPendingCheck();
        return;
      }

      /** Stage B's finally re-raise (statemachine.ts's own doc comment
       * has the full "why not rethrow" story): restore `snapshot`
       * (parkThrow's own `%pending.exc` — the routing table's OWN
       * `excRef`, moved into frame storage verbatim, never a fresh cell
       * read; parkThrow's doc comment has the "why not" for that one)
       * back into the exception cell — the same four globals a wasm
       * catch's own binding reads, same order, mirroring `rethrow`'s own
       * "read a snapshot, write the cell" shape exactly, just sourced
       * from a frame field instead of EXC_LOCAL — then return directly:
       * no check needed, since this op just filled the cell itself, and
       * nothing here needs to re-enter catchArm's own routing (that
       * decision is already made — see this op's own AsyncStmt doc
       * comment for why a direct return, not `emitUnwind()`, is correct
       * here specifically). */
      case "%async.pendingUnwind": {
        const exc = this.exc();
        const snapshotRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.caughtT };
        const c = this.acquireScratch(snapshotRef);
        this.walkExpr(s.snapshot);
        code.localSet(c);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.globalSet(exc.f64G);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.globalSet(exc.refG);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.globalSet(exc.preG);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.globalSet(exc.kindG);
        this.releaseScratch(snapshotRef, c);
        // A DIRECT return, not `emitUnwind()`: this op only ever runs as
        // PART OF reraisePending's own dispatch, which has ALREADY made
        // the routing decision (there is nothing left for catchArm's
        // table to decide by branching into it again) — `emitUnwind()`'s
        // generic `tryStack`-aware branch is for a call site that MIGHT
        // throw, checked afterward; here the cell is DEFINITELY pending,
        // by construction, so the only correct next step is resume
        // exiting immediately, leaving the JUST-RESTORED cell for
        // genResume's own caller-side pending check (emitResumeCallAndResult's
        // unconditional emitPendingCheck, after every resume call) to
        // detect and propagate — the SAME two-step "callee sets the
        // cell and returns, caller checks after" shape every other
        // may-throw site in this file already uses. Resume is always
        // VOID (resumeType's own signature), so no value to push.
        code.return_();
        return;
      }

      /** catchArm's real-exception exit (A2c slice 3): `$gen.state = DONE`
       * alone, `out` untouched — the cell carries the value onward via
       * `rethrow` right after this op in every caller, so there is
       * nothing here for `out` to hold. */
      case "%gen.markDone": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        this.walkExpr(s.gen);
        code.i32Const(GEN_DONE);
        code.structSet(info.struct, info.idx.state);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkStmtSeams: (typeof stmtSeamsPart)["walkStmtSeams"];
  }
}
