/* EventsBuilder part: removing from the general family: one entry's
 * unlink, off / removeListener, the live-list presence check and
 * removeAllListeners (named, with its meta-aware ordering, and whole).
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  EQ_REF,
  REG_HEAD,
  BUCKET_NAME,
  BUCKET_EHEAD,
  BUCKET_ETAIL,
  BUCKET_N,
  BUCKET_NEXT,
  BUCKET_RESERVED,
  ENTRY_CLOS,
  ENTRY_NEXT,
  EMITTER_REG,
} from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evRemovePart = {
  /** Unlinks ONE entry (known present, matched by IDENTITY) from its
   * bucket's live list — single removeListener/off AND the once-
   * wrapper's own auto-removal (scr_ee_remove_at): unlink, drop the
   * bucket if it emptied, THEN fire 'removeListener' with the bucket's
   * name — read BEFORE the possible drop, Node's own order (scr_ee_
   * remove_at retains the name before `scr_ee_bucket_drop`, fires the
   * meta after).
   *
   * `honorReserved` (STAGE C PASS 2, shape-mode): removeListener(name,cb)
   * and once's auto-removal LEAVE a reserved bucket lingering, empty, at
   * its own rank when it empties (Node writes `events[type] = undefined`
   * rather than deleting the key — the corpus's own "removeListener
   * KEEPS an emptied name's rank" comment, 2626) — pass `true` (both
   * call sites below do). removeAllListeners(name)'s meta-aware walk
   * (removeAllNamedMeta, which reaches here once per entry) must instead
   * ALWAYS drop, matching Node's own `delete _events[type]` even for a
   * reserved name (2626's "the named removeAllListeners deletes a
   * POPULATED key even in shape mode") — passes `false`. */
  unlinkEntry(): number {
    return this.cachedRecursive("unlinkEntry", () => this.mb.declareFunc(
      this.mb.funcType([this.deps.rootRef(), this.regRef(), this.bucketRef(), this.entryRef(), I32], []),
      "%w.ee.unlinkEntry",
    ), (idx) => {
      const c = new Code();
      const ROOT = 0, REG = 1, B = 2, TARGET = 3, HONOR_RESERVED = 4, CUR = 5, PREV = 6, N = 7, NAME = 8;
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_NAME);
      c.localSet(NAME);
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.localSet(CUR);
      c.refNull(this.entryT());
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
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      // Unlink CUR ( === TARGET): PREV.next = CUR.next (or head = CUR.next
      // when PREV is null), and fix the tail if CUR was it.
      c.localGet(PREV);
      c.refIsNull();
      c.ifVoid();
      c.localGet(B);
      c.localGet(CUR);
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.structSet(this.bucketT(), BUCKET_EHEAD);
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.structSet(this.entryT(), ENTRY_NEXT);
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_ETAIL);
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(B);
      c.localGet(PREV);
      c.structSet(this.bucketT(), BUCKET_ETAIL);
      c.end();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(N);
      c.localGet(B);
      c.localGet(N);
      c.structSet(this.bucketT(), BUCKET_N);
      c.localGet(N);
      c.i32Eqz();
      // STAGE C PASS 2, shape-mode: a RESERVED bucket lingers, empty, in
      // its own chain position (its seq/rank must survive a later
      // re-add) — skip bucketDrop() for it, but ONLY when the caller
      // wants that (HONOR_RESERVED — the function's own header). When
      // the caller is removeAllListeners(name)'s meta-aware walk, it
      // always drops regardless of BUCKET_RESERVED.
      c.localGet(HONOR_RESERVED);
      c.i32Eqz();
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_RESERVED);
      c.i32Eqz();
      c.i32Or();
      c.i32And();
      c.ifVoid();
      c.localGet(REG);
      c.localGet(B);
      c.call(this.bucketDrop());
      c.end();
      c.localGet(ROOT);
      c.localGet(NAME);
      c.localGet(CUR);
      c.structGet(this.entryT(), ENTRY_CLOS);
      c.call(this.fireMetaHelper("removeListener"));
      this.emitReadableRemoved(c, ROOT, NAME);
      this.mb.setBody(idx, [this.entryRef(), this.entryRef(), I32, this.deps.strRef()], c.bytes());
    });
  },

  /** Tells a stream that listeners of `name` (every name, when null) left,
   * where that name is 'readable'. */
  emitReadableRemoved(c: Code, root: number, name: number | null): void {
    if (this.deps.readableRemoved === null) return;
    if (name !== null) {
      c.localGet(name);
      this.deps.lit(c, "readable");
      c.call(this.deps.strEq());
      c.ifVoid();
    }
    c.localGet(root);
    c.call(this.deps.readableRemoved());
    if (name !== null) c.end();
  },

  /** `(root, name, cb) -> void` — off/removeListener: the LAST matching
   * occurrence leaves (Node searches from the end — scr_emitter_off).
   * `cb` borrowed, matched by identity. A no-match is a silent no-op
   * (`b` may be null, or nothing may match). */
  removeLast(): number {
    return this.cached("removeLast", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef(), EQ_REF], []), "%w.ee.removeLast");
      const c = new Code();
      const ROOT = 0, NAME = 1, CB = 2, REG = 3, B = 4, E = 5, MATCH = 6, CBU = 7;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      // Board #75's identity-transparency rule, BOTH-SIDES half: `cb`
      // may itself be a listeners()/rawListeners() snapshot adapter (the
      // caller's own type-directed half already unwrapped whatever it
      // could know statically — this is the SAME universal unwrap,
      // applied here because this function is generic over every event/
      // type in the module and never knows a func type itself), unwrap
      // it ONCE before the loop.
      c.localGet(CB);
      c.call(this.deps.listenerUnwrap());
      c.localSet(CBU);
      // Walk the whole list; the LAST match wins (a later match simply
      // overwrites an earlier candidate — one forward pass answers the
      // same question a backward scan would).
      c.refNull(this.entryT());
      c.localSet(MATCH);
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
      // The STORED side: an entry's own identity can ALSO be an adapter
      // (re-registering a snapshot element via `.on()` stores it
      // verbatim, e.g. `ee.on("x", ee.listeners("evt")[1])`) — the exact
      // combo `removeListener(name, original)` needs to still match.
      c.localGet(CBU);
      c.refEq();
      c.ifVoid();
      c.localGet(E);
      c.localSet(MATCH);
      c.end();
      c.localGet(E);
      c.structGet(this.entryT(), ENTRY_NEXT);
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
      c.localGet(REG);
      c.localGet(B);
      c.localGet(MATCH);
      c.i32Const(1); // honorReserved: explicit removeListener(name,cb) —
      // a reserved bucket lingers (2626's own "removeListener KEEPS an
      // emptied name's rank").
      c.call(this.unlinkEntry());
      this.mb.setBody(idx, [this.regRef(), this.bucketRef(), this.entryRef(), this.entryRef(), EQ_REF], c.bytes());
      return idx;
    });
  },

  /** `(bucket, entry) -> i32` — is `entry` still in `bucket`'s live list
   * right now (by identity)? The meta-aware removeAll's own "is it still
   * there" gate — a nested 'removeListener' handler may have already
   * removed it mid-pass (scr_ee_remove_all_named's `if (live) {...}`). */
  entryPresent(): number {
    return this.cached("entryPresent", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bucketRef(), this.entryRef()], [I32]), "%w.ee.entryPresent");
      const c = new Code();
      const B = 0, TARGET = 1, CUR = 2;
      c.localGet(B);
      c.structGet(this.bucketT(), BUCKET_EHEAD);
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.localGet(TARGET);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(CUR);
      c.structGet(this.entryT(), ENTRY_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [this.entryRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, reg, bucket) -> void` — the meta-aware removeAllListeners
   * (scr_ee_remove_all_named's `meta` branch): snapshot the bucket's
   * entries in list order, then remove them ONE AT A TIME from the END
   * (LIFO — Node's own order), RE-FINDING the live bucket by name and
   * re-checking presence each time (a 'removeListener' handler running
   * mid-pass may add/remove/drop-and-recreate it). `bucket`'s own `name`
   * field stays valid to read even after it drops out of the chain (an
   * ordinary GC reference, not invalidated by unlinking). */
  removeAllNamedMeta(): number {
    return this.cached("removeAllNamedMeta", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.regRef(), this.bucketRef()], []), "%w.ee.removeAllNamedMeta");
      const c = new Code();
      const ROOT = 0, REG = 1, BUCKET = 2, NAME = 3, N = 4, SNAP = 5, I = 6, E = 7, LIVE = 8;
      const entryT = this.entryT();
      const snapArrType = this.mb.arrayType(this.entryRef(), true);
      c.localGet(BUCKET);
      c.structGet(this.bucketT(), BUCKET_NAME);
      c.localSet(NAME);
      c.localGet(BUCKET);
      c.structGet(this.bucketT(), BUCKET_N);
      c.localSet(N);
      c.localGet(N);
      c.arrayNewDefault(snapArrType);
      c.localSet(SNAP);
      c.localGet(BUCKET);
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
      c.end();
      c.end();
      // LIFO: I counts down from N-1 to 0.
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(LIVE);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(LIVE);
      c.localGet(SNAP);
      c.localGet(I);
      c.arrayGet(snapArrType);
      c.localTee(E);
      c.call(this.entryPresent());
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(REG);
      c.localGet(LIVE);
      c.localGet(E);
      // honorReserved=true. UNMEASURED/UNCERTAIN CORNER, named rather
      // than guessed silently: this call site is removeAllNamedMeta's
      // per-entry LIFO walk, reached ONLY when a 'removeListener' meta-
      // listener exists (the "!events.removeListener" fast path — 2626's
      // own no-meta-listener r3 case — bypasses unlinkEntry entirely via
      // removeAllNamed's own direct, unconditional bucketDrop() below,
      // already correct and unchanged). No banked claim registers a
      // 'removeListener' listener AND calls removeAllListeners on a
      // stream's reserved name, so this exact branch is UNEXERCISED by
      // anything claimed. A direct measurement (p2-shapemode-removeall-
      // meta.ts) found the reserved name's rank SURVIVES removeAllListeners
      // when a 'removeListener' listener is present — matching the plain
      // removeListener(name,cb) semantic, not the no-meta-listener fast
      // path's unconditional delete — hence honorReserved=true here,
      // matching the other two call sites. Flagged to the lead rather
      // than trusted blind: the same probe showed an OUT-OF-STREAM-SCOPE
      // surprise (a non-reserved custom name ALSO preserving rank in this
      // same combination on a Readable, which a parallel plain-
      // EventEmitter control did NOT reproduce) that this file's
      // BUCKET_RESERVED mechanism does not model at all — true root
      // cause not yet understood, does not affect any banked claim.
      c.i32Const(1);
      c.call(this.unlinkEntry());
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.deps.strRef(), I32, { kind: "ref", nullable: true, typeIndex: snapArrType }, I32, this.entryRef(), this.bucketRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(root, name) -> void` — removeAllListeners(name): the plain
   * wholesale bucket drop when nothing observes 'removeListener' (scr_
   * ee_remove_all_named's `!meta` arm), else the meta-aware LIFO removal.
   * STAGE C PASS 2, shape-mode: the plain arm's `bucketDrop()` below is
   * deliberately UNCONDITIONAL — measured directly against Node (2626's
   * r3 case), the no-'removeListener'-listener fast path DELETES a
   * reserved name's key outright, same as any other name, unlike a
   * single removeListener(name,cb) or the meta-aware LIFO arm (which
   * route through unlinkEntry's own honorReserved=true and DO linger a
   * reserved bucket). `bucketFind` can now return a bucket with n===0
   * (a reserved-but-empty one) even in THIS arm — dropping it
   * unconditionally is still correct (there is nothing to preserve; the
   * fast path never lingers, reserved or not). */
  removeAllNamed(): number {
    return this.cached("removeAllNamed", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.strRef()], []), "%w.ee.removeAllNamed");
      const c = new Code();
      const ROOT = 0, NAME = 1, REG = 2, B = 3, RL = 4;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      c.localGet(NAME);
      c.call(this.bucketFind());
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      this.deps.lit(c, "removeListener");
      c.call(this.bucketFind());
      c.localTee(RL);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(RL);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(REG);
      c.localGet(B);
      c.call(this.removeAllNamedMeta());
      c.return_();
      c.end();
      c.end();
      c.localGet(REG);
      c.localGet(B);
      c.call(this.bucketDrop());
      this.emitReadableRemoved(c, ROOT, NAME);
      this.mb.setBody(idx, [this.regRef(), this.bucketRef(), this.bucketRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — removeAllListeners(): every OTHER bucket's
   * entries first (bucket-chain order, meta-aware if 'removeListener'
   * has its own listeners), then 'removeListener's own entries LAST
   * (Node's exact order — scr_emitter_remove_all's whole-emitter form),
   * then reset the chain. The per-bucket pass RE-WALKS `reg.head` from
   * the front each time (skipping past whatever the meta pass already
   * emptied/dropped) since the chain mutates under it. */
  removeAllWhole(): number {
    return this.cached("removeAllWhole", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.ee.removeAllWhole");
      const c = new Code();
      const ROOT = 0, REG = 1, RL = 2, PICK = 3;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(REG);
      this.deps.lit(c, "removeListener");
      c.call(this.bucketFind());
      c.localTee(RL);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(RL);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      // Meta-aware: every OTHER bucket first (chain order), re-walking
      // from the front each pass since a handler can mutate the chain;
      // 'removeListener' itself last.
      c.block();
      c.loop();
      c.refNull(this.bucketT());
      c.localSet(PICK);
      c.localGet(REG);
      c.structGet(this.regT(), REG_HEAD);
      c.localSet(RL); // reuse RL as the walk cursor — its own bucket is skipped by name below
      c.block();
      c.loop();
      c.localGet(RL);
      c.refIsNull();
      c.brIf(1);
      // SHAPE-MODE HAZARD: a RESERVED-but-currently-empty bucket can sit
      // in the chain (BUCKET_N === 0) — skip it too, not just the
      // 'removeListener' bucket itself, or PICK re-selects it forever
      // (removeAllNamedMeta on an N===0 bucket removes nothing and never
      // drops it, since dropping only happens as a side effect of the
      // LAST entry's own removal) — an infinite loop, not just a wrong
      // answer. The final unconditional REG_HEAD=null below still wipes
      // it along with everything else once this walk is done.
      c.localGet(RL);
      c.structGet(this.bucketT(), BUCKET_N);
      c.i32Const(0);
      c.i32GtS();
      c.localGet(RL);
      c.structGet(this.bucketT(), BUCKET_NAME);
      this.deps.lit(c, "removeListener");
      c.call(this.deps.strEq());
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(RL);
      c.localSet(PICK);
      c.br(2); // found one — stop BOTH the inner walk and fall to using it
      c.end();
      c.localGet(RL);
      c.structGet(this.bucketT(), BUCKET_NEXT);
      c.localSet(RL);
      c.br(0);
      c.end();
      c.end();
      c.localGet(PICK);
      c.refIsNull();
      c.brIf(1); // nothing left but (maybe) 'removeListener' — exit the outer loop
      c.localGet(ROOT);
      c.localGet(REG);
      c.localGet(PICK);
      c.call(this.removeAllNamedMeta());
      c.br(0);
      c.end();
      c.end();
      c.localGet(REG);
      this.deps.lit(c, "removeListener");
      c.call(this.bucketFind());
      c.localTee(RL);
      c.refIsNull();
      c.ifVoid();
      c.else_();
      c.localGet(ROOT);
      c.localGet(REG);
      c.localGet(RL);
      c.call(this.removeAllNamedMeta());
      c.end();
      c.end();
      c.end();
      c.localGet(REG);
      c.refNull(this.bucketT());
      c.structSet(this.regT(), REG_HEAD);
      this.emitReadableRemoved(c, ROOT, null);
      this.mb.setBody(idx, [this.regRef(), this.bucketRef(), this.bucketRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    unlinkEntry: (typeof evRemovePart)["unlinkEntry"];
    emitReadableRemoved: (typeof evRemovePart)["emitReadableRemoved"];
    removeLast: (typeof evRemovePart)["removeLast"];
    entryPresent: (typeof evRemovePart)["entryPresent"];
    removeAllNamedMeta: (typeof evRemovePart)["removeAllNamedMeta"];
    removeAllNamed: (typeof evRemovePart)["removeAllNamed"];
    removeAllWhole: (typeof evRemovePart)["removeAllWhole"];
  }
}
