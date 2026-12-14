/* EventsBuilder part: reading the general family: listenerCount (both
 * forms), an entry's identity, listeners() / rawListeners() and their
 * declared-prefix cascade, and eventNames().
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import {
  EQ_REF,
  REG_HEAD,
  REG_ERRBUCKET,
  BUCKETERR_N,
  BUCKETERR_SEQ,
  BUCKET_NAME,
  BUCKET_EHEAD,
  BUCKET_N,
  BUCKET_NEXT,
  BUCKET_SEQ,
  ENTRY_CLOS,
  ENTRY_ORIG,
  ENTRY_NEXT,
  EMITTER_REG,
} from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evIntrospectionPart = {
  /* ── introspection ─────────────────────────────────────────────────── */

  /** `(root, name) -> f64` — listenerCount(name) (scr_emitter_listener_count). */
  countOf(): number {
    return this.cached("countOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef()], [F64]), "%w.ee.countOf");
      const c = new Code();
      const ROOT = 0, NAME = 1, B = 2;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(B);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.f64ConvertI32U();
      c.end();
      this.mb.setBody(idx, [this.bucketRef()], c.bytes());
      return idx;
    });
  },

  /** `(entry) -> eq` — the entry's IDENTITY closure (scr_ee_entry_fn):
   * `orig` when a dyn-adapted registration set it, `clos` otherwise. */
  entryIdentity(): number {
    return this.cached("entryIdentity", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.entryRef()], [EQ_REF]), "%w.ee.entryIdentity");
      const c = new Code();
      const E = 0;
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_ORIG);
      c.refIsNull();
      c.ifResult(EQ_REF);
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_CLOS);
      c.else_();
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_ORIG);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** DYN-ADAPTER PHASE: `listeners(name)`/`rawListeners(name)` — the
   * frontend already unifies both into ONE libCall (`emitter.listeners`,
   * lowering/events/methods.ts's own comment: "Both members answer the ORIGINALS")
   * because `entryIdentity()` (above) is what BOTH would read regardless
   * — the once-wrapper is runtime-internal on this tier (events.ts's own
   * file header), so there is nothing DIFFERENT for `rawListeners` to
   * expose. This is Draft B's own S-entry made real (SEMANTICS.md, filed
   * alongside this method). A fresh array, list order, each element the
   * SAME `entryIdentity()` (`orig ?? clos`) `countFnOf`/`removeLast`
   * already use — reused, not reimplemented. SCOPED to the general
   * bucket only (`bucketFind`): the DEDICATED 'error' bucket family (a
   * different representation entirely, no `name`/`next` chain — this
   * file's own "direct-reference family") is a genuinely different walk
   * this method does not build; no claim in this phase's scope calls
   * `.listeners('error')` (checked: 1677's own three calls are 'evt',
   * 'plain', 'never-registered', none of them 'error') — the CALLER
   * (emitter.ts) is responsible for refusing that shape by name until a
   * claim needs it, this method's own contract is general-bucket-only.
   * `vecRef`/`vecNewLen`/`vecPushOne` are the CALLER's own per-event-
   * tuple VecInfo (`vecInfoFor`'s own answer for THIS event's declared
   * element type) — unlike `stringVecRef` (fixed for eventNames()), the
   * listeners() element type varies by event, so it cannot live in the
   * fixed EventsDeps shape; passed in per call instead.
   *
   * BOARD #75 BUILT (stage D P3): a listener registered with a signature
   * NARROWER than the event's own canonical tuple (`ee.on('evt', (a:
   * string) => {...})` against a `(string, number)` event — legal Node,
   * JS's own "extra args ignored" rule) gets a closure ADAPTED to the
   * full tuple, minted by the CALLER (assembler/closures/listener-identity.ts's `listenerAdapterFn` —
   * the closure-minting family this header used to defer) and passed in
   * as `adapters`: one `{prefixClos, adapterFn}` pair per possible
   * declared-prefix arity, WIDEST FIRST (index 0 = arity N-1, down to
   * arity 0), cascaded below via `refTest` exactly like the exact-match
   * arm above it. `adapterBase` is the shared marker struct type
   * (`listenerAdapterBase`, assembler/closures/listener-identity.ts) every minted adapter's env
   * subtypes — this method stays IrType-free per its own file header
   * (it never chooses a type, only tests/casts against numbers the
   * caller already resolved). `entryIdentity()`'s OTHER consumers
   * (`countFnOf`/`removeLast`) compare a stored identity against a
   * user-supplied value — an adapter can appear on EITHER side of that
   * comparison once this method can produce one, so those two ALSO
   * unwrap now (their own headers have the story). The residual trap
   * below is genuinely narrower than before: only a dyn/onDyn-registered
   * entry or the dedicated 'error' bucket family (neither ever reaches
   * the general bucket's plain-registration path this method walks) can
   * still hit it. */
  listenersOf(
    vecRef: ValType,
    vecNewLen: number,
    vecPushOne: number,
    elemType: number,
    adapterBase: number,
    adapters: readonly { prefixClos: number; adapterFn: number }[],
  ): number {
    return this.cached(`listenersOf:${vecNewLen}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef()], [vecRef]), "%w.ee.listenersOf");
      const c = new Code();
      const ROOT = 0, NAME = 1, REG = 2, OUT = 3, B = 4, E = 5, ID = 6;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localSet(REG);
      c.f64Const(0);
      c.call(vecNewLen);
      c.localSet(OUT);
      c.localGet(REG);
      c.refIsNull();
      c.ifVoid();
      c.localGet(OUT);
      c.return_();
      c.end();
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localSet(B);
      c.localGet(B);
      c.refIsNull();
      c.ifVoid();
      c.localGet(OUT);
      c.return_();
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.localSet(E);
      c.block();
      c.loop();
      c.localGet(E);
      c.refIsNull();
      c.brIf(1);
      c.localGet(E);
      c.call(this.entryIdentity());
      c.localSet(ID);
      c.localGet(ID);
      c.refTest(elemType);
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(ID);
      c.refCast(elemType);
      c.call(vecPushOne);
      c.else_();
      this.emitListenerAdapterCascade(c, adapterBase, adapters, 0, OUT, ID, vecPushOne);
      c.end();
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.localSet(E);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [this.regRef(), vecRef, this.bucketRef(), this.entryRef(), EQ_REF], c.bytes());
      return idx;
    });
  },

  /** The declared-prefix cascade `listenersOf` falls into once the
   * exact-match `refTest` fails: try each `adapters[i]`'s own prefix
   * shape (widest first, matching the caller's own ordering), mint+push
   * an adapter on the first match, else recurse to the next-narrower
   * entry. Exhausting `adapters` reaches the residual, now-genuinely-
   * narrow trap (`listenersOf`'s own header names exactly what's left:
   * a dyn/onDyn-registered entry, or the dedicated 'error' bucket family
   * — neither reaches the general bucket's plain-registration path this
   * whole method walks). */
  emitListenerAdapterCascade(
    c: Code,
    adapterBase: number,
    adapters: readonly { prefixClos: number; adapterFn: number }[],
    i: number,
    OUT: number,
    ID: number,
    vecPushOne: number,
  ): void {
    if (i >= adapters.length) {
      this.deps.fence(c, (cc) => this.deps.lit(cc, "listeners()/rawListeners() over a dyn-registered or 'error'-bucket listener is not supported yet"));
      return;
    }
    const { prefixClos, adapterFn } = adapters[i]!;
    c.localGet(ID);
    c.refTest(prefixClos);
    c.ifVoid();
    c.localGet(OUT);
    c.refFunc(adapterFn);
    c.localGet(ID);
    c.structNew(adapterBase);
    c.call(vecPushOne);
    c.else_();
    this.emitListenerAdapterCascade(c, adapterBase, adapters, i + 1, OUT, ID, vecPushOne);
    c.end();
  },

  /** `(root, name, cb) -> f64` — listenerCount(name, fn): entries whose
   * identity matches `fn` (scr_emitter_listener_count_fn). */
  countFnOf(): number {
    return this.cached("countFnOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef(), EQ_REF], [F64]), "%w.ee.countFnOf");
      const c = new Code();
      const ROOT = 0, NAME = 1, CB = 2, B = 3, E = 4, N = 5, CBU = 6;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localSet(B);
      c.i32Const(0);
      c.localSet(N);
      c.localGet(B);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      // Board #75's identity-transparency rule, both-sides half — same
      // reasoning as removeLast above.
      c.localGet(CB);
      c.call(this.deps.listenerUnwrap());
      c.localSet(CBU);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.localSet(E);
      c.block();
      c.loop();
      c.localGet(E);
      c.refIsNull();
      c.brIf(1);
      c.localGet(E);
      c.call(this.entryIdentity());
      c.call(this.deps.listenerUnwrap());
      c.localGet(CBU);
      c.refEq();
      c.ifVoid();
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.localSet(N);
      c.end();
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.localSet(E);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.f64ConvertI32U();
      this.mb.setBody(idx, [this.bucketRef(), this.entryRef(), I32, EQ_REF], c.bytes());
      return idx;
    });
  },

  /** `(root) -> stringVec` — `eventNames()`: the ordering contract this
   * implements (measured directly against Node, ten cases — a top-level
   * script in the pass-2 report and the permanent regression pin,
   * p2-error-eventnames-measure.ts) is PLAIN INSERTION ORDER across
   * every name, 'error' included, with ZERO special-casing — 'error'
   * registered first sorts first, re-added after removal moves to the
   * end exactly like any other name, a single entry regardless of
   * listener count, `once()` participates identically to `on()`, and
   * both `removeAllListeners('error')` and the no-arg wipe behave like
   * they would for any other name. The general bucket chain (REG_HEAD)
   * and the SEPARATE dedicated 'error' bucket (REG_ERRBUCKET, the file's
   * own "direct-reference family" — no `name`/`next`, so it was never
   * part of the chain at all) carry NO relative-order information
   * between them by construction; REG_SEQ (a monotonic counter) plus
   * each bucket's own creation-time stamp (BUCKET_SEQ / BUCKETERR_SEQ)
   * is what recovers it — a merge-walk of the main chain against the
   * AT-MOST-ONE error bucket by stamp, inserting "error" at the point
   * its stamp falls. Correctness depends on an emptied bucket being
   * genuinely GONE so a later re-add stamps FRESH (errUnlinkEntry's and
   * errRemoveAll's own fix, this same change — a lingering bucket would
   * reuse its OLD, now-wrong-for-reordering stamp). */
  namesArr(): number {
    return this.cached("namesArr", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [this.deps.stringVecRef()]), "%w.ee.namesArr");
      const c = new Code();
      const ROOT = 0, REG = 1, OUT = 2, B = 3, EB = 4, ERRSEQ = 5, ERRELIGIBLE = 6, ERRPUSHED = 7;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localSet(REG);
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.localSet(OUT);
      c.localGet(REG);
      c.refIsNull();
      c.ifVoid();
      c.localGet(OUT);
      c.return_();
      c.end();
      // ERRELIGIBLE: is there a NONEMPTY error bucket right now? (a
      // lingering-but-empty one cannot exist post-fix, but BUCKETERR_N is
      // still the honest check, matching hasErrorListeners's own gate.)
      c.localGet(REG);
      c.structGet(this.regT(), REG_ERRBUCKET);
      c.localTee(EB);
      c.refIsNull();
      c.i32Eqz();
      c.ifResult(I32);
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_N);
      c.i32Const(0);
      c.i32GtS();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(ERRELIGIBLE);
      c.localGet(ERRELIGIBLE);
      c.ifVoid();
      c.localGet(EB);
      c.structGet(this.bucketErrT(), BUCKETERR_SEQ);
      c.localSet(ERRSEQ);
      c.end();
      c.i32Const(0);
      c.localSet(ERRPUSHED);
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localSet(B);
      c.block();
      c.loop();
      c.localGet(B);
      c.refIsNull();
      c.brIf(1);
      c.localGet(ERRELIGIBLE);
      c.localGet(ERRPUSHED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ERRSEQ);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_SEQ);
      c.f64Lt();
      c.ifVoid();
      c.localGet(OUT);
      this.deps.lit(c, "error");
      c.call(this.deps.stringVecPushOne());
      c.i32Const(1);
      c.localSet(ERRPUSHED);
      c.end();
      c.end();
      // A RESERVED bucket that never landed a real listener yet (or was
      // emptied and is lingering for its rank) is present in the chain
      // but must stay INVISIBLE — BUCKET_RESERVED's own header.
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NAME);
      c.call(this.deps.stringVecPushOne());
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localSet(B);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ERRELIGIBLE);
      c.localGet(ERRPUSHED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(OUT);
      this.deps.lit(c, "error");
      c.call(this.deps.stringVecPushOne());
      c.end();
      c.localGet(OUT);
      this.mb.setBody(
        idx,
        [this.regRef(), this.deps.stringVecRef(), this.bucketRef(), this.bucketErrRef(), F64, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    countOf: (typeof evIntrospectionPart)["countOf"];
    entryIdentity: (typeof evIntrospectionPart)["entryIdentity"];
    listenersOf: (typeof evIntrospectionPart)["listenersOf"];
    emitListenerAdapterCascade: (typeof evIntrospectionPart)["emitListenerAdapterCascade"];
    countFnOf: (typeof evIntrospectionPart)["countFnOf"];
    namesArr: (typeof evIntrospectionPart)["namesArr"];
  }
}
