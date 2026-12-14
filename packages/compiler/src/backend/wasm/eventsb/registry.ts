/* EventsBuilder part: the registry and its general buckets: the lazily
 * allocated registry, the insertion-sequence stamp, and a bucket's
 * lookup, find-or-create and drop.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { REG_HEAD, REG_SEQ, BUCKET_NAME, BUCKET_NEXT, EMITTER_REG } from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evRegistryPart = {
  /* ── registry / bucket lookup ──────────────────────────────────────── */

  /** `(root) -> reg` — lazily allocates {head:null, errBucket:null,
   * max:-1, shape:0, seq:0} and stores it back into the root's own
   * registry field, matching scr_ee_reg_ensure. */
  regEnsure(): number {
    return this.cached("regEnsure", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.regRef()]), "%w.ee.regEnsure");
      const c = new Code();
      const R = 0, N = 1;
      c.localGet(R);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.bucketT());
      c.refNull(this.bucketErrT());
      c.f64Const(-1);
      c.i32Const(0);
      c.f64Const(0);
      c.structNew(this.regT());
      c.localSet(N);
      c.localGet(R);
      c.localGet(N);
      c.structSet(this.deps.rootStruct(), EMITTER_REG);
      c.end();
      c.localGet(R);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      this.mb.setBody(idx, [this.regRef()], c.bytes());
      return idx;
    });
  },

  /** `(reg) -> f64` — the NEXT insertion-sequence stamp: reads REG_SEQ,
   * writes back the incremented value, returns the PRE-increment one
   * (the stamp this call's own new bucket gets). Called exactly once per
   * NEW name bucket (general OR error), never on reuse — bucketEnsure's
   * and errBucketEnsure's own "not found, create" branches, the only two
   * call sites. namesArr()'s own header has the full design story. */
  nextSeq(): number {
    return this.cached("nextSeq", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.regRef()], [F64]), "%w.ee.nextSeq");
      const c = new Code();
      const REG = 0, S = 1;
      c.localGet(REG);
      c.structGet(this.regT(), REG_SEQ);
      c.localSet(S);
      c.localGet(REG);
      c.localGet(S);
      c.f64Const(1);
      c.f64Add();
      c.structSet(this.regT(), REG_SEQ);
      c.localGet(S);
      this.mb.setBody(idx, [F64], c.bytes());
      return idx;
    });
  },

  /** `(reg, name) -> bucket-or-null` — scr_ee_bucket_find. `reg` may be
   * null (an emitter that never registered anything). */
  bucketFind(): number {
    return this.cached("bucketFind", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.regRef(), this.deps.strRef()], [this.bucketRef()]),
        "%w.ee.bucketFind",
      );
      const c = new Code();
      const REG = 0, NAME = 1, B = 2;
      c.localGet(REG);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.bucketT());
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localSet(B);
      c.loop();
      c.localGet(B);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.bucketT());
      c.return_();
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NAME);
      c.localGet(NAME);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(B);
      c.return_();
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localSet(B);
      c.br(0);
      c.end();
      c.unreachable();
      this.mb.setBody(idx, [this.bucketRef()], c.bytes());
      return idx;
    });
  },

  /** `(reg, name) -> bucket` — find-or-create, appending at the tail of
   * `reg.head` (bucket order IS eventNames() order — scr_ee_bucket_ensure). */
  /** `(reg, name, reserved) -> bucket` — find-or-create. `reserved` only
   * matters on CREATE (an already-found bucket keeps whatever it was
   * created with): a stream's own construction pre-creates its reserved-
   * name buckets with `reserved=true` (BUCKET_RESERVED's own header);
   * every ordinary `.on()`/`.once()` registration (entryAppend's call
   * site) passes `false`, unchanged from before this existed. */
  bucketEnsure(): number {
    return this.cached("bucketEnsure", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.regRef(), this.deps.strRef(), I32], [this.bucketRef()]),
        "%w.ee.bucketEnsure",
      );
      const c = new Code();
      const REG = 0, NAME = 1, RESERVED = 2, B = 3, N = 4;
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.localGet(NAME);
      c.refNull(this.entryT());
      c.refNull(this.entryT());
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.bucketT());
      c.localGet(REG);
      c.call(this.nextSeq());
      c.localGet(RESERVED);
      c.structNew(this.bucketT());
      c.localSet(N);
      // Append at the tail: an empty list makes N the new head.
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.refIsNull();
      c.ifVoid();
      c.localGet(REG);
      c.localGet(N);
      c.structSet(this.regT(), REG_HEAD);
      c.else_();
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localSet(B);
      c.loop();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.refIsNull();
      c.ifVoid();
      c.localGet(B);
      c.localGet(N);
      c.structSet(this.bucketT(), BUCKET_NEXT);
      c.else_();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localSet(B);
      c.br(1);
      c.end(); // end inner if/else (next == null?)
      c.end(); // end loop
      c.end(); // end outer if/else (REG_HEAD == null?)
      c.localGet(N);
      c.localSet(B);
      c.end(); // end outermost if (bucket not found)
      c.localGet(B);
      this.mb.setBody(idx, [this.bucketRef(), this.bucketRef()], c.bytes());
      return idx;
    });
  },

  /** Drops an emptied bucket from `reg.head` (Node deletes the _events
   * key — scr_ee_bucket_drop). `b` is known present in the chain. */
  bucketDrop(): number {
    return this.cached("bucketDrop", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.regRef(), this.bucketRef()], []), "%w.ee.bucketDrop");
      const c = new Code();
      const REG = 0, B = 1, CUR = 2;
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localGet(B);
      c.refEq();
      c.ifVoid();
      c.localGet(REG);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.structSet(this.regT(), REG_HEAD);
      c.return_();
      c.end();
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localSet(CUR);
      c.loop();
      c.localGet(CUR);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localGet(B);
      c.refEq();
      c.ifVoid();
      c.localGet(CUR);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.structSet(this.bucketT(), BUCKET_NEXT);
      c.return_();
      c.end();
      c.localGet(CUR);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      this.mb.setBody(idx, [this.bucketRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    regEnsure: (typeof evRegistryPart)["regEnsure"];
    nextSeq: (typeof evRegistryPart)["nextSeq"];
    bucketFind: (typeof evRegistryPart)["bucketFind"];
    bucketEnsure: (typeof evRegistryPart)["bucketEnsure"];
    bucketDrop: (typeof evRegistryPart)["bucketDrop"];
  }
}
