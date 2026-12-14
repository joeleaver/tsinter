/* EventsBuilder part: the build-once memo (cached and its recursive
 * twin) and the registry's lazily defined types: the general entry and
 * bucket, the 'error' family's thunk signature, entry and bucket, and
 * the registry itself.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { F64, I32, type ValType } from "../module.js";
import { EQ_REF } from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evTypesPart = {
  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  },

  /** The SELF/MUTUALLY-RECURSIVE twin of `cached`: some pairs here call
   * each other while being built (emitDispatch's once-removal reaches
   * unlinkEntry, which fires 'removeListener' through fireMetaHelper,
   * which calls emitDispatch AGAIN to dispatch the meta event itself) —
   * `cached` only records the index once `build` fully RETURNS, so a
   * reentrant call during that same build sees no cache entry yet and
   * recurses into building a SECOND copy, forever (a real bug this
   * caught: `Maximum call stack size exceeded` at TS-compile time, not
   * a wasm-runtime issue — nothing had run yet). This caches the index
   * the moment `declareFunc` reserves it, BEFORE `build` runs, so a
   * reentrant lookup resolves to the reservation instead of recursing. */
  cachedRecursive(name: string, declare: () => number, build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = declare();
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },

  /* ── types ─────────────────────────────────────────────────────────── */

  entryT(): number {
    if (this.entryTField !== null) return this.entryTField;
    const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.thunkSig() };
    this.entryTField = this.mb.selfStructType("%w.ee.entry", (self) => [
      { storage: EQ_REF, mutable: false }, // ENTRY_CLOS
      { storage: thunkRef, mutable: false }, // ENTRY_THUNK
      { storage: EQ_REF, mutable: false }, // ENTRY_ORIG
      { storage: I32, mutable: false }, // ENTRY_ONCE
      { storage: I32, mutable: true }, // ENTRY_FIRED
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // ENTRY_NEXT
    ]);
    return this.entryTField;
  },

  entryRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.entryT() };
  },

  bucketT(): number {
    if (this.bucketTField !== null) return this.bucketTField;
    const entryRef = this.entryRef();
    this.bucketTField = this.mb.selfStructType("%w.ee.bucket", (self) => [
      { storage: this.deps.strRef(), mutable: false }, // BUCKET_NAME
      { storage: entryRef, mutable: true }, // BUCKET_EHEAD
      { storage: entryRef, mutable: true }, // BUCKET_ETAIL
      { storage: I32, mutable: true }, // BUCKET_N
      { storage: I32, mutable: true }, // BUCKET_WARNED
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // BUCKET_NEXT
      { storage: F64, mutable: false }, // BUCKET_SEQ
      { storage: I32, mutable: false }, // BUCKET_RESERVED
    ]);
    return this.bucketTField;
  },

  bucketRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bucketT() };
  },

  /** `errThunkSig` — the 'error' bucket's OWN uniform call-glue: `(clos:
   * eq, err: errRef) -> void`, taking the real error reference directly
   * (no dyn box — the file header's "one exception"). */
  errThunkSig(): number {
    this.errThunkSigField ??= this.mb.funcType([EQ_REF, this.deps.errRef()], []);
    return this.errThunkSigField;
  },

  entryErrT(): number {
    if (this.entryErrTField !== null) return this.entryErrTField;
    const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.errThunkSig() };
    this.entryErrTField = this.mb.selfStructType("%w.ee.entryErr", (self) => [
      { storage: EQ_REF, mutable: false }, // ENTRYERR_CLOS
      { storage: thunkRef, mutable: false }, // ENTRYERR_THUNK
      { storage: EQ_REF, mutable: false }, // ENTRYERR_ORIG
      { storage: I32, mutable: false }, // ENTRYERR_ONCE
      { storage: I32, mutable: true }, // ENTRYERR_FIRED
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // ENTRYERR_NEXT
    ]);
    return this.entryErrTField;
  },

  entryErrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.entryErrT() };
  },

  bucketErrT(): number {
    if (this.bucketErrTField !== null) return this.bucketErrTField;
    const entryRef = this.entryErrRef();
    this.bucketErrTField = this.mb.structType([
      { storage: entryRef, mutable: true }, // BUCKETERR_EHEAD
      { storage: entryRef, mutable: true }, // BUCKETERR_ETAIL
      { storage: I32, mutable: true }, // BUCKETERR_N
      { storage: I32, mutable: true }, // BUCKETERR_WARNED
      { storage: F64, mutable: false }, // BUCKETERR_SEQ
      { storage: I32, mutable: false }, // BUCKETERR_RESERVED
    ]);
    return this.bucketErrTField;
  },

  bucketErrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bucketErrT() };
  },

  regT(): number {
    if (this.regTField !== null) return this.regTField;
    this.regTField = this.mb.structType([
      { storage: this.bucketRef(), mutable: true }, // REG_HEAD
      { storage: this.bucketErrRef(), mutable: true }, // REG_ERRBUCKET
      { storage: F64, mutable: true }, // REG_MAX
      { storage: I32, mutable: true }, // REG_SHAPE
      { storage: F64, mutable: true }, // REG_SEQ
    ]);
    return this.regTField;
  },

  regRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.regT() };
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    cached: (typeof evTypesPart)["cached"];
    cachedRecursive: (typeof evTypesPart)["cachedRecursive"];
    entryT: (typeof evTypesPart)["entryT"];
    entryRef: (typeof evTypesPart)["entryRef"];
    bucketT: (typeof evTypesPart)["bucketT"];
    bucketRef: (typeof evTypesPart)["bucketRef"];
    errThunkSig: (typeof evTypesPart)["errThunkSig"];
    entryErrT: (typeof evTypesPart)["entryErrT"];
    entryErrRef: (typeof evTypesPart)["entryErrRef"];
    bucketErrT: (typeof evTypesPart)["bucketErrT"];
    bucketErrRef: (typeof evTypesPart)["bucketErrRef"];
    regT: (typeof evTypesPart)["regT"];
    regRef: (typeof evTypesPart)["regRef"];
  }
}
