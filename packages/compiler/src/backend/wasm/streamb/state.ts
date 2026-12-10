/* The stream state struct's field indices: `$w.rs.state`'s readable
 * side (RS_*), then the writable side and the fields every later pass
 * appended (WS_*, the destroy, pipe and finished() slots). What
 * stream.ts's StreamBuilder, its parts (streamb/) and the Assembler's
 * stream parts that build or read a stream share. */

/** The %Readable-rooted class's OWN injected prefix field, past the
 * emitter pair (classes.ts's gate lift: vt, EMITTER_REG, EMITTER_NAME,
 * then this one) — the WasmGC translation of C's lazily-allocated
 * stream-state pointer. */
export const STREAM_STATE = 3;

/** `$rState`'s field indices. */
export const RS_HWM = 0; // f64
export const RS_LENGTH = 1; // f64 — buffered byte length
export const RS_HEAD = 2; // chunk ref, nullable
export const RS_TAIL = 3; // chunk ref, nullable
export const RS_FLOWING = 4; // i32: -1 unset, 0 paused, 1 flowing
export const RS_READING = 5; // i32 bool
/** Node's real `state.sync` (the lifted internal/streams/readable source,
 * scratchpad/rev/pb/lift.cjs+lift3.cjs — the gate-review's ground truth):
 * true from CONSTRUCTION, set true again immediately before EVERY
 * `_read()`-driven read cycle and cleared right after that SAME cycle's
 * `_read()` call returns (`callRead`'s own bracket) — NOT a one-time
 * "past construction" latch (the gate-round B2 finding: the prior design
 * cleared this once at a stream's first tick, which is wasm-only
 * invented behavior, not Node's). Serves BOTH of Node's two real
 * consumers of `kSync`: `addChunk`'s direct-emit fast-path condition
 * (`pushCore`) and `onEofChunk`'s sync-vs-deferred 'readable' branch
 * (`pushNullCore`) — one field, matching Node's one bit, not two
 * invented ones. Since `_read` is never called before a stream's first
 * real read cycle, `sync` reads `true` for any push()/push(null) that
 * happens synchronously in the SAME stack that merely registered a
 * listener (1687's pin — `push()` right after `.on('data', cb)` still
 * buffers rather than emitting inline, even though `flowing` already
 * reads `true`), which is what the old two-field design was really
 * chasing without the right mechanism. */
export const RS_SYNC = 6;
export const RS_ENDED = 7; // i32 bool
export const RS_END_EMITTED = 8; // i32 bool
/** NOT one of Node's real bits (Node's own `endReadable()` has no
 * "already scheduled" guard at all — it may re-schedule `endReadableNT`
 * on every qualifying `read()` call, relying on `endReadableNT`'s OWN
 * `!endEmitted` recheck at tick time to make repeats harmless) — kept
 * here as this file's own defensive dedup, strictly reducing redundant
 * ticks without changing any OBSERVABLE outcome for a single end cycle;
 * not flagged for removal by the gate round. */
export const RS_END_SCHEDULED = 9; // i32 bool
export const RS_NEED_READABLE = 10; // i32 bool
export const RS_EMITTED_READABLE = 11; // i32 bool
export const RS_RESUME_SCHEDULED = 12; // i32 bool
export const RS_DESTROYED = 13; // i32 bool
export const RS_ERROR = 14; // errRef, nullable
export const RS_EMIT_CLOSE = 15; // i32 bool
export const RS_AUTO_DESTROY = 16; // i32 bool
export const RS_READ_CLOS = 17; // eq, nullable
export const RS_READ_THUNK = 18; // readThunkSig ref, nullable
export const RS_READABLE_LISTENING = 19; // i32 bool
/** Node's real `state.readingMore` — `maybeReadMore`'s own reentrancy
 * guard (R3: ported now, pass 2's buffering builds on it and its absence
 * distorted downstream behavior — pb/b6 pins `_read` filling to the
 * highWaterMark, which needs this loop to exist at all). */
export const RS_READING_MORE = 20; // i32 bool
/* PASS 2 fields (setEncoding/StringDecoder, for-await, stream/consumers —
 * see this file's header for the design). Kept append-only, matching
 * pass 1's own convention. */
/** 0 = byte mode (default); 1 = utf8 string mode (`setEncoding('utf8')`
 * active). The ONLY decoder this pass ports (measured: 1745/2627 are the
 * sole claims exercising the STATEFUL decode-out StringDecoder, and both
 * are pure utf8 — 2628 is entirely the OTHER direction, push(str,enc)/
 * defaultEncoding = Buffer.from(str,enc), stateless, already covered by
 * typed/from-string.ts's fromStrHelper). Any other encoding name refuses BY
 * NAME at the emitter dispatch site (readable.setEncoding's second
 * argument is always a compile-time strLit — lowering/stream/'s own
 * construction — so the refusal is a compile-time name, never a runtime
 * branch guessing at an unported encoding). */
export const RS_ENCODING = 21; // i32 bool (utf8 on/off)
/** The StringDecoder's held-back incomplete UTF-8 tail (0-3 bytes,
 * scr_strdec_tail's ported lookback) — nullable bytes, re-consulted by
 * every subsequent push while RS_ENCODING is on. The chunk LIST itself
 * stays bytes-only (unchanged from pass 1): once decoded, this file
 * RE-ENCODES the decoded text back to utf8 bytes before it ever reaches
 * appendChunk, so no second chunk representation is needed — only the
 * emission step (emitDataFrom) re-decodes back to a string for the dyn
 * box. RS_LENGTH therefore counts utf8 BYTES while encoded where Node
 * counts UTF-16 code units — observable through readableLength AND
 * through push()'s hwm-gated boolean return (S047, registered in the
 * gate's fix round: push("ééé") under hwm 4 answers false here, true in
 * Node). Unexercised by any of this stage's stream claims — they DO
 * push on encoded streams (1745/2627/2629) but every call site discards
 * push()'s return, and none reads readableLength while encoded. */
export const RS_DEC_PENDING = 22; // bytesRef, nullable
/** `push(str)`'s DEFAULT push encoding (the `defaultEncoding` option) —
 * an encTag (ENC_NAMES' index), default 0 (utf8). Orthogonal to
 * RS_ENCODING: this picks how a plain `push(string)` call turns its
 * string into BYTES; RS_ENCODING is the READ-side decoder. Both may be
 * active on the same stream (unverified by any of this stage's six
 * claims in combination — named, not asserted equivalent). */
export const RS_PUSH_ENC = 23; // i32 encTag, ENC_NAMES' index
/** The one parked `nextChunkDyn` continuation (for-await), or null.
 * Single slot: a for-await loop only ever has ONE outstanding call at a
 * time by construction (lowerForAwaitReadable awaits each call before
 * the next). TWO CONCURRENT for-await loops over the SAME stream TRAP
 * LOUDLY at the second park (S049, the gate's fix round — the earlier
 * silent-overwrite form abandoned the first promise unsettled and the
 * program exited 0 with truncated output, the exact silent-wrong-output
 * class rule 1 forbids). Node neither traps nor throws here: it shares
 * ONE cached async iterator and the two loops chain/interleave —
 * machinery this tier doesn't build, so the loud trap is the honest
 * refusal shape. Unreachable by any of the stream claims (verified:
 * none run concurrent iteration). */
export const RS_WAITER = 24; // promRef, nullable
/** 0 = no active stream/consumers subscriber; 1 = text, 2 = buffer, 3 =
 * json (the SC_KIND_* constants below). ONE subscriber at a time — none
 * of the six claims layer two on the same instance. */
export const RS_CONSUMER_KIND = 25; // i32, SC_KIND_*
export const RS_CONSUMER_PROMISE = 26; // promRef, nullable
/** The consumer's growing raw-bytes accumulator — concatenated on every
 * delivered chunk (BEFORE the string/bytes dyn-box choice, so a
 * setEncoding'd source's utf8-reencoded bytes accumulate the same way a
 * plain byte-mode source's do: 2629's r4/r5 "string-chunk stream: text()
 * concatenates the strings, buffer() takes their utf8 bytes" needs
 * exactly this uniform accumulation). text()/json() decode the WHOLE
 * thing once at settle time; buffer() takes it as-is. */
export const RS_CONSUMER_ACC = 27; // bytesRef, nullable
/** `readableObjectMode` — always false EXCEPT a `Readable.from(array)`
 * stream, which Node marks objectMode:true unconditionally (oracle-
 * measured directly: `Readable.from(["a","bc"]).readableObjectMode ===
 * true`, `.readableHighWaterMark === 1` — Node's real `from()` always
 * passes `{objectMode:true, highWaterMark:1}` to the constructor). This
 * tier does NOT implement object-mode's real semantics (count-by-entry
 * buffering) — only the two OBSERVABLE properties or claims read
 * (readableObjectMode, readableHighWaterMark) — a scoped simplification:
 * every hwm-gated decision this file's read/flow machinery makes still
 * uses BYTE/CHAR length, which is safe exactly because for-await (the
 * only consumption mode a fromArr stream reaches this stage) always
 * drains the buffer to empty between chunks, so the `length===0` clause
 * in readCore's own DOREAD computation forces the next `_read()`
 * regardless of what hwm holds — named, not silently assumed
 * equivalent. */
export const RS_OBJECT_MODE = 28; // i32 bool
/** Reentrancy guard for `checkWaiterCore` — found via execution (a real
 * stack overflow, not a theoretical worry): `checkWaiterCore` calls
 * `readCore`, which (its OWN pass-1 logic, unrelated to this pass) may
 * call `callRead()` to prefetch — `_read`'s user body (a `Readable.from`
 * stream's OWN native thunk, in the corpus case that surfaced this) can
 * itself `push()`, whose tail (this pass's own addition) calls
 * `checkWaiterCore` AGAIN, still nested inside the FIRST call's own
 * `readCore`. Left unguarded this recurses without bound (a small
 * `Readable.from(array)` was enough to blow the stack, since hwm=1
 * makes readCore's own "prefetch the next one" doRead condition fire on
 * EVERY read). The guard makes every REENTRANT call a no-op; the
 * OUTERMOST call still completes correctly regardless, because by the
 * time its own (possibly reentrant-triggered) `readCore` call returns,
 * whatever the inner reentrancy pushed is already buffered — the outer
 * call reads and settles it exactly once. */
export const RS_CHECKING_WAITER = 29; // i32 bool
/** True once opClose has RUN (the 'close' event dispatched and any armed
 * consumer settled). scRegisterCore's late-registration test: a consumer
 * armed AFTER this flips relies on nobody — opClose, the only settle
 * point in the normal order, has already come and gone — so registration
 * itself settles immediately via settleConsumerCore (the same three-way
 * logic: RS_ERROR → reject, no RS_END_EMITTED → premature close, else
 * transform the (empty) accumulator per kind). Registration BEFORE this
 * flips — including after push(null) but before 'close' (2629 r7/r8) —
 * is untouched: opClose settles it exactly as before. */
export const RS_CLOSE_EMITTED = 30; // i32 bool
export const RS_FIELD_COUNT = 31;

/* STAGE C fields (Writable's own half — construction/write/end/cork,
 * underscore _write/_final/_destroy dispatch, WS-prefixed internal-state
 * compat view). Kept on the SAME $rState struct as the readable-side
 * fields above (append-only, matching pass 1/2's own convention) rather
 * than a second struct type: the C reference's ScrStreamState already
 * carries both `r` and `w` sub-structs unconditionally (gated by
 * readable_side/writable_side booleans, not by which fields physically
 * exist), and emitAlloc (assembler/classes/layout.ts) seeds STREAM_STATE as one nullable
 * ref regardless of which sides a class has — a second struct type would
 * need a second nullable prefix field and a compile-time-known "which
 * struct" branch at every site that touches state, for no benefit: a
 * Readable-only instance's WS_* fields simply stay at their construction
 * default and nothing ever reads them (the frontend's own STREAM_API_
 * MEMBERS/requireSide gate keeps a pure Readable's writable-side members
 * from ever lowering in the first place). */
/** The write-request queue's own highWaterMark (Node's real
 * writableHighWaterMark; RS_HWM is the readable-side default 65536,
 * duplicated here rather than shared because Readable/Writable hwm are
 * INDEPENDENTLY defaultable — a Duplex may set readableHighWaterMark and
 * writableHighWaterMark to different values, lowering/stream/construct.ts's own
 * `streamCtorArgs` head shape already carries them as two separate
 * arguments for the duplex-shaped constructors). */
export const WS_HWM = 31; // f64
export const WS_LENGTH = 32; // f64 — buffered byte length (queued + in-flight)
export const WS_HEAD = 33; // $wReq ref, nullable — the buffered/corked write-request queue
export const WS_TAIL = 34; // $wReq ref, nullable
/** Node's real `state.corked` — a COUNT, not a bool (nested cork() calls
 * stack; writableCorked reads this number directly). */
export const WS_CORKED = 35; // f64
/** A `_write`/`_writev` call is currently in flight (between calling it
 * and its callback running) — Node's real `state.writing`, gates whether
 * `clearBuffer`'s queue-drain loop may pull the next entry synchronously
 * or must wait for `afterWrite`. */
export const WS_WRITING = 36; // i32 bool
/** Node's real `state.sync` on the WRITABLE side — mirrors RS_SYNC's
 * exact role and header: true for the synchronous bracket around a
 * `_write` call (`doWrite`'s own set-true/call/set-false), used by
 * `afterWrite` to decide whether completing synchronously may drain the
 * next queued entry inline (`sync` true: defer via a tick — Node never
 * recurses `_write` synchronously from within another `_write`'s own
 * callback) or immediately (`sync` false: the callback fired on a LATER
 * turn, so calling straight back into `_write` cannot recurse). */
export const WS_SYNC = 37; // i32 bool
/** `end()` was called — Node's real `state.ending` (distinct from
 * `ended`: `ending` flips at the `end()` call itself; `ended` flips once
 * every queued write has actually reached `_write`/`_writev`). */
export const WS_ENDING = 38; // i32 bool
export const WS_ENDED = 39; // i32 bool
export const WS_FINISHED = 40; // i32 bool
export const WS_NEED_DRAIN = 41; // i32 bool
/** Node's real `state.prefinished` — flips once `_final` has run (or was
 * skipped, no override), gating `finishMaybe`'s 'finish' emission exactly
 * like `prefinish` gates it in the lifted source. */
export const WS_PREFINISHED = 42; // i32 bool
export const WS_WRITE_CLOS = 43; // eq, nullable — the bound `_write`/option closure
export const WS_WRITE_THUNK = 44; // writeThunkSig ref, nullable
export const WS_FINAL_CLOS = 45; // eq, nullable
export const WS_FINAL_THUNK = 46; // finalThunkSig ref, nullable
/** `end(cb)`'s own completion callback — fires once (Node's real
 * `state.writable` "finish" listener attached ad hoc by `end`), BEFORE
 * 'finish' listeners run (1688/1741/1811's pin). Not reused across
 * multiple `end()` calls (Node's `end()` after the first is a no-op that
 * still eventually calls a SECOND cb with ERR_STREAM_WRITE_AFTER_END —
 * unbuilt this stage, unclaimed). */
/** `end(cb)`'s own completion callback closure directly (`voidClos().clos`
 * typed, exactly like WREQ_CB_CLOS below — no separate thunk field; see
 * wReqT's header for why the zero-arg shape needs no adapter). */
export const WS_END_CLOS = 47; // voidClos().clos ref, nullable
/** The `_destroy(err, callback)` override/option binding — SHARED across
 * every stream side (Node's `_destroy` is one method regardless of r/w/
 * rw; RS_DESTROYED/RS_ERROR/OP_ERROR/OP_CLOSE are already shared for the
 * exact same reason). Absent (both null): the default path (pass 1's
 * `destroyErrCore` body, now factored into `destroyErrDefaultCore`) runs
 * with no user hook, unchanged. */
export const RS_DESTROY_CLOS = 48; // eq, nullable
export const RS_DESTROY_THUNK = 49; // destroyThunkSig ref, nullable
/** GATE FIX C2/C4: a FIFO of `$wReq` entries whose own per-write callback
 * still needs firing but whose CHUNK was never (and will never be) handed
 * to `_write` — Node discards a destroyed stream's still-queued writes
 * (C4, lifted+measured: `clearBuffer`'s destroyed-path calls each
 * discarded entry's callback with the destroy error) and a write() call
 * that lands on an already-`ending` stream never queues at all (C2,
 * lifted: `_write`'s `kEnding`-check builds `ERR_STREAM_WRITE_AFTER_END`
 * and schedules the callback directly, never touching `writeOrBuffer`).
 * Both routes land here rather than on WS_HEAD/WS_TAIL, which stay
 * reserved for entries that WILL reach `_write`. Fired by OP_FIRE_
 * DISCARDED, scheduled AFTER 'close' (C4's own measured ordering:
 * "_write one / err / close / cb one / cb two"). The error itself is
 * NOT threaded through the call — every callback this tier can compile
 * for `write(chunk, cb)` is the frontend's own zero-arg `() => void`
 * shape (lowering/stream/methods.ts fences any callback declaring the error
 * parameter), so Node's real `cb(err)` and this tier's `cb()` agree on
 * every OBSERVABLE a zero-arg JS callback could read (none) — a
 * dyn-valued (JS-lane, checked-dynamic) write callback is a DIFFERENT
 * shape entirely, refused by name before ever reaching this queue
 * (writable.write's own dyn-callback-value guard, gate fix C5). */
export const WS_DISCARDED = 50; // $wReq ref, nullable
/** GATE FIX F2: which of the two ways a stream became destroyed governs
 * where a LATER write() call's own callback lands relative to 'close' —
 * measured, not assumed (three consistent probes: c-err-queue3.ts vs
 * f-write-after-destroy.ts vs f-mech-explicit-vs-autoDestroy.ts, the last
 * pair identical except for the trigger). TRUE only when an in-flight
 * write's OWN error is what destroyed the stream (afterWriteCore's F1
 * branch sets it, nowhere else) — Node fires a LATER same-shape write's
 * callback SYNCHRONOUSLY then, before 'error'/'close' (matches F1's own
 * queue-drain, which is already synchronous). FALSE (the default, and
 * every EXPLICIT `.destroy()` call whether or not it carries an error)
 * means a later write's callback DEFERS past 'close' — writeCore's own
 * F2 branch schedules it via WS_DISCARDED/OP_FIRE_DISCARDED instead of
 * firing inline. One-way like RS_DESTROYED itself: set at most once, at
 * the same moment, never reset. */
export const WS_DESTROY_SYNC = 51; // i32 bool
/** STAGE C PASS 2, pipe(): ONE active pipe relationship per source — no
 * list (S050, registered before this landed: a second simultaneous
 * `.pipe()` call TRAPS rather than silently overwriting or fanning out).
 * RS_PIPE_DEST null means "not currently piping"; the three closure
 * fields are pipeCore's own internal 'data'/'drain'/'end' listeners
 * (events.ts's entryAppend/removeLast — ordinary registered entries,
 * findable later by IDENTITY, exactly Node's own removeListener
 * mechanism), non-null together with RS_PIPE_DEST and null together
 * without it. unpipeCore nulls all four back out after removing them. */
export const RS_PIPE_DEST = 52; // root ref, nullable
export const RS_PIPE_ONDATA = 53; // eq, nullable — the 'data' listener on THIS (the source)
export const RS_PIPE_ONDRAIN = 54; // eq, nullable — the 'drain' listener on RS_PIPE_DEST
export const RS_PIPE_ONEND = 55; // eq, nullable — the 'end' listener on THIS, once=true
/** STAGE C PASS 2, Transform, GATE FIX C2S-1 (remedy iteration 3 — the
 * FINAL truth, after two remedies that came back out): the
 * `allowHalfOpen` OPTION's value (duplex.new/transform.new/
 * passthrough.new's own construction), stored FAITHFULLY — literal or
 * runtime, `true` or `false`, no gate of any kind — so `stream.prop:
 * allowHalfOpen` reads back exactly what the program passed, AND fully
 * WIRED: `false` auto-ends the writable side once the readable side
 * ends, matching Node's real `endReadableNT` (opEnd's own branch-
 * selection guard + OP_AUTO_END's tick body, that header has the full
 * mechanism story — measured directly against v24.18.1's
 * `internal/streams/readable.js`, not assumed). Node's own default is
 * `true`; this file initializes it that way too (stateEnsure's own
 * default-fields precedent) so a plain Readable/Writable (never touched
 * by duplex/transform/passthrough construction at all) still answers the
 * property correctly if ever read on a non-duplex-shaped instance (Node's
 * own `readable.allowHalfOpen` on a plain Readable answers `undefined`, a
 * DIFFERENT, unmeasured shape — STREAM_PROP_MEMBERS's own dispatch is
 * scoped to duplex-shaped classes only, so this field's value is simply
 * never read for a plain Readable/Writable).
 *
 * HISTORY (worth stating plainly — three remedy iterations on one gate
 * finding, each forced by measured evidence): (1) a compile-time refusal
 * for a literal `false`, cheap while it cost nothing; (2) extended to a
 * runtime trap for the non-literal case, landed alongside; both came OUT
 * once the reviewer's gate measured that they unclaim 1742 (this pass's
 * own claim, whose entire exercised surface — construct-with-false,
 * write/end, flag read-back — this tier already handles byte-exactly,
 * since its own execution trace never reaches the auto-end mechanism at
 * all). SEMANTICS.md briefly carried a draft S051 for THIS trap; it
 * never merged, so it was withdrawn rather than left registered for a
 * divergence that no longer exists here. Because that draft never
 * merged, the number was never occupied under the register's own
 * permanence rule — so S051 was assigned normally, not reused, when a
 * genuinely different divergence (the dyn-adapter phase's
 * completion-callback truthiness gap, `dynDoneClosFor`'s own trap)
 * needed an entry. SEMANTICS.md S051 is live, just for something else
 * entirely than what this comment used to point at. */
export const WS_ALLOW_HALF_OPEN = 56; // i32 bool
/** CORRECTION (1690, both-sides autoDestroy): TRUE only for a stream
 * constructed via duplex.new/transform.new/passthrough.new (set
 * alongside WS_ALLOW_HALF_OPEN at those three construction sites, same
 * lockstep) — FALSE (the default) for readable.new/writable.new's own
 * single-sided construction. Node's real autoDestroy waits for BOTH
 * `_writableState.finished` AND `_readableState.endEmitted` before
 * actually destroying a duplex-shaped stream (measured directly,
 * ORDER-INDEPENDENT — p6a: end() then push(null); p6b: push(null) then
 * end() — `destroyed` stays false through BOTH 'finish' and 'end' either
 * way, only flipping true once both have fired, right before 'close').
 * A single-sided Writable/Readable has no "other side" to wait for at
 * all, so it keeps today's behavior (destroy immediately once ITS own
 * side completes) — this flag is what lets opFinish/opEnd tell the two
 * cases apart at runtime, since all five classes share one struct with
 * no other type tag. */
export const WS_DUPLEX_SHAPED = 57; // i32 bool
/** STAGE D (finished()/eos(), board #77). Which side(s) a finished()/
 * eos() watcher on THIS instance should watch for premature-close —
 * Node's own `readable`/`writable` eos() option booleans, defaulted from
 * `isReadableNodeStream`/`isWritableNodeStream`, which read the RUNTIME
 * OBJECT's actual interface, not any call-site's declared type. Gate
 * review caught a real divergence in the first cut of this field (a
 * compile-time strLit threaded through the IR from the call site's
 * static TypeScript type): `finished(d, cb)` where `d`'s STATIC type is
 * narrowed/upcast to `Writable` but the RUNTIME object is a Duplex —
 * Node still waits for BOTH sides (measured directly: a Duplex whose
 * writable side finishes but whose readable side never ends does not
 * fire `finished()`'s callback at all, even after the writable side is
 * long done); a static-type mechanism would have fired early. STAMPED
 * AT CONSTRUCTION instead — every $rState-minting path unconditionally
 * knows its own root kind, so the stamped value tracks the OBJECT the
 * way Node's own runtime check does, upcasts included, with ZERO
 * frontend/IR change (the original `[recv, cb]` / `[recv]` libCall
 * shapes are unchanged — this field is backend-only, so the LLVM/C
 * lanes, which already handle those exact shapes today, see no diff at
 * all). SEVEN stamp sites (gate finding v4/v5 — a first pass found only
 * the FOUR static-literal construction blocks plus fromArrCore and
 * missed the two `.initDyn` blocks, which mint their own state
 * independently and are the exactly-two classes with DIFFERENT
 * sidedness, so the WS_DUPLEX_SHAPED covering-set precedent — safe
 * because no duplex/transform/passthrough `.initDyn` form exists — does
 * NOT transfer): readable.new/init, readable.initDyn, writable.new/init,
 * writable.initDyn, duplex.new/init, transform.new/init+passthrough.
 * new/init, fromArrCore (Readable.from). FIN_SIDE_UNSET's own header
 * explains the sentinel-default/refuse-by-name net for a missed site.
 *
 * UPCAST REACHABILITY — split by branch, not a blanket "unreachable"
 * (an earlier draft of this comment claimed the whole upcast angle was
 * SC1090-fenced; that was FALSE PROSE, corrected here after the gate
 * measured otherwise — do not restate the blanket version). Two
 * DIFFERENT upcast shapes exist relative to RUNTIME_STREAM_CLASSES'
 * hierarchy (ir/nodes.ts): SAME-branch (%Duplex's own base class IS
 * %Readable — Transform and PassThrough both root at %Duplex, so they
 * inherit this too) is fully EXPRESSIBLE AND OBSERVABLE TODAY —
 * `const r: Readable = someDuplex;` compiles and runs, and DOES produce
 * the static-vs-runtime sidedness divergence this field exists to
 * avoid (measured directly against Node: a Duplex held through a
 * Readable-typed binding, readable side ended, writable side never
 * finished, then destroyed — finished() reports
 * ERR_STREAM_PREMATURE_CLOSE, never "clean"; `wasm-stream-finished.
 * test.ts`'s Readable-binding pin pins this exact shape end to end,
 * compiled and run, not just argued). CROSS-branch (`finished(w, cb)`
 * where `w`'s static type is `Writable` but the constructed object is a
 * Duplex — Writable sits on its own branch off the emitter class, never
 * a base of Duplex) is the ONLY angle still SC1090-fenced ("'Duplex'
 * values where 'Writable' is expected is not supported yet"),
 * independent of finished() entirely; no compiled pin of THAT specific
 * angle is possible until cross-branch upcasting lands. Same-branch
 * siblings not separately pinned (one mechanism, the Readable-binding
 * pin carries the class): Transform→Readable, PassThrough→Readable,
 * Transform→Duplex, PassThrough→Duplex, and user subclasses of any
 * duplex-shaped root held through a Readable- or Duplex-typed binding —
 * all correct for the identical reason (RS_SIDES tracks the
 * CONSTRUCTED OBJECT, never the binding's static type, no matter which
 * root or how many subclass layers sit in between). */
export const RS_SIDES = 58; // i32: FIN_SIDE_R/W/RW
/** The watcher LIST head — every `stream.finished`/`finishedDyn`/
 * `sp.finished` registration on this instance appends one
 * `$w.rs.finEntry` node here (a real list, not a single slot like
 * RS_WAITER: a pipeline's own middle stage gets TWO independent
 * registrations — one writable-only from being piped into, one
 * readable-only from piping out, Node's real pairwise `pipe()` +
 * `eos()` composition — so P1 builds the list even though its own two
 * claims never register more than one watcher per stream). Fired (and
 * the list detached-then-cleared FIRST, for reentrancy — mirrors the
 * native lane's `scr_stream_notify_finished`) from `opClose`, right
 * after `RS_CLOSE_EMITTED` is set — the willEmitClose:true default path
 * (probe13). A registration arriving AFTER `RS_CLOSE_EMITTED` is already
 * true schedules OP_FIN instead of waiting for a 'close' that already
 * happened (mirrors Node's own always-schedule-never-sync eos()
 * contract, probe01/probe12). */
export const FIN_HEAD = 59; // ref $w.rs.finEntry, nullable
/** FIX ROUND (P2-1, gate finding) — a TRANSIENT, per-write bit: did the
 * write that JUST landed (inside THIS `write()` call, via `doWriteCore`)
 * error SYNCHRONOUSLY? Node's real `write()` return-value formula
 * reflects `state.errored`/`state.writable` becoming false the INSTANT
 * a synchronous `_write` callback errors (measured directly: `const ret
 * = w.write('x')` over a synchronously-erroring `_write` gives `ret ===
 * false` and `w.errored` a real Error, both readable immediately after
 * `write()` returns — well before `destroy()`'s own deferred `destroyed
 * = true` / 'error' / 'close'). `writeCore`'s own formula (GATE FIX C3's
 * `WS_LENGTH < WS_HWM`, otherwise unchanged) needs this ONE extra
 * signal to match — nothing else.
 *
 * DELIBERATELY NOT `RS_ERROR` (set early): Node's `state.errored` really
 * IS synchronous, and stamping RS_ERROR early would be the CLOSER port —
 * but RS_ERROR already has readers (checkWaiterCore's consumer-settle
 * path, opError's own dispatch, finComputeErr) built and gate-tested
 * against the LATE (deferred-destroy) stamp; moving its own timing would
 * be an unaudited-sibling hazard across all of them for a fix this
 * narrow. This flag is a proxy for `state.errored`'s role in `write()`'s
 * return formula ONLY — no other reader may ever consult it. If some
 * FUTURE divergence traces to a reader genuinely needing early
 * errored-state, that is the signal for a full RS_ERROR-timing audit,
 * not for widening this flag's use.
 *
 * RESET DISCIPLINE: `writeCore`'s own entry resets this to false before
 * dispatching (never carried across calls — a stale true would force
 * every SUBSEQUENT healthy write's return to false, a spurious-pause/
 * hang-class bug of exactly the kind this whole round is about).
 * `writeDoneLandingCore` sets it true, unconditionally, whenever `err`
 * is non-null — BEFORE the WS_SYNC-gated defer decision, so it is
 * visible the instant `doWriteCore()` returns back into `writeCore`,
 * regardless of whether the callback landed synchronously or not (an
 * async-landing error is caught by the SAME check just as correctly —
 * `writeCore` has already returned its OWN answer for THAT call by
 * then, so the flag is simply unread until the NEXT `write()` resets
 * it). No claim exercises write-after-a-sync-error-without-destroy (a
 * synchronous error always routes to `destroyErrCore` on the SAME
 * stream), so this pass does not pin that combination separately. */
export const WS_SYNC_ERRORED = 60; // i32 bool, transient
/** STAGE D P4 (rider #72): set by `destroyAbortedCore` right before the
 * synthesized AbortError it builds reaches `opError` — Node's real
 * async-iterator break-destroy stores that AbortError as the stream's
 * OWN error (measured: `stream.errored` reads it immediately, and an
 * attached 'error' listener DOES fire) but NEVER crashes the process
 * merely because nothing was watching at that instant (measured: a bare
 * `break` with no listener/consumer/waiter attached completes silently
 * — no uncaught-error crash at any point until something LATER actually
 * observes the error). Node's own mechanism is an internal `eos()`
 * listener the async generator registers as a side effect of its own
 * setup, permanently counting as "handled" — this tier does not model
 * that listener, so this flag reproduces its ONE externally-observable
 * consequence (opError's unhandled-crash fallback never fires for THIS
 * error) directly. RESET DISCIPLINE: single-use, exactly like
 * RS_CHECKING_WAITER's reentrancy guard — `opError` reads it into a
 * local and clears it to false in the SAME pass, before making its
 * handled/unhandled decision, so a stream destroyed a SECOND time (via
 * this same path or a plain error) never accidentally inherits a stale
 * suppression (destroy is idempotent past the first call regardless,
 * per destroyErrCore's own RS_DESTROYED gate, so in practice this only
 * ever fires once per stream — the explicit clear is defensive, not
 * load-bearing, and documented as such). */
export const RS_ERROR_ABORT_SILENT = 61; // i32 bool, transient
export const WS_FIELD_COUNT = 62;
