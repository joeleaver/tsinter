/* StreamBuilder part: Transform's and PassThrough's identity thunks and
 * the prefinish shim.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbTransformPart = {
  /** `(clos, this, chunk, encoding, wreq) -> void` — `writeThunkSig()`'s
   * exact shape (WS_WRITE_THUNK's slot): PassThrough's OWN identity
   * `_transform` when the construction site provides no user override
   * (Node's real `PassThrough` — checked directly against @types/node's
   * structural shape, and p3d/p3e's own pin — is exactly `_transform(c,
   * e, cb) { cb(null, c); }`). `chunk` is ALREADY bytes (this file's own
   * chunk representation), so this pushes it straight through — no
   * dyn-boxing round trip needed at all, unlike a real user override's
   * dyn-typed completion-callback data slot. */
  identityTransformThunk(): number {
    return this.cached("identityTransformThunk", () => {
      const idx = this.mb.declareFunc(this.writeThunkSig(), "%w.ws.identityTransformThunk");
      const c = new Code();
      const THIS = 1, CHUNK = 2;
      c.localGet(THIS);
      c.localGet(CHUNK);
      c.i32Const(0); // front: false
      c.call(this.pushCore());
      c.drop();
      // NAMED SIBLING (P2-1 continuation, NOT fixed here): this already
      // pushed synchronously above (never needed the push-timing fix —
      // it never bundled push with completion the way afterTransformCore
      // did), so the removal of that function is a pure mechanical
      // substitution here — err/data were always null on this path
      // (afterTransformCore's own null-data branch was a no-op). LAYER 5:
      // afterWriteCore no longer does its own bookkeeping (pop/decrement
      // /clear-writing) — that moved to afterWriteHeadCore — so this MUST
      // call both now, or a bare PassThrough would silently stop
      // advancing its own write queue at all. Both calls stay
      // UNCONDITIONAL/immediate here, UNGATED by WS_SYNC — a bare
      // PassThrough's completion is still never deferred, unlike a
      // user-supplied _write/_transform's (routed through
      // writeDoneLandingCore, assembler/stream/done-clos.ts's doneClosFor). Out of this
      // round's authorized scope; this section's own header has the full
      // note (1814's own `mid` stage IS a bare PassThrough and stays
      // byte-exact regardless — verified, not just assumed).
      const CBCLOS = 5;
      c.localGet(THIS);
      c.refNull(this.errType());
      c.call(this.afterWriteHeadCore());
      c.localSet(CBCLOS);
      c.localGet(THIS);
      c.refNull(this.errType());
      c.localGet(CBCLOS);
      c.call(this.afterWriteCore());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }], c.bytes());
      return idx;
    });
  },

  /** `(clos, this) -> void` — `finalThunkSig()`'s exact shape
   * (WS_FINAL_THUNK's slot): every Transform/PassThrough construction
   * needs SOME bridge here regardless of whether the program supplied a
   * `_flush` override — Node's real internal `_final` (`final` in
   * transform.js) ALWAYS runs the push(null)-then-finish sequence, with
   * or without a `_flush` (measured directly, p3e: a bare `PassThrough`
   * with no `_flush` at all still cycles prefinish→end→finish cleanly,
   * nothing extra pushed). Reuses `flushDoneCore` directly with a null
   * error and null data — its own "no data to push" branch already skips
   * straight to the unconditional push(null) + `finalDoneCore` tail. */
  identityFlushThunk(): number {
    return this.cached("identityFlushThunk", () => {
      const idx = this.mb.declareFunc(this.finalThunkSig(), "%w.ws.identityFlushThunk");
      const c = new Code();
      const THIS = 1;
      c.localGet(THIS);
      c.refNull(this.errType());
      c.refNull(this.deps.bytesStructType());
      c.call(this.flushDoneCore());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(clos, argsVec) -> dyn` — `deps.thunkSig()`'s exact shape: the
   * BUILD RULING's genuine no-op 'prefinish' listener Transform/
   * PassThrough construction registers on itself, ported from Node's
   * real `internal/streams/transform.js` (fetched directly, v24.18.1,
   * matching this environment's own `node -v`): `this.on('prefinish',
   * prefinish)`, a backward-compat shim for pre-`_flush` code that
   * overrode `_final` directly. `prefinish()`'s body — `if (this._final
   * !== final) { final.call(this); }` — is PROVABLY dead in this tier
   * (classes/shape-member.ts's own underscore-method fence hard-refuses any
   * Transform/PassThrough subclass declaring `_final`, since "final" is
   * not in either class's `accepted` list, SC1090) — so this thunk does
   * nothing at all, ever; it exists ONLY so eventNames()/listenerCount/
   * rawListeners/removeAllListeners('prefinish') see the SAME single
   * real entry Node's own construction leaves behind (p3j/p3k's own
   * measurements — a fresh instance's eventNames() === ["prefinish"],
   * listenerCount === 1, and removeAllListeners('prefinish') empties it
   * exactly like any other real entry, matching Node byte-for-byte). */
  prefinishShimThunk(): number {
    return this.cached("prefinishShimThunk", () => {
      const idx = this.mb.declareFunc(this.deps.thunkSig(), "%w.rs.prefinishShim");
      const c = new Code();
      c.globalGet(this.deps.undefinedDynGlobal());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    identityTransformThunk: (typeof sbTransformPart)["identityTransformThunk"];
    identityFlushThunk: (typeof sbTransformPart)["identityFlushThunk"];
    prefinishShimThunk: (typeof sbTransformPart)["prefinishShimThunk"];
  }
}
