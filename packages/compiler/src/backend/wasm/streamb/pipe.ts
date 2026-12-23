/* StreamBuilder part: readable.pipe and unpipe: the shared src/dst
 * closure, its 'data', 'drain' and 'end' listeners.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import { RS_PIPE_DEST, RS_PIPE_ONDATA, RS_PIPE_ONDRAIN, RS_PIPE_ONEND } from "./state.js";
import { EQ_HEAP, PIPE_SRC, PIPE_DST } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbPipePart = {
  /* ── pipe() (STAGE C PASS 2) ──────────────────────────────────────── */

  /** pipe()'s own shared closure shape — one instance per pipe() call,
   * referenced by all three internal listeners (ondata/ondrain/onend);
   * each routes to different behavior through its OWN thunk, not a
   * different closure. Keyed (not shape-interned): a coincidental match
   * with some unrelated two-root-ref struct elsewhere must never alias. */
  pipeClosT(): number {
    if (this.pipeClosTField !== null) return this.pipeClosTField;
    const root = this.deps.rootRef();
    this.pipeClosTField = this.mb.openStructType("stream.pipeClos", [
      { storage: root, mutable: false }, // PIPE_SRC
      { storage: root, mutable: false }, // PIPE_DST
    ]);
    return this.pipeClosTField;
  },

  pipeClosRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pipeClosT() };
  },

  /** `(dyn) -> bytes` — Node forwards whatever 'data' delivers to
   * `dest.write()` unchanged; this tier's chunk list is always bytes
   * internally, but the DYN box a 'data' emission builds is bytes-kind
   * normally and STR-kind when the source is `setEncoding`'d (1744's own
   * shape: an encoded source still piping bytes-exactly into a
   * Writable) — re-encode a STR-kind chunk back rather than assuming
   * BYTES (which would `bytesPayloadBytes`'s own ref.cast trap on it). */
  chunkDynToBytesCore(): number {
    return this.cached("chunkDynToBytesCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.dynRef()], [this.deps.bytesRef()]), "%w.rs.chunkDynToBytes");
      const c = new Code();
      const D = 0;
      c.localGet(D);
      c.structGet(this.deps.dynT(), DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifResult(this.deps.bytesRef());
      c.localGet(D);
      c.structGet(this.deps.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(this.deps.bytesFromStrUtf8("Buffer"));
      c.else_();
      this.deps.bytesPayloadBytes(c, (cc) => cc.localGet(D));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** pipe()'s 'data' listener thunk (events.ts's uniform `(clos: eq,
   * args: dynArr) -> dyn`): `dest.write(chunk)`; a false return pauses
   * the source (Node's own `ondata`/backpressure pair, 1693's shape). */
  pipeOndataThunk(): number {
    return this.cached("pipeOndataThunk", () => {
      const idx = this.mb.declareFunc(this.deps.thunkSig(), "%w.rs.pipeOndata");
      const c = new Code();
      const CLOS = 0, ARGS = 1, CL = 2, CHUNK = 3, BYTES = 4, RETB = 5;
      c.localGet(CLOS);
      c.refCast(this.pipeClosT());
      c.localSet(CL);
      this.deps.dynArrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(0), "arg");
      c.localSet(CHUNK);
      c.localGet(CHUNK);
      c.call(this.chunkDynToBytesCore());
      c.localSet(BYTES);
      c.localGet(CL);
      c.structGet(this.pipeClosT(), PIPE_DST);
      c.localGet(BYTES);
      c.refNull(this.deps.voidClos().clos);
      c.call(this.writeCore());
      c.localSet(RETB);
      c.localGet(RETB);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CL);
      c.structGet(this.pipeClosT(), PIPE_SRC);
      c.call(this.pauseCore());
      c.end();
      c.globalGet(this.deps.undefinedDynGlobal());
      this.mb.setBody(idx, [this.pipeClosRef(), this.deps.dynRef(), this.deps.bytesRef(), I32], c.bytes());
      return idx;
    });
  },

  /** pipe()'s 'drain' listener thunk on the DESTINATION: resumes the
   * SOURCE (Node's own `ondrain`). Zero-arg in spirit (drain carries no
   * payload); the uniform thunk sig still takes the args vector, unread. */
  pipeOndrainThunk(): number {
    return this.cached("pipeOndrainThunk", () => {
      const idx = this.mb.declareFunc(this.deps.thunkSig(), "%w.rs.pipeOndrain");
      const c = new Code();
      const CLOS = 0, CL = 2;
      c.localGet(CLOS);
      c.refCast(this.pipeClosT());
      c.localSet(CL);
      c.localGet(CL);
      c.structGet(this.pipeClosT(), PIPE_SRC);
      c.call(this.resumeCore());
      c.globalGet(this.deps.undefinedDynGlobal());
      this.mb.setBody(idx, [this.pipeClosRef()], c.bytes());
      return idx;
    });
  },

  /** pipe()'s 'end' listener thunk on the SOURCE (registered `once`):
   * `dest.end()` (Node's own `onend`, gated by the `{end}` option at the
   * REGISTRATION site — this thunk itself is only ever wired up when
   * pipe()'s own `end` argument is true). */
  pipeOnendThunk(): number {
    return this.cached("pipeOnendThunk", () => {
      const idx = this.mb.declareFunc(this.deps.thunkSig(), "%w.rs.pipeOnend");
      const c = new Code();
      const CLOS = 0, CL = 2;
      c.localGet(CLOS);
      c.refCast(this.pipeClosT());
      c.localSet(CL);
      c.localGet(CL);
      c.structGet(this.pipeClosT(), PIPE_DST);
      c.refNull(this.deps.bytesStructType());
      c.i32Const(0); // hasChunk
      c.refNull(this.deps.voidClos().clos);
      c.i32Const(0); // hasCb
      c.call(this.endCore());
      c.globalGet(this.deps.undefinedDynGlobal());
      this.mb.setBody(idx, [this.pipeClosRef()], c.bytes());
      return idx;
    });
  },

  /** `(root: src, dst, endFlag) -> root` — `pipe()` itself: registers the
   * shared closure's three internal listeners, emits 'pipe' on `dst`
   * synchronously (Node's own order — before the first byte can flow),
   * and returns `dst` (Node's `pipe()` return value, lowering/stream/methods.ts's
   * own `type: dst.type`). S050 (registered before this landed): a
   * SECOND simultaneous pipe destination TRAPS rather than silently
   * overwriting or fanning out — this tier tracks one relationship per
   * source, by construction. */
  pipeCore(): number {
    return this.cachedRecursive(
      "pipeCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.rootRef(), I32], [this.deps.rootRef()]), "%w.rs.pipe"),
      (idx) => {
        this.mb.declareFuncRef(this.pipeOndataThunk());
        this.mb.declareFuncRef(this.pipeOndrainThunk());
        this.mb.declareFuncRef(this.pipeOnendThunk());
        const c = new Code();
        const ROOT = 0, DST = 1, ENDFLAG = 2, ST = 3, CLOS = 4, ARGS = 5;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_DEST);
        c.refIsNull();
        c.i32Eqz();
        c.ifResult(this.deps.rootRef());
        // S050: already piping — loud named trap, not a silent overwrite.
        this.deps.fence(c, (cc) => this.deps.lit(cc, "multiple simultaneous pipe() destinations are not supported yet (SEMANTICS.md S050)"));
        c.localGet(DST);
        c.else_();
        c.localGet(ROOT);
        c.localGet(DST);
        c.structNew(this.pipeClosT());
        c.localSet(CLOS);
        c.localGet(ST);
        c.localGet(DST);
        c.structSet(this.stateT(), RS_PIPE_DEST);
        // 'data' on the source.
        c.localGet(ROOT);
        this.deps.lit(c, "data");
        c.localGet(CLOS);
        c.refFunc(this.pipeOndataThunk());
        c.localGet(CLOS);
        c.i32Const(0); // once
        c.i32Const(0); // prepend
        c.call(this.deps.entryAppend());
        c.localGet(ST);
        c.localGet(CLOS);
        c.structSet(this.stateT(), RS_PIPE_ONDATA);
        // Registering 'data' directly via entryAppend (not the frontend's
        // own `.on('data', cb)` dispatch) bypasses the hook that call
        // site normally fires afterward — replicate it explicitly:
        // Node's real pipe() calls `src.resume()` itself (this IS that
        // call, `onDataAdded`'s own "auto-resume unless explicitly
        // paused" gate already matching Node's `flowing !== false`).
        c.localGet(ROOT);
        c.call(this.onDataAdded());
        // 'drain' on the destination.
        c.localGet(DST);
        this.deps.lit(c, "drain");
        c.localGet(CLOS);
        c.refFunc(this.pipeOndrainThunk());
        c.localGet(CLOS);
        c.i32Const(0);
        c.i32Const(0);
        c.call(this.deps.entryAppend());
        c.localGet(ST);
        c.localGet(CLOS);
        c.structSet(this.stateT(), RS_PIPE_ONDRAIN);
        // 'end' on the source, ONCE — only when the caller asked for it
        // (the default; lowering/stream/methods.ts's own `end` argument, always a
        // compile-time literal per its lowering — a literal `false`
        // refuses at the emitter dispatch site, never reaches here).
        c.localGet(ENDFLAG);
        c.ifVoid();
        c.localGet(ROOT);
        this.deps.lit(c, "end");
        c.localGet(CLOS);
        c.refFunc(this.pipeOnendThunk());
        c.localGet(CLOS);
        c.i32Const(1); // once
        c.i32Const(0);
        c.call(this.deps.entryAppend());
        c.localGet(ST);
        c.localGet(CLOS);
        c.structSet(this.stateT(), RS_PIPE_ONEND);
        c.end();
        // 'pipe' on the destination — synchronous, zero-arg (the file
        // header's own scoped-down decision: no existing primitive boxes
        // a class instance into dyn, and no claim this pass reads the
        // argument — see the pipe design report for the measured sibling
        // evidence).
        this.emitNoArgFrom(c, DST, "pipe", ARGS);
        c.localGet(DST);
        c.end();
        this.mb.setBody(idx, [this.stateRef(), this.pipeClosRef(), this.deps.dynArrRef()], c.bytes());
      },
    );
  },

  /** `(root: src, dst: root|null, hasDst) -> root` — `unpipe()`: removes
   * the three listeners BY IDENTITY (events.ts's `removeLast`, Node's own
   * mechanism), emits 'unpipe' on the destination, and clears the pipe
   * state — a no-op when not currently piping, or when `dst` is given
   * and does not match the active destination (Node's own semantics: an
   * unpipe naming an uninvolved stream does nothing). Always returns
   * `src` (lowering/stream/methods.ts's own `type: receiver.type`). */
  unpipeCore(): number {
    return this.cachedRecursive(
      "unpipeCore",
      () =>
        this.mb.declareFunc(
          this.mb.funcType([this.deps.rootRef(), this.deps.rootRef(), I32], [this.deps.rootRef()]),
          "%w.rs.unpipe",
        ),
      (idx) => {
        const c = new Code();
        const ROOT = 0, DST = 1, HASDST = 2, ST = 3, DSTVAL = 4, ARGS = 5;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_DEST);
        c.refIsNull();
        c.i32Eqz(); // is piping
        c.localGet(HASDST);
        c.i32Eqz(); // no dst arg given -> always matches
        c.localGet(HASDST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_DEST);
        c.localGet(DST);
        c.refEq();
        c.i32And(); // has dst arg AND it matches
        c.i32Or();
        c.i32And(); // is-piping AND (no-arg OR matches)
        c.ifVoid();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_DEST);
        c.localSet(DSTVAL);
        c.localGet(ROOT);
        this.deps.lit(c, "data");
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_ONDATA);
        c.call(this.deps.removeLast());
        c.localGet(DSTVAL);
        this.deps.lit(c, "drain");
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_ONDRAIN);
        c.call(this.deps.removeLast());
        // RS_PIPE_ONEND may be null (endFlag was false at pipe() time, or
        // it already self-removed via its own `once`) — removeLast's own
        // no-match-is-a-no-op contract (its header) makes this safe
        // unconditionally, no extra null check needed.
        c.localGet(ROOT);
        this.deps.lit(c, "end");
        c.localGet(ST);
        c.structGet(this.stateT(), RS_PIPE_ONEND);
        c.call(this.deps.removeLast());
        this.emitNoArgFrom(c, DSTVAL, "unpipe", ARGS);
        c.localGet(ST);
        c.refNull(this.deps.rootStruct());
        c.structSet(this.stateT(), RS_PIPE_DEST);
        c.localGet(ST);
        c.refNull(EQ_HEAP);
        c.structSet(this.stateT(), RS_PIPE_ONDATA);
        c.localGet(ST);
        c.refNull(EQ_HEAP);
        c.structSet(this.stateT(), RS_PIPE_ONDRAIN);
        c.localGet(ST);
        c.refNull(EQ_HEAP);
        c.structSet(this.stateT(), RS_PIPE_ONEND);
        c.end();
        c.localGet(ROOT);
        this.mb.setBody(idx, [this.stateRef(), this.deps.rootRef(), this.deps.dynArrRef()], c.bytes());
      },
    );
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    pipeClosT: (typeof sbPipePart)["pipeClosT"];
    pipeClosRef: (typeof sbPipePart)["pipeClosRef"];
    chunkDynToBytesCore: (typeof sbPipePart)["chunkDynToBytesCore"];
    pipeOndataThunk: (typeof sbPipePart)["pipeOndataThunk"];
    pipeOndrainThunk: (typeof sbPipePart)["pipeOndrainThunk"];
    pipeOnendThunk: (typeof sbPipePart)["pipeOnendThunk"];
    pipeCore: (typeof sbPipePart)["pipeCore"];
    unpipeCore: (typeof sbPipePart)["unpipeCore"];
  }
}
