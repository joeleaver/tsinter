/* EventsBuilder part: the 'error' event's dedicated bucket: its lazy
 * creation, an entry's append and identity, and one entry's unlink.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import {
  EQ_HEAP,
  EQ_REF,
  REG_ERRBUCKET,
  BUCKETERR_EHEAD,
  BUCKETERR_ETAIL,
  BUCKETERR_N,
  BUCKETERR_RESERVED,
  ENTRYERR_CLOS,
  ENTRYERR_ORIG,
  ENTRYERR_NEXT,
  EMITTER_REG,
} from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evErrorBucketPart = {
  /* ── the 'error' bucket (direct-reference family) ─────────────────────
   * KNOWN GAP, named rather than silent: eventNames()/countOf/countFnOf
   * above walk ONLY the general chain, so `eventNames()`/`listenerCount`
   * over the literal name "error" do not see this bucket — the dispatch
   * site (emitter.ts) fences those two specific paths for the literal
   * name "error" rather than answering a wrong count/list. Every op an
   * ACTUAL stage-A corpus claim needs over 'error' (on/off/emit/
   * emitError/removeAllListeners, both forms) IS implemented here. */

  /** `(root, reserved) -> bucketErr` — lazily creates the registry AND
   * the one error bucket (scr_ee_reg_ensure + the bucket's own first-
   * touch). `reserved` only matters on CREATE, mirroring bucketEnsure's
   * own header exactly: a stream's own construction pre-creates the
   * err-bucket with `reserved=true` (BUCKETERR_RESERVED's own header —
   * 'error' rides the err-bucket, not the main chain, for its own
   * reserved-rank story); every ordinary `.on('error', ...)`/`.once(...)`
   * registration (errEntryAppend's call site) passes `false`. */
  errBucketEnsure(): number {
    return this.cached("errBucketEnsure", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.rootRef(), I32], [this.bucketErrRef()]),
        "%w.ee.errBucketEnsure",
      );
      const c = new Code();
      const ROOT = 0, RESERVED = 1, REG = 2;
      c.localGet(ROOT);
      c.call(this.regEnsure());
      c.localSet(REG);
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.refIsNull();
      c.ifVoid();
      c.localGet(REG);
      c.refNull(this.entryErrT());
      c.refNull(this.entryErrT());
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(REG);
      c.call(this.nextSeq());
      c.localGet(RESERVED);
      c.structNew(this.bucketErrT());
      c.structSet(this.regT(), REG_ERRBUCKET);
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      this.mb.setBody(idx, [this.regRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, clos, thunk, once, prepend) -> void` — the 'error' bucket's
   * own insert (mirrors entryAppend structurally, newListener-before-add
   * included; leak-warning is NOT yet built, same scope note as the
   * general family). */
  errEntryAppend(): number {
    return this.cached("errEntryAppend", () => {
      const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.errThunkSig() };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.rootRef(), EQ_REF, thunkRef, I32, I32], []),
        "%w.ee.errEntryAppend",
      );
      const c = new Code();
      const ROOT = 0, CLOS = 1, THUNK = 2, ONCE = 3, PREPEND = 4, EB = 5, E = 6;
      c.localGet(ROOT);
      this.deps.lit(c, "error");
      c.refNull(EQ_HEAP);
      c.call(this.fireMetaHelper("newListener"));
      c.localGet(ROOT);
      c.i32Const(0); // reserved: ordinary registration never creates one
      c.call(this.errBucketEnsure());
      c.localSet(EB);
      c.localGet(CLOS);
      c.localGet(THUNK);
      c.refNull(EQ_HEAP);
      c.localGet(ONCE);
      c.i32Const(0);
      c.refNull(this.entryErrT());
      c.structNew(this.entryErrT());
      c.localSet(E);
      c.localGet(PREPEND);
      c.ifVoid();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.refIsNull();
      c.ifVoid();
      c.localGet(EB);
      c.localGet(E);
      c.structSet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.else_();
      c.localGet(E);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.structSet(this.entryErrT(), ENTRYERR_NEXT);
      c.end();
      c.localGet(EB);
      c.localGet(E);
      c.structSet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.else_();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(EB);
      c.localGet(E);
      c.structSet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.else_();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.localGet(E);
      c.structSet(this.entryErrT(), ENTRYERR_NEXT);
      c.end();
      c.localGet(EB);
      c.localGet(E);
      c.structSet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.end();
      c.localGet(EB);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(this.bucketErrT(), BUCKETERR_N);
      c.localGet(ROOT);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.call(this.leakStop());
      this.mb.setBody(idx, [this.bucketErrRef(), this.entryErrRef()], c.bytes());
      return idx;
    });
  },

  errEntryIdentity(): number {
    return this.cached("errEntryIdentity", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.entryErrRef()], [EQ_REF]), "%w.ee.errEntryIdentity");
      const c = new Code();
      const E = 0;
      c.localGet(E);
      c.structGet(this.entryErrT(), ENTRYERR_ORIG);
      c.refIsNull();
      c.ifResult(EQ_REF);
      c.localGet(E);
      c.structGet(this.entryErrT(), ENTRYERR_CLOS);
      c.else_();
      c.localGet(E);
      c.structGet(this.entryErrT(), ENTRYERR_ORIG);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Unlinks ONE entry (known present, matched by identity) from the
   * error bucket's live list — mirrors unlinkEntry (removeListener-
   * after included; name is always the literal "error"), minus the
   * bucket-drop (there is exactly one error bucket per registry; it
   * persists empty, unlike a general-family bucket, so a later reserve/
   * shape-mode story never has to distinguish "never had an error
   * bucket" from "has one, empty"). */
  errUnlinkEntry(): number {
    return this.cached("errUnlinkEntry", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.deps.rootRef(), this.bucketErrRef(), this.entryErrRef()], []),
        "%w.ee.errUnlinkEntry",
      );
      const c = new Code();
      const ROOT = 0, EB = 1, TARGET = 2, CUR = 3, PREV = 4, N = 5;
      const REG = 6;
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.localSet(CUR);
      c.refNull(this.entryErrT());
      c.localSet(PREV);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.localGet(TARGET);
      c.refEq();
      c.brIf(1);
      c.localGet(CUR);
      c.localSet(PREV);
      c.localGet(CUR);
      c.structGet(this.entryErrT(), ENTRYERR_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(PREV);
      c.refIsNull();
      c.ifVoid();
      c.localGet(EB);
      c.localGet(CUR);
      c.structGet(this.entryErrT(), ENTRYERR_NEXT);
      c.structSet(this.bucketErrT(), BUCKETERR_EHEAD);
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.entryErrT(), ENTRYERR_NEXT);
      c.structSet(this.entryErrT(), ENTRYERR_NEXT);
      c.end();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(EB);
      c.localGet(PREV);
      c.structSet(this.bucketErrT(), BUCKETERR_ETAIL);
      c.end();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(N);
      c.localGet(EB);
      c.localGet(N);
      c.structSet(this.bucketErrT(), BUCKETERR_N);
      // STAGE C PASS 2: the emptied bucket must be genuinely GONE (null
      // REG_ERRBUCKET), mirroring bucketDrop's own main-chain behavior —
      // otherwise a LATER re-add reuses this lingering struct instead of
      // creating a fresh one (errBucketEnsure's own "already non-null"
      // check), and inherits this bucket's STALE seq stamp instead of a
      // current one. namesArr()'s own header, the ten-case measurement
      // this fixes (found via execution: the ORIGINAL fix attempt kept
      // the bucket alive on empty, and the re-add-after-remove case
      // still failed — not a review catch). No claim tests THIS ROOT's
      // "was there ever a reg" case, so a fresh regEnsure()-free
      // structGet on ROOT is always safe here (errUnlinkEntry is only
      // ever called with an already-non-null EB, hence an already-
      // non-null REG).
      // SHAPE-MODE: a RESERVED bucket (a stream's own construction pre-
      // create) is the one exception — it LINGERS empty instead, keeping
      // its seq/rank for a later re-add (BUCKETERR_RESERVED's own
      // header). Only a plain (non-reserved) bucket nulls out here.
      c.localGet(N);
      c.i32Eqz();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_RESERVED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localSet(REG);
      c.localGet(REG);
      c.refNull(this.bucketErrT());
      c.structSet(this.regT(), REG_ERRBUCKET);
      c.end();
      c.localGet(ROOT);
      this.deps.lit(c, "error");
      c.refNull(EQ_HEAP);
      c.call(this.fireMetaHelper("removeListener"));
      this.mb.setBody(idx, [this.entryErrRef(), this.entryErrRef(), I32, this.regRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    errBucketEnsure: (typeof evErrorBucketPart)["errBucketEnsure"];
    errEntryAppend: (typeof evErrorBucketPart)["errEntryAppend"];
    errEntryIdentity: (typeof evErrorBucketPart)["errEntryIdentity"];
    errUnlinkEntry: (typeof evErrorBucketPart)["errUnlinkEntry"];
  }
}
