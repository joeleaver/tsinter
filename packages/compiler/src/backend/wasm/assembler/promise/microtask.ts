/* Assembler part: timers.queueMicrotask over the promise queue: the
 * mtFrame shape's record info, the shared resume closure, and the
 * typed and dyn enqueue helpers.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import { MT_FRAME_SHAPE_ID, MT_CLOS_TYPE } from "../consts/microtask.js";
import type { PlainRecordInfo } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseMicrotaskPart = {
  mtFrameInfo(): PlainRecordInfo {
    if (this.mtFrameInfoCache !== null) return this.mtFrameInfoCache;
    const id = MT_FRAME_SHAPE_ID;
    if (!this.recordShapes.has(id)) {
      this.recordShapes.set(id, { id, fields: [{ name: "clos", type: MT_CLOS_TYPE }] });
    }
    const info = this.plainRecordInfo(id, undefined, false);
    if (info === null) throw new Error("wasm emitter bug: mtFrame's own synthesized shape failed to resolve");
    this.mtFrameInfoCache = info;
    return info;
  },

  /** `%w.async.mtResume(self, frame)` — `resumeClosPair()`'s own
   * signature exactly (drain()'s own call convention, promises.ts:571-
   * 581: `self` is the closure's own env, arg0; `frame` the parked
   * frame). Zero captures: `self` is never read. Frame-casts, unwraps
   * `clos`, calls it; a throw is drain's OWN invariant violation
   * ("a resume never returns with the exception cell set") answered
   * exactly like S007/S010's own uncaught report — a queued
   * microtask's throw IS genuinely Node's uncaughtException, not an
   * internal refusal, so this reuses `reportUncaughtHelper` directly
   * (NOT `emitPendingCheck`/`emitUnwind` — the SAME "own Code buffer,
   * own local numbering" hazard url.ts's own `throwTypeError` dep
   * comment documents: `reportUncaughtHelper` has no `this.fn`
   * dependency at all, safe to call from here; `emitUnwind` does). */
  mtResumeHelper(): number {
    if (this.mtResumeFunc !== null) return this.mtResumeFunc;
    const resumePair = this.resumeClosPair();
    const frameInfo = this.mtFrameInfo();
    const userPair = this.closSigFor(MT_CLOS_TYPE, undefined);
    if (userPair === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no closure representation");
    // `resumePair.fn`'s OWN type index — NOT a fresh `funcType([selfRef,
    // frameRef], [])`: `closPairFor` builds `clos`/`fn` as a mutually-
    // recursive pair via `recGroup2`, a DIFFERENT interning table than
    // `funcType`'s own, so a structurally-identical-looking fresh type
    // is NOT the same type-section entry `struct.new`'s field-0 check
    // (a NOMINAL match, not structural) actually needs.
    const idx = this.mb.declareFunc(resumePair.fn, "%w.async.mtResume");
    this.mtResumeFunc = idx;
    const c = new Code();
    // arg0 ("self", the resume closure's own env) is never read — the
    // resume closure has zero captures, so its own env carries nothing
    // this function needs (unlike doneClos:*'s SELF at ~3747, which IS
    // read to unwrap real captured state). No local constant for it
    // (F-2: this file's lint config has no unused-var ignore pattern —
    // `_SELF` still flags — so slot 0 is just a comment, not a name).
    const FRAME = 1;
    const USERCLOS = 2;
    const userClosRef: ValType = { kind: "ref", nullable: true, typeIndex: userPair.clos };
    c.localGet(FRAME);
    c.refCast(frameInfo.struct);
    const closField = frameInfo.fieldIndex.get("clos");
    if (closField === undefined) throw new Error("wasm emitter bug: mtFrame has no 'clos' field");
    c.structGet(frameInfo.struct, closField);
    c.localSet(USERCLOS);
    c.localGet(USERCLOS); // arg0: the user closure itself
    c.localGet(USERCLOS);
    c.structGet(userPair.clos, 0);
    this.emitHeard(c, 1);
    c.callRef(userPair.fn);
    // drain's invariant: never return with the cell set. Print + trap
    // (S007's own reporter) instead of the normal catchable unwind. NOT
    // `this.openIf()`/`this.close()` (the SAME "own Code buffer" hazard
    // url.ts's own throwTypeError dep comment documents — those helpers
    // emit into `this.fn.code`, whatever function is "current" at
    // module-build time, never this hand-built function's own `c`):
    // plain, direct calls on `c` instead.
    c.globalGet(this.exc().kindG);
    c.ifVoid();
    c.call(this.reportUncaughtHelper());
    c.end();
    this.mb.setBody(idx, [userClosRef], c.bytes());
    return idx;
  },

  mtEnqueueHelper(): number {
    if (this.mtEnqueueFunc !== null) return this.mtEnqueueFunc;
    const userPair = this.closSigFor(MT_CLOS_TYPE, undefined);
    if (userPair === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no closure representation");
    const userClosRef: ValType = { kind: "ref", nullable: true, typeIndex: userPair.clos };
    const resumePair = this.resumeClosPair();
    const frameInfo = this.mtFrameInfo();
    const idx = this.mb.declareFunc(this.mb.funcType([userClosRef], []), "%w.async.mtEnqueue");
    this.mtEnqueueFunc = idx;
    const c = new Code();
    const CLOS = 0;
    const resumeIdx = this.mtResumeHelper();
    this.mb.declareFuncRef(resumeIdx); // a ref.func target must be pre-declared (the "closure" IR case's own precedent)
    c.refFunc(resumeIdx);
    c.structNew(resumePair.clos);
    c.localGet(CLOS);
    c.structNew(frameInfo.struct);
    c.call(this.proms.hop());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  mtEnqueueDynHelper(): number {
    if (this.mtEnqueueDynFunc !== null) return this.mtEnqueueDynFunc;
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], []), "%w.async.mtEnqueueDyn");
    this.mtEnqueueDynFunc = idx;
    const c = new Code();
    const V = 0;
    c.localGet(V);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Ne();
    c.ifVoid();
    this.emitSetCellError(
      c,
      "%TypeError",
      "TypeError",
      (cc) => {
        this.pushStrLitInto(cc, 'The "callback" argument must be of type function. Received ');
        cc.localGet(V);
        cc.call(this.dyn.specificType());
        cc.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    c.return_();
    c.end();
    const check = this.dynCheckHelper(MT_CLOS_TYPE, undefined);
    if (check === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no dynCheck representation");
    c.localGet(V);
    c.refNull(this.dyn.pathT());
    c.call(check);
    c.call(this.mtEnqueueHelper());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    mtFrameInfo: (typeof promiseMicrotaskPart)["mtFrameInfo"];
    mtResumeHelper: (typeof promiseMicrotaskPart)["mtResumeHelper"];
    mtEnqueueHelper: (typeof promiseMicrotaskPart)["mtEnqueueHelper"];
    mtEnqueueDynHelper: (typeof promiseMicrotaskPart)["mtEnqueueDynHelper"];
  }
}
