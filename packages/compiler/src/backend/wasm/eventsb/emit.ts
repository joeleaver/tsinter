/* EventsBuilder part: emit's snapshot dispatch over the general family.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  BUCKET_EHEAD,
  BUCKET_N,
  ENTRY_CLOS,
  ENTRY_THUNK,
  ENTRY_ONCE,
  ENTRY_FIRED,
  ENTRY_NEXT,
  EMITTER_REG,
} from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evEmitPart = {
  /* ── emit (general family) ────────────────────────────────────────── */

  /** `(root, name, args) -> i32(hadListeners)` — snapshot-before-dispatch
   * (scr_ee_emit_core, minus the once-removal and meta-fire steps not yet
   * built): entries invoke in list order, a listener throw stops the
   * pass. Snapshotting is a plain array copy — WasmGC keeps every
   * snapshotted entry alive regardless of concurrent live-list mutation,
   * so add-mid-emit waits (the snapshot predates it) and remove-mid-emit
   * still fires (the snapshot still holds the reference) for free. */
  emitDispatch(): number {
    return this.cachedRecursive(
      "emitDispatch",
      () =>
        this.mb.declareFunc(
          this.mb.funcType([this.deps.rootRef(), this.deps.strRef(), this.deps.dynArrRef()], [I32]),
          "%w.ee.emitDispatch",
        ),
      (idx) => {
      const c = new Code();
      const ROOT = 0, NAME = 1, ARGS = 2, REG = 3, B = 4, N = 5, SNAP = 6, I = 7, E = 8, SI = 9, LB = 10;
      const entryT = this.entryT();
      const snapArrType = this.mb.arrayType(this.entryRef(), true);
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localSet(REG);
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      // Snapshot: walk the live list into a fixed array of N entry refs.
      // block B_snap { loop L_snap { if (E==null) br 2 (exit B_snap);
      // ...; br 0 (continue L_snap) } } — br's target counts structured
      // constructs from the innermost: depth 0 is the `if` itself, depth
      // 1 the loop (branching a LOOP jumps to its TOP, not past it — the
      // reason the exit needs the wrapping block at depth 2).
      c.localGet(N);
      c.arrayNewDefault(snapArrType);
      c.localSet(SNAP);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.localSet(E);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(E);
      c.refIsNull();
      c.ifVoid();
      c.br(2);
      c.end();
      c.localGet(SNAP);
      c.localGet(I);
      c.localGet(E);
      c.arraySet(snapArrType);
      c.localGet(E);
      c.structGet(entryT, ENTRY_NEXT);
      c.localSet(E);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end(); // end L_snap
      c.end(); // end B_snap
      // Dispatch: call each snapshotted entry's thunk in order. Same
      // block+loop shape: `brIf(1)` (I>=N) is a DIRECT branch from the
      // loop's own body (no nested `if`), so depth 0 is the loop itself
      // (continue — never taken here) and depth 1 is the wrapping block
      // (exit) — correct with no `if` layer between.
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(SNAP);
      c.localGet(I);
      c.arrayGet(snapArrType);
      c.localSet(E);
      // once: fired ⇒ this call skips (nested emit already ran it);
      // not-yet-fired ⇒ mark fired and unlink from the LIVE bucket BEFORE
      // invoking (Node's wrapper.removeListener-before-body order) — the
      // live bucket is RE-FOUND by name rather than reusing `B`, since an
      // earlier once-removal in this same pass may have dropped and a
      // nested emit re-created it (scr_ee_emit_core's own discipline).
      c.i32Const(1);
      c.localSet(SI);
      c.localGet(E);
      c.structGet(entryT, ENTRY_ONCE);
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRY_FIRED);
      c.ifVoid();
      c.i32Const(0);
      c.localSet(SI);
      c.else_();
      c.localGet(E);
      c.i32Const(1);
      c.structSet(entryT, ENTRY_FIRED);
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(LB);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(REG);
      c.localGet(LB);
      c.localGet(E);
      c.i32Const(1); // honorReserved: once's auto-removal is a plain
      // removal, not removeAllListeners — a reserved bucket lingers.
      c.call(this.unlinkEntry());
      c.end();
      // A 'removeListener' meta listener may have just thrown (fired
      // from inside unlinkEntry) — leaves the exception pending and
      // skips invoking THIS entry's own callback (scr_ee_emit_core's
      // own "a removeListener meta listener threw" branch).
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.i32Const(0);
      c.localSet(SI);
      c.end();
      c.end();
      c.end();
      c.localGet(SI);
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRY_CLOS);
      c.localGet(ARGS);
      this.deps.vouchArgs(c);
      c.localGet(E);
      c.structGet(entryT, ENTRY_THUNK);
      c.callRef(this.deps.thunkSig());
      c.drop(); // the listener's own return value is never observed
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.br(3); // if=0,if(SI)=1,loop=2,block=3 — exit past the block
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end(); // end L_disp
      c.end(); // end B_disp
      c.i32Const(1);
      this.mb.setBody(
        idx,
        [this.regRef(), this.bucketRef(), I32,
          { kind: "ref", nullable: true, typeIndex: snapArrType }, I32, this.entryRef(), I32, this.bucketRef()],
        c.bytes(),
      );
      },
    );
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    emitDispatch: (typeof evEmitPart)["emitDispatch"];
  }
}
