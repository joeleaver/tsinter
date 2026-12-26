/* What stream.ts's StreamBuilder needs from the module it builds into:
 * StreamDeps (the emitter's types, helpers and the surfaces of
 * events.ts, dyn.ts and nexttick.ts it calls). */
import { Code } from "../code.js";
import type { IrBytesKind } from "../../../ir/nodes.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { ValType } from "../module.js";
import type { OwnReason } from "../dyn-array.js";

export interface StreamDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  /** The %Readable hierarchy ROOT's own struct — every general helper's
   * receiver parameter, mirroring events.ts's `rootRef`/`rootStruct`. A
   * subclass struct is a wasm SUBTYPE (classes.ts's gate lift), so
   * upcasts are free. */
  rootRef: () => ValType;
  rootStruct: () => number;
  bytesRef: () => ValType;
  strRef: () => ValType;
  /** %w.bytes.length — (bytes) -> f64. */
  bytesLength: () => number;
  /** %w.bytes.slice:u8 — (bytes, f64 start, f64 end) -> bytes, a fresh
   * copy over relative/clamped indices. */
  bytesSlice: (kind: IrBytesKind) => number;
  /** %w.bytes.fromStr:utf8 — (str) -> bytes, `push(str)`'s plain-UTF-8
   * decode (pushStrEnc's explicit-encoding form is pass 2). */
  bytesFromStrUtf8: (kind: IrBytesKind) => number;
  errRef: () => ValType;
  /** The exception cell's kind global — nonzero after a call means an
   * uncaught throw happened; the caller (nexttick.ts's drain, or this
   * file's own dispatcher) traps. */
  excKind: () => number;
  dynArrRef: () => ValType;
  dynArrBufType: () => number;
  dynArrStructType: () => number;
  /** dyn.ts's arrOwn: element `i` of an internal dyn vector (dyn-array.ts). */
  dynArrOwn: (c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void, why: OwnReason) => void;
  /** Boxes the raw bytes ref `pushBytes` leaves into a dyn BYTES value, for
   * the 'data' event's one-element tuple: a Buffer where the value is
   * marked one, as every chunk of a byte stream is (bytes-mark.ts). */
  boxBytes: (c: Code, pushBytes: (c: Code) => void) => void;
  /** events.ts's general dispatch — 'data'/'readable'/'end'/'close' all
   * ride this SAME path any user-defined event uses (the emitData ABI
   * decision above). */
  emitDispatch: () => number;
  /** events.ts's `(root, name) -> f64` listener count — used to gate the
   * direct-emit fast path ("has a 'data' listener"). */
  countOf: () => number;
  hasErrorListeners: () => number;
  errDispatch: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** Build a FRESH error VALUE (not committing to the exception cell) —
   * the construction half of assembler/errors/set-cell.ts's `emitSetCellError`, for errors
   * this file raises itself (ERR_STREAM_PUSH_AFTER_EOF, ERR_METHOD_NOT_
   * IMPLEMENTED). */
  buildErrorLit: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, codeLit: string | null) => void;
  /** Commit an already-built, DYNAMICALLY-typed error reference (already
   * on the stack via `pushErr`) to the exception cell as an uncaught
   * throw — the trap fires at the caller (nexttick.ts's drain loop
   * already checks `excKind` after every dispatched entry). */
  setUncaughtError: (c: Code, pushErr: (c: Code) => void) => void;
  /** If the exception cell holds a pending OBJ-kind exception rooted in
   * %Error (a genuine Error instance/subclass — the only shape this
   * tier's `RS_ERROR` slot can hold), pushes it (errRef, non-null) and
   * CLEARS the cell — `callRead`'s D2 fix, `errorOrDestroy(this, err)`'s
   * equivalent, inlined since `_read`'s call site has no AST try/catch
   * node to hang a catch block off of. Otherwise pushes null and leaves
   * the cell untouched (a non-Error throw keeps propagating through the
   * ordinary pending-check path unless the caller takes it with
   * carryThrown). */
  tryCatchAsError: (c: Code) => void;
  /** Does a thrown value that is no Error go to the stream's 'error'
   * listeners (thrown-consumers.ts)? Else no hook throws one, or it stays
   * pending, and the next two are unused. */
  thrownToStreams: boolean;
  /** `() -> errRef`: take the pending exception, which is no Error, carried
   * inside one; null for a false value (assembler/stream/carried-error.ts). */
  carryThrown: () => number;
  /** `() -> ()`: a pending carried value becomes the value it carries. */
  raiseCarried: () => number;
  /** Take the pending exception, whatever it is, out of the cell; pushes it
   * (eq ref), or null if it is a false value. */
  takeThrown: (c: Code) => void;
  /** Put one that takeThrown pushed back into the cell. */
  raiseThrown: (c: Code, pushThrown: (c: Code) => void) => void;
  /** nexttick.ts's raw-marker seam — the stage-0 queue every deferred
   * stream emission rides (this file's own header). */
  enqueueRaw: () => number;
  rawFnType: () => number;
  /** %w.bytes.new:u8 — (f64 len) -> bytes, a zeroed buffer (the empty-
   * read/no-data-available answer needs a real zero-length bytes value
   * in a couple of paths, not a null). */
  bytesNewLen: (kind: IrBytesKind) => number;
  /** Local `v` = the Buffer a byte stream makes of the chunk in it
   * (typed/construct.ts toBufferInPlace). */
  toBufferInPlace: (c: Code, v: number, unless?: (c: Code) => void) => void;
  /** What the kind of the bytes a shared helper makes adds to its name
   * (codeb/bytes-marks.ts). */
  bytesKindSuffix: (kind: IrBytesKind) => string;
  /** The raw `i8` storage array type (typedarrays.ts's `bufType()`) —
   * needed alongside `bytesStructType` for hand-rolled multi-chunk
   * concatenation (`array.copy` over the shared byte-granular storage,
   * the SAME representation BytesBuilder's own slice/concat helpers (typed/)
   * use — read directly rather than duplicated through a Vec<bytes>
   * dependency this file has no other use for). */
  bytesBufType: () => number;
  /** The `$bytes` struct type index — field 0 storage (ref array i8),
   * field 1 off (i32 bytes), field 2 len (i32 elements); typed/bytes-fields.ts's
   * own private layout, stable and read here by hand for the same reason
   * as `bytesBufType`. */
  bytesStructType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;

  /* ── PASS 2 additions ──────────────────────────────────────────────── */

  /** %w.bytes.toStr:utf8 — (bytes<u8>) -> str, the WHATWG maximal-subpart
   * decode (typed/to-string.ts's `toStrHelper`, already corpus-proven by
   * Buffer.prototype.toString) — reused verbatim for setEncoding's
   * decode-out direction; never throws. */
  toStrUtf8: () => number;
  /** %w.bytes.fromStr:<enc> — (str) -> bytes<u8>, keyed by ENC_NAMES'
   * index (typed/from-string.ts's `fromStrHelper`, one function per canonical
   * encoding, already interned/proven elsewhere for Buffer.from). Used
   * both by pushStrCore's RS_PUSH_ENC dispatch and by the re-encode half
   * of the utf8 decode step. */
  fromStrByEnc: (encTag: number, kind: IrBytesKind) => number;
  /** dyn.ts's boxStr — boxes a raw string ref into a dyn STR value (the
   * encoded-mode 'data' payload and sc.text's promise fulfillment). */
  boxStr: (c: Code, pushValue: (c: Code) => void) => void;
  /** dyn.ts's own dyn value ref type — needed as an `ifResult` type
   * wherever this file branches between `boxStr`/`boxBytes` (both box TO
   * this same type). */
  dynRef: () => ValType;
  /** dyn.ts's undefinedGlobal — the immortal dyn `undefined` singleton,
   * for-await's EOF sentinel (lowerForAwaitReadable's `dynTest
   * "undefined"` check). */
  undefinedDynGlobal: () => number;
  /** promises.ts's promise type/ref, mint, and settle — the machinery
   * nextChunkDyn/sc.text/sc.buffer/sc.json return into, and that
   * statemachine.ts's OWN compiled `await` already knows how to park on
   * and resume from (no new scheduling machinery needed here — see this
   * file's header). */
  promRef: () => ValType;
  promMint: () => number;
  /** %w.async.settle(p, kind, f64, ref, pre, state) — state 1 fulfilled,
   * 2 rejected; kind is one of `excTag`'s five tags, matching the
   * exception cell's own payload encoding (promises.ts's header: a
   * promise payload rides the identical (kind,f64,ref,pre) triple). */
  promSettle: () => number;
  /** The exception-cell payload tags settle's `kind` argument takes —
   * f64/bool/str numeric-ish payloads, ref for an arbitrary GC ref (dyn
   * boxes and raw bytes both ride this one), obj for an Error-hierarchy
   * instance (needs `pre` computed via `errPreOf`). */
  excTag: { f64: number; bool: number; str: number; ref: number; obj: number };
  /** An already-evaluated errRef's DYNAMIC class-interval position
   * ("pre"), pushed as an i32 — the generic vtable read
   * (`CLASS_VT`/`CI_PRE`) emitter.ts's own `setUncaughtError` already
   * uses inline, factored out so this file's new reject paths (an
   * observed RS_ERROR re-thrown into a promise rejection) can restore
   * the SAME dynamic class a `catch (e) { e instanceof Error }` needs. */
  errPreOf: (c: Code, pushErr: (c: Code) => void) => void;
  /** %w.json.parse(text) -> dyn, OR a pending SyntaxError left in the
   * exception cell (jsonb/value.ts's own contract — the caller must check
   * `excKind`/use `tryCatchAsError` after calling, exactly like any other
   * may-throw helper this file already calls). sc.json's parse step. */
  jsonParse: () => number;
  /** The array argument's VecInfo pieces (arrays.ts) for `readable.
   * fromArr` — struct/bufType/elemVal for whichever of the two concrete
   * shapes (array<string>, array<bytes<u8>>) the call site has, decided
   * at compile time by the `strings` boolLit lowering/stream/module-calls.ts always
   * supplies. */
  vecStruct: (strings: boolean) => number;
  vecBufType: (strings: boolean) => number;
  vecElemVal: (strings: boolean) => ValType;

  /* ── STAGE C additions ────────────────────────────────────────────── */

  /** The shared zero-arg void closure pair (emitter.ts's own
   * `closPairFor([], [])`, the SAME identity every `() => void`-typed
   * value in the whole program maps to) — every `write(chunk, cb)`/
   * `end(cb)` user callback lowers to exactly this shape (wReqT's own
   * header), so this file calls it back directly rather than building a
   * second, redundant closure-pair machinery of its own. */
  voidClos: () => { clos: number; fn: number };

  /* ── STAGE C PASS 2 additions: pipe() ─────────────────────────────── */

  /** events.ts's `(root, name, clos, thunk, orig, once, prepend) -> void`
   * — the SAME registration path a user `.on()`/`.once()` call goes
   * through (emitter.ts's own dispatch), reused directly for pipe()'s
   * three internal 'data'/'drain'/'end' listeners rather than inventing
   * a parallel registry. */
  entryAppend: () => number;
  /** events.ts's `(root, name, cb) -> void` — off/removeListener by
   * IDENTITY (the LAST matching entry), the exact mechanism Node's own
   * unpipe() uses (its `src.removeListener('data', ondata)`). */
  removeLast: () => number;
  /** dyn.ts's `$dyn` struct type index — needed raw (not the `dynRef()`
   * ValType wrapper already above) wherever this file reads a dyn
   * value's OWN kind tag directly (pipe's ondata thunk: Node forwards
   * whatever 'data' delivers — bytes normally, a STRING on an
   * encoding'd source, 1744's own shape — to `dest.write()` unchanged;
   * this tier's write() only accepts bytes, so ondata re-encodes a
   * STR-kind chunk back rather than assuming BYTES). */
  dynT: () => number;
  /** dyn.ts's raw `$str` type index (mirrors `bytesStructType`/
   * `bytesBufType` above — a type a `refCast` needs by number, not the
   * `strRef()` ValType wrapper). */
  strType: () => number;
  /** dyn.ts's `bytesPayloadBytes` — from a `$dyn` the caller pushes
   * (already known BYTES-kind), the raw `$bytes` ref (unwraps the
   * `{bytes, isBuffer}` box `boxBytes` builds, the inverse
   * operation). */
  bytesPayloadBytes: (c: Code, pushDyn: (c: Code) => void) => void;
  /** events.ts's/dyn.ts's uniform listener-thunk call-glue type index —
   * `(clos: eq, args: dynArr) -> dyn` — needed raw to DECLARE pipe()'s
   * own three internal thunks with the exact type `entryAppend`'s THUNK
   * parameter expects. */
  thunkSig: () => number;
  /** LAYER 6 (P2-1 fix round, bounded diagnosis): events.ts's DEDICATED
   * 'error'-bucket call-glue type index — `(clos: eq, err: errRef) ->
   * void`, a real error reference directly, no dyn box at all (events.ts
   * own "one exception"). `errDispatch()`/`hasErrorListeners()` read
   * ONLY `reg.errBucket` (confirmed by reading both bodies) — a listener
   * registered through the GENERAL family (`entryAppend`, `thunkSig()`)
   * lands in `reg.head` instead, under a bucket literally named "error",
   * structurally invisible to both. `pipelineErrThunk` MUST be declared
   * against THIS signature, not `thunkSig()`, to be reachable at all. */
  errThunkSig: () => number;
  /** events.ts's `(root, clos, thunk, once, prepend) -> void` — the
   * err-bucket's OWN registration door (mirrors `entryAppend` for the
   * general family, no `name` param since the bucket IS "error" by
   * definition, no `orig` param since internal registrations have no
   * wrapped-listener identity to track — events.ts's own errEntryAppend
   * header). `pipelineErrThunk`'s own registration (pipelineRegister
   * OneStage) MUST call THIS, not `entryAppend`, or `errDispatch` never
   * sees it (this dep's own header has the full measured story). */
  errEntryAppend: () => number;

  /* ── STAGE C dyn-adapter phase: pending-check hardening ────────────── */

  /** %w.err.reportUncaught() — emitter.ts's shared bare-uncaught-throw
   * reporter (S007's trap-report bridge), exposed as a raw function
   * index (matching timers.ts's/nexttick.ts's own `reportUncaught`
   * convention) for the ONE call site here that needs a genuine
   * immediate crash rather than a caught-and-routed error:
   * `doWriteCore`'s `_write`/`_writev` dispatch. Node's own `doWrite`
   * (internal/streams/writable.js) wraps neither in a try/catch —
   * measured via d13-sync-throw-write.cjs, a synchronous throw crashes
   * real Node immediately, before any later script statement runs.
   * Call after confirming `excKind()` is nonzero:
   * `globalGet(excKind()); ifVoid(); call(reportUncaught()); end();` —
   * never returns. `_final`/`_destroy` do NOT use this — Node wraps
   * those internally and routes a thrown error through the ordinary
   * async completion-callback landing instead (maybeFinishCore/
   * buildDestroyErrCore's own `tryCatchAsError`-based fixes, measured
   * separately via d13b/d13c — the sibling rule's own lesson: don't
   * assume symmetry). */
  reportUncaught: () => number;

  /* ── STAGE D P2 additions: pipeline()'s FIN_KIND_DYN final callback ── */

  /** dyn.ts's `(fn: dyn, args: dynArr, name: str) -> dyn` call machinery
   * — the SAME path `emitFnEvalCall`'s bare `f(...)` form and the
   * `callFn` jsOp both dispatch through. Needed for `firePipelineFinal`'s
   * DYN branch: 1814's `wrap(fn)` helper returns a value the frontend
   * cannot pin to a static func type, so `pipeline`'s lowering routes
   * through `stream.pipelineDyn` and the final callback has to be called
   * THIS way rather than through a typed thunk. A pending exception left
   * behind (the callee itself throwing) is NOT checked here — the SAME
   * "caller already checks" contract `jsonParse` documents above:
   * `firePipelineFinal` only ever runs via `dispatchPipelineFinal`,
   * itself always reached through `enqueueRaw()`, so nexttick.ts's own
   * drain loop checks `excKind()` right after this function returns. */
  callFn: () => number;
  /** dyn.ts's `(e: errRef nullable) -> dyn` — boxes a real Error value
   * into the SAME dyn OBJ box `String(e)`/JSON.stringify would see
   * (S021's enumerable-name/message/code shape), for the DYN callback's
   * first argument. Live-measured (`node -e ...pipeline(...)`, both the
   * success and mid-stream-error shapes): Node calls the pipeline
   * callback with TWO arguments always — `(err, val)` — and `val` is
   * observed `undefined` in every shape this tier's corpus exercises
   * (including an async-generator final stage that itself returns a
   * value), so the DYN dispatch's second element is a fixed
   * `undefinedDynGlobal`, never threaded from anywhere. */
  fromError: () => number;
  /** dyn.ts's `(d: dyn) -> errRef nullable` — the REVERSE of `fromError`,
   * for pipeline's own internal 'error' listener thunk: `errDispatch()`'s
   * emit path boxes the stage's real RS_ERROR through `fromError()`
   * before any registered thunk sees it (dyn.ts's own header — every
   * real errRef crossing into dyn is minted through that ONE box), so
   * unboxing back through the SAME cache scan recovers the identical
   * instance `pipelineFinishImpl` needs (an errRef, not a dyn box). */
  toError: () => number;
}
