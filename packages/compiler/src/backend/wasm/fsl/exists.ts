/* FsLaddersBuilder part: fs.exists's callback check and the 0ms-timer
 * probe it schedules (the two-capture fire closure, existsFire).
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32, type FieldType } from "../module.js";
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslExistsPart = {
  /** The two-capture (path, cb) closure fs.existsChk schedules onto the
   * timer heap — built once, memoized: the struct SUBTYPES the base
   * void-closure type (doneClosFor's own shape, assembler/stream/done-clos.ts),
   * and the fire function is the C's `scr_fs_exists_fire`, ported. */
  existsFire(): { struct: number; fn: number } {
    if (this.existsFireShape !== null) return this.existsFireShape;
    const pair = this.deps.voidClosPair();
    const dynRefT = this.deps.dynRef();
    const PATH_FIELD = 1;
    const CB_FIELD = 2;
    const fields: FieldType[] = [
      { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
      { storage: dynRefT, mutable: false }, // PATH_FIELD
      { storage: dynRefT, mutable: false }, // CB_FIELD
    ];
    const struct = this.mb.subStructType("fsl:existsFire", fields, pair.clos);
    const fn = this.mb.declareFunc(pair.fn, "%w.fsl.existsFire");
    this.mb.declareFuncRef(fn); // referenced via `refFunc` at the schedule site below
    const made = { struct, fn };
    this.existsFireShape = made;

    const c = new Code();
    const SELF = 0; // param0: the closure ref, generically typed (pair.clos)
    const SELFT = 1;
    const PATH = 2;
    const CB = 3;
    const ANS = 4;
    const ARGS = 5;
    const dynT = this.deps.dynT();

    c.localGet(SELF);
    c.refCast(struct);
    c.localSet(SELFT);
    c.localGet(SELFT);
    c.structGet(struct, PATH_FIELD);
    c.localSet(PATH);
    c.localGet(SELFT);
    c.structGet(struct, CB_FIELD);
    c.localSet(CB);

    // ans = false, then: STR -> existsSyncHelper; BYTES -> a NAMED trap
    // (board #155, rev-29's CP1 review N-1: the input IS reachable —
    // existsChk's own gate schedules for STR OR BYTES, and a Buffer
    // path lowers fine (canConvertToDyn accepts bytes<u8>) — so a bare
    // `unreachable` here would be indistinguishable from a compiler
    // defect. No bytes-to-string decode primitive exists anywhere in
    // this backend today (grepped; none found), and a compile-time
    // refusal would be the better shape but needs the FORBID-PREFIX
    // frontend, so this loud runtime trap is the only in-scope form);
    // anything else (unreachable by construction: existsChk only ever
    // schedules this closure for STR/BYTES paths) falls through to
    // `false`.
    c.i32Const(0);
    c.localSet(ANS);
    c.localGet(PATH);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(PATH);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.deps.strType());
    c.call(this.deps.existsSyncHelper());
    c.localSet(ANS);
    c.else_();
    c.localGet(PATH);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.BYTES);
    c.i32Eq();
    c.ifVoid();
    this.deps.namedTrap(c, "fs.exists: a Buffer path has no bytes-to-string decode primitive in this backend (board #155)");
    c.end();
    c.end();

    c.f64Const(0);
    c.call(this.deps.dynArrNewLen());
    c.localSet(ARGS);
    c.localGet(ARGS);
    this.deps.boxBool(c, (cc) => cc.localGet(ANS));
    c.call(this.deps.arrPush());
    c.localGet(CB);
    c.localGet(ARGS);
    this.deps.pushStrLit(c, "the fs.exists callback");
    c.call(this.deps.callFn());
    c.drop();
    // No pending-exception check here: an uncaught throw from `cb` stays
    // set in the cell, and `tick()`'s own generic per-callback
    // `emitDeathCheck` (timers.ts) reports and traps AFTER this function
    // returns — the SAME generic path every OTHER timer callback dies
    // through, not a fs.exists-specific mechanism.
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: struct }, dynRefT, dynRefT, I32, this.deps.arrRef()], c.bytes());
    return made;
  },

  /** fs.existsChk(path, cb) -> dyn undefined (scr_fs_exists_async, :381).
   * cb-not-function is the ONE throwing arm; an unvalidatable path
   * answers `callback(false)` SYNCHRONOUSLY (Node's wart); otherwise the
   * real probe is scheduled on a 0ms timer via the two-capture closure
   * above. */
  existsChk(): number {
    return this.cached("existsChk", [this.deps.dynRef(), this.deps.dynRef()], [this.deps.dynRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const CB = 1;
      const K = 2;
      const ARGS = 3;
      const dynT = this.deps.dynT();
      const fire = this.existsFire();

      // (1) cb must be a function.
      c.localGet(CB);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwArgType(c, "cb", "of type function", (cc) => cc.localGet(CB));
      c.globalGet(this.deps.undefinedGlobal());
      c.return_();
      c.end();

      // (2) path kind decides sync-wart vs. real schedule.
      c.localGet(PATH);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      // REAL: build the two-capture closure and schedule it at 0ms.
      c.refFunc(fire.fn);
      c.localGet(PATH);
      c.localGet(CB);
      c.structNew(fire.struct);
      c.f64Const(0);
      c.call(this.deps.setTimeout());
      c.else_();
      // WART: callback(false) SYNCHRONOUSLY, no timer at all.
      c.f64Const(0);
      c.call(this.deps.dynArrNewLen());
      c.localSet(ARGS);
      c.localGet(ARGS);
      this.deps.boxBool(c, (cc) => cc.i32Const(0));
      c.call(this.deps.arrPush());
      c.localGet(CB);
      c.localGet(ARGS);
      this.deps.pushStrLit(c, "the fs.exists callback");
      c.call(this.deps.callFn());
      c.drop();
      c.end();

      c.globalGet(this.deps.undefinedGlobal());
      this.mb.setBody(idx, [I32, this.deps.arrRef()], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    existsFire: (typeof fslExistsPart)["existsFire"];
    existsChk: (typeof fslExistsPart)["existsChk"];
  }
}
