/* EventsBuilder part: the 'error' event's operations: whether it has a
 * listener, its dispatch, removeAllListeners('error'), listenerCount
 * (both forms) and off('error', cb).
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  EQ_REF,
  REG_ERRBUCKET,
  BUCKETERR_EHEAD,
  BUCKETERR_N,
  ENTRYERR_CLOS,
  ENTRYERR_THUNK,
  ENTRYERR_ONCE,
  ENTRYERR_FIRED,
  ENTRYERR_NEXT,
  EMITTER_REG,
} from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evErrorOpsPart = {
  /** `(root) -> i32` — is there at least one 'error' listener right now
   * (scr_ee_has(reg,"error"), the emitError throw-vs-dispatch gate)?
   * No registry yet ⇒ no bucket yet ⇒ false, without allocating one. */
  hasErrorListeners(): number {
    return this.cached("hasErrorListeners", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [I32]), "%w.ee.hasErrorListeners");
      const c = new Code();
      const ROOT = 0, REG = 1, EB = 2;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(EB);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.i32Const(0);
      c.i32GtS();
      this.mb.setBody(idx, [this.regRef(), this.bucketErrRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, err) -> void` — dispatches to every 'error' listener, snap-
   * shot-before-dispatch with the SAME once-guard/re-find-and-unlink
   * discipline as the general family's emitDispatch (mirrored, not
   * shared, since the two thunk signatures differ). The caller (emitter.
   * ts) has already established `hasErrorListeners` is true. */
  errDispatch(): number {
    return this.cached("errDispatch", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef()], []), "%w.ee.errDispatch");
      const c = new Code();
      const ROOT = 0, ERR = 1, REG = 2, EB = 3, N = 4, SNAP = 5, I = 6, E = 7, SI = 8, LEB = 9;
      const entryT = this.entryErrT();
      const snapArrType = this.mb.arrayType(this.entryErrRef(), true);
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localSet(REG);
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localSet(EB);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(N);
      c.arrayNewDefault(snapArrType);
      c.localSet(SNAP);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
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
      c.structGet(entryT, ENTRYERR_NEXT);
      c.localSet(E);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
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
      c.i32Const(1);
      c.localSet(SI);
      c.localGet(E);
      c.structGet(entryT, ENTRYERR_ONCE);
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRYERR_FIRED);
      c.ifVoid();
      c.i32Const(0);
      c.localSet(SI);
      c.else_();
      c.localGet(E);
      c.i32Const(1);
      c.structSet(entryT, ENTRYERR_FIRED);
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(LEB);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(LEB);
      c.localGet(E);
      c.call(this.errUnlinkEntry());
      c.end();
      // A 'removeListener' meta listener may have just thrown — skip
      // invoking THIS entry (mirrors emitDispatch's identical guard).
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
      c.structGet(entryT, ENTRYERR_CLOS);
      c.localGet(ERR);
      c.localGet(E);
      c.structGet(entryT, ENTRYERR_THUNK);
      c.callRef(this.errThunkSig());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.br(3);
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.regRef(), this.bucketErrRef(), I32,
          { kind: "ref", nullable: true, typeIndex: snapArrType }, I32, this.entryErrRef(), I32, this.bucketErrRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(root) -> void` — removeAllListeners("error") / the error half of
   * the whole-emitter wipe: reset the one bucket to empty (a plain
   * struct.new — cheaper than walking and unlinking one at a time, and
   * observably identical since no 'removeListener' meta-listener can
   * exist yet — see the general family's own scope note). No-op if the
   * registry or bucket was never created. */
  errRemoveAll(): number {
    return this.cached("errRemoveAll", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.ee.errRemoveAll");
      const c = new Code();
      const ROOT = 0, REG = 1;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      // STAGE C PASS 2: null it out — genuinely GONE, matching
      // errUnlinkEntry's own last-listener fix and bucketDrop's
      // main-chain precedent — rather than replacing it with a fresh
      // struct that stays non-null (the OLD behavior here). A lingering
      // non-null bucket is invisible to namesArr() only because it
      // checks BUCKETERR_N too, but a LATER re-add would still reuse it
      // (errBucketEnsure's own "already non-null" check) and inherit a
      // stale seq stamped at THIS removeAllListeners('error') call
      // instead of a fresh one at the actual re-registration.
      c.localGet(REG);
      c.refNull(this.bucketErrT());
      c.structSet(this.regT(), REG_ERRBUCKET);
      this.mb.setBody(idx, [this.regRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> f64` — listenerCount("error"). */
  errCountOf(): number {
    return this.cached("errCountOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [F64]), "%w.ee.errCountOf");
      const c = new Code();
      const ROOT = 0, REG = 1, EB = 2;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(EB);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.f64ConvertI32U();
      c.end();
      c.end();
      this.mb.setBody(idx, [this.regRef(), this.bucketErrRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, cb) -> f64` — listenerCount("error", fn). */
  errCountFnOf(): number {
    return this.cached("errCountFnOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), EQ_REF], [F64]), "%w.ee.errCountFnOf");
      const c = new Code();
      const ROOT = 0, CB = 1, REG = 2, EB = 3, E = 4, N = 5;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(EB);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(N);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.localSet(E);
      c.block();
      c.loop();
      c.localGet(E);
      c.refIsNull();
      c.brIf(1);
      c.localGet(E);
      c.call(this.errEntryIdentity());
      c.localGet(CB);
      c.refEq();
      c.ifVoid();
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.localSet(N);
      c.end();
      c.localGet(E);
      c.structGet(this.entryErrT(), ENTRYERR_NEXT);
      c.localSet(E);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.f64ConvertI32U();
      this.mb.setBody(idx, [this.regRef(), this.bucketErrRef(), this.entryErrRef(), I32], c.bytes());
      return idx;
    });
  },

  /** `(root, cb) -> void` — off("error", cb) / removeListener: the LAST
   * matching occurrence leaves (mirrors removeLast). */
  errRemoveLast(): number {
    return this.cached("errRemoveLast", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), EQ_REF], []), "%w.ee.errRemoveLast");
      const c = new Code();
      const ROOT = 0, CB = 1, REG = 2, EB = 3, E = 4, MATCH = 5;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(EB);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.refNull(this.entryErrT());
      c.localSet(MATCH);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.localSet(E);
      c.block();
      c.loop();
      c.localGet(E);
      c.refIsNull();
      c.brIf(1);
      c.localGet(E);
      c.call(this.errEntryIdentity());
      c.localGet(CB);
      c.refEq();
      c.ifVoid();
      c.localGet(E);
      c.localSet(MATCH);
      c.end();
      c.localGet(E);
      c.structGet(this.entryErrT(), ENTRYERR_NEXT);
      c.localSet(E);
      c.br(0);
      c.end();
      c.end();
      c.localGet(MATCH);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ROOT);
      c.localGet(EB);
      c.localGet(MATCH);
      c.call(this.errUnlinkEntry());
      this.mb.setBody(idx, [this.regRef(), this.bucketErrRef(), this.entryErrRef(), this.entryErrRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    hasErrorListeners: (typeof evErrorOpsPart)["hasErrorListeners"];
    errDispatch: (typeof evErrorOpsPart)["errDispatch"];
    errRemoveAll: (typeof evErrorOpsPart)["errRemoveAll"];
    errCountOf: (typeof evErrorOpsPart)["errCountOf"];
    errCountFnOf: (typeof evErrorOpsPart)["errCountFnOf"];
    errRemoveLast: (typeof evErrorOpsPart)["errRemoveLast"];
  }
}
