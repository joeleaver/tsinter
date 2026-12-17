/* The Assembler's state for Node's host-facing modules: listener
 * adapters, the island engine, timers and the loop, process.nextTick,
 * events, streams, node:net, node:http, node:dgram,
 * diagnostics_channel and queueMicrotask. */
import { ConsoleSwap } from "../../console-swap.js";
import type { SrcLoc } from "../../../../ir/nodes.js";
import { ChildAsyncBuilder } from "../../childasync.js";
import { NetBuilder } from "../../net.js";
import { HostEvBuilder } from "../../hostev.js";
import { TlsBuilder } from "../../tls.js";
import { X509Builder } from "../../tls-x509.js";
import { CryptoBuilder } from "../../crypto.js";
import { ZlibBuilder } from "../../zlib.js";
import { DgramBuilder } from "../../dgram.js";
import { HttpBuilder } from "../../http.js";
import { TimerBuilder } from "../../timers.js";
import { NextTickBuilder } from "../../nexttick.js";
import { DcBuilder } from "../../dc.js";
import { EventsBuilder } from "../../events.js";
import { StreamBuilder } from "../../stream.js";
import type { RecordInfo } from "../state.js";
import { AssemblerCoreState } from "./core.js";

/** One adapter struct type the universal unwrap sees through: field `field`
 * holds what the adapter wraps, in a capture box of type `unbox` where that
 * is non-null. `dyn`: it is the `$dyn` box of a dynamic function. */
export interface UnwrapBase {
  base: number;
  field: number;
  unbox: number | null;
  dyn: boolean;
}

export class AssemblerHostState extends AssemblerCoreState {
  /* ── board #75: listeners()/rawListeners() narrower-arity adapters ────
   *
   * A listener registered with a signature NARROWER than its event's own
   * unified tuple (`ee.on('evt', (a: string) => {...})` against a
   * `(string, number)` event — legal Node, JS's own "extra args ignored"
   * rule) is stored, on the plain `.on()`/`.once()` path, as a REAL
   * closure of ITS OWN declared type (events.ts's entryAppend: `orig`
   * is always null for that path, so `entryIdentity()` answers
   * `ENTRY_CLOS` — the actual closure `walkExpr(cbExpr)` pushed, not a
   * dyn box). `listeners()`/`rawListeners()` needs every element of its
   * returned array to be of ONE uniform type — the event's FULL tuple
   * signature — so a narrower-arity entry needs a closure ADAPTED to
   * that shape. `stage-d-p3/plan.txt`'s design note has the full
   * grounding; this is the summary the code needs.
   *
   * IDENTITY TRANSPARENCY (the gate's own required revision, TWICE
   * refined): a freshly minted adapter is a DIFFERENT reference from the
   * original closure it wraps, which would silently break every
   * reference-identity site a snapshot element can reach (`arr[i] ===
   * original`, `deepStrictEqual` over an array containing one,
   * `removeListener`/`listenerCount` after a snapshot round-trip in
   * EITHER direction — an adapter can be the STORED side too, via
   * `ee.on(name, ee.listeners(other)[i])` storing the snapshot element
   * verbatim as ENTRY_CLOS) — behavior that was simply INEXPRESSIBLE
   * before this build (mixed-arity snapshots trapped), so no comparison
   * site ever needed to know about it. Every adapter's env struct
   * subtypes ONE marker base per elemType (`listenerAdapterBase`) that
   * carries the ORIGINAL matched closure as a plain `eqref` field —
   * `dynFnAdapter`'s own env-building shape (below, `subStructType` off
   * `pair.clos`) reused, generalized: ONE marker struct serves every k
   * (0..N-1) for a given elemType, since the per-k adapter FUNCTION
   * alone needs to know which prefix type to `refCast` the captured
   * field down to — the marker's own shape never varies by k.
   *
   * THE UNWRAP IS UNIVERSAL, not per-type (the gate's second-round
   * ruling): a single `(eqref) -> eqref` function (`universalUnwrapFn`)
   * cascades `refTest` across EVERY distinct marker base minted ANYWHERE
   * in the whole module, applied UNIFORMLY at every identity site — bin
   * "===" /"!==" 's func branch, the incoming argument of `emitter.off`/
   * `emitter.countFn`, AND the STORED side of events.ts's own
   * removeLast/countFnOf comparison loops (threaded through via
   * `EventsDeps.listenerUnwrap`, keeping events.ts itself IrType-free —
   * its own header story). A single call-site-local (per-type) unwrap
   * would leave the re-register-then-remove combo open whenever the
   * incoming argument's OWN static type is narrower than the STORED
   * adapter's type (`removeListener("evt", prefix)` against an entry
   * re-registered as `ee.listeners("evt")[1]`'s own wider adapter type —
   * `prefix`'s narrow-type unwrap would never recognize it); the
   * universal version makes the question moot, and "every identity site
   * calls the one unwrap" is a greppable invariant instead of N separate
   * type-reasoning arguments a reviewer would otherwise have to redo.
   * GREPPABLE INVARIANT, restated for grep: EVERY wasm-side identity
   * comparison over a func-typed operand MUST call `universalUnwrapFn()`
   * on that operand first — bin "==="/"!==" (func case), assert.refEqFn,
   * and (transitively, via %assert.deq.N's plain bin "===") array-of-
   * func deep-equality already do; a NEW identity site must too, or it
   * silently reads the WRAPPER's own identity instead of the value a
   * marker represents. Board #85 (arityWiden, its own section below)
   * is a SECOND caller of this exact family — listenerAdapterBase/
   * listenerAdapterFn/universalUnwrapFn take no listener-specific
   * assumptions (verified by reading, not asserted): the marker struct
   * is keyed by `clos` alone, the trampoline is parameterized by
   * (clos, fn, fullParams, results, k), and `universalUnwrapBases`/
   * `finalizeListenerUnwrap` are populated and read purely by STRUCT
   * TYPE INDEX, with no reference anywhere to WHO minted a given base
   * or WHEN relative to other callers (the DEFERRED FINALIZATION note
   * below already establishes any-caller-any-order for board #75 alone;
   * a second, unrelated caller changes nothing about that argument —
   * it is exactly one more entry in the same list). This is the
   * caller-agnostic audit board #85's own gate required as a named
   * build-time verification rather than an assumption.
   *
   * DISJOINTNESS BY CONSTRUCTION (why cascade order never matters):
   * `listenerAdapterBase` is cached per `clos` — one marker struct per
   * DISTINCT elemType, each a `sub` of that (and only that) `clos`. Two
   * different elemTypes' markers can never both match the same value (a
   * struct has exactly one nominal supertype chain), so trying them in
   * any order reaches the same, unique answer. This is the SAME
   * soundness argument `closPairFor`'s own `ref.eq` comment already
   * makes for reference identity generally, one level up.
   *
   * DEFERRED FINALIZATION: `universalUnwrapFn` may be REFERENCED (its
   * function index handed to a `call`) by any identity site in any
   * order, but its BODY is not known until every site that mints an
   * adapter has run (each may grow the cascade). Its `setBody` therefore
   * happens ONCE, in `finalizeListenerUnwrap`, called at the end of the
   * module run after the late builds, when every body that could mint one
   * is built. A
   * module that references the unwrap (an `.off()`/`.listenerCount(fn)`
   * call site exists) but never calls `.listeners()`/`.rawListeners()`
   * at all still finalizes correctly, as a pure identity function (the
   * cascade's own empty-list base case) — finalization runs
   * unconditionally once the function was ever declared, because a
   * declared-but-never-finalized function is invalid wasm (this
   * project's own board #20 class, wearing the deferred-setBody
   * costume). */

  readonly listenerAdapterBases = new Map<number, number>();
  readonly listenerAdapterFns = new Map<string, number>();
  /** Every distinct marker/wrapper struct TYPE the universal unwrap's
   * cascade tries, in first-encountered order, grown by
   * `listenerAdapterBase` (board #75/#85 — `unbox: null`, field 1 is
   * already a bare eqref) and by `registerClosureIdentityOriginal`
   * (board #89 — `unbox` non-null, since a closure's OWN env struct
   * stores each capture as a BOX ref: `envTypeFor`'s own convention,
   * `boxRefFor`/`boxRefForLocal`). `field` names which struct field
   * holds the (possibly boxed) original — 1 for every board-#75/#85
   * marker (their only capture), `1 + captureIndex` for a board-#89
   * env struct (identityOriginal's own position among that closure's
   * OTHER captures, today always 0 since funcCoerceAdapter's wrapper
   * captures nothing else, but the general form costs nothing), and by
   * `dynFnAdapter` (GH #647 — `dyn`, field 1 the dynamic function's box).
   * Consumed once by `finalizeListenerUnwrap`. Order is provably
   * irrelevant (see this section's own DISJOINTNESS note); kept as
   * first-encountered purely so the generated cascade is deterministic
   * across otherwise-identical compiles. */
  readonly universalUnwrapBases: UnwrapBase[] = [];
  /** `(env, field)` pairs already registered into `universalUnwrapBases`
   * — `registerClosureIdentityOriginal` is idempotent per pair (many
   * closure-literal call sites can share one interned `impl`/env, board
   * #89's own funcCoerceAdapter interning; pushing twice would make the
   * cascade redundant, not wrong, but the dedupe keeps it minimal).
   * Keyed on the PAIR, not env alone: funcCoerceAdapter is the only
   * producer today, always sets "f.0" on a closure with exactly one
   * capture, so env alone would never actually collide — but the
   * cascade entry itself already carries a per-node `field` index (the
   * general form), and keying the dedupe to match is the difference
   * between "provably correct for every producer this method could
   * ever have" and "correct only because the one producer that exists
   * happens not to exercise the gap." UNREACHABLE TODAY, NO PIN
   * POSSIBLE: a second producer sharing one env type with a DIFFERENT
   * identityOriginal capture doesn't exist in this codebase, so there
   * is no source program that could distinguish the two keying
   * schemes — this is a defensive fix for a shape nothing can
   * construct yet, not a measured regression. */
  readonly registeredIdentityBases = new Set<string>();
  universalUnwrapFnField: number | null = null;
  fnUnderFnField: number | null = null;
  universalUnwrapFinalized = false;
  listenerUnwrapSigField: number | null = null;
  /* ── the island engine (phase 2 E0/E1; engine.ts, isl_core.c) ─────────
   * A module that reaches `__island_eval` carries the prebuilt quickjs-ng
   * engine, spliced in by ModuleBuilder.attachEngine: the engine's code on
   * memory 0, ours on memory 1. Its five WASI imports never reach the
   * host — each is bound to a `%isl.wasi.*` shim over the tier's OWN
   * imports (`write`, `now`, `wallClock`), so the host contract (abi.ts)
   * gains nothing. The static half of the bridge is `%isl.eval` (UTF-16
   * staging in, String(result) out, engine exceptions into the cell
   * exactly as native's isl_throw_reason renders them) and
   * `%isl.checkpoint` (engine jobs + the engine's unhandled-rejection
   * ledger, at the static checkpoint's quiescence). SEMANTICS.md S103. */

  engineLink: {
    initialize: number;
    alloc: number;
    free: number;
    eval16: number;
    outNum: number;
    outPtr: number;
    outLen: number;
    outDone: number;
    drain: number;
    rejection: number;
  } | null = null;
  islInitField: number | null = null;
  islEvalFunc: number | null = null;
  islOutFunc: number | null = null;
  islCheckpointFunc: number | null = null;
  /* ── the timer runtime and the loop the host pumps (timers.ts) ────────
   * Interned by the first `timers.*` libCall, so a module with no timer
   * surface emits neither the runtime nor the `_tick` export — and stays
   * byte-identical to what it compiled to before this existed. */

  timersField: TimerBuilder | null = null;
  /* ── the process.nextTick queue (nexttick.ts) ─────────────────────────
   * Interned by the first `process.nextTick` libCall (or, in stage B, the
   * first internal raw-marker producer), so a module that never calls it
   * emits neither the queue nor any extra checkpoint machinery — stays
   * byte-identical to what it compiled to before this existed. */

  /** SEMANTICS.md S155: a console the program puts on globalThis
   * (console-swap.ts). */
  consoleSwapField: ConsoleSwap | null = null;
  nextTickField: NextTickBuilder | null = null;
  /* ── the EventEmitter registry (events.ts) ────────────────────────────
   * Interned by the first emitter-rooted class/libCall — a module that
   * never touches node:events pays nothing. See events.ts's own header
   * for the ABI decision this reuses (dyn.ts's thunkSig/dynFnThunk). */

  eventsField: EventsBuilder | null = null;
  /* ── the Readable stream state machine (stream.ts) ────────────────────
   * Interned by the first %Readable-rooted class/libCall — a module that
   * never touches node:stream pays nothing. See stream.ts's own header
   * for the scheduling model (nexttick.ts's raw-marker seam) and the
   * emitData ABI decision (events.ts's general dispatch, no new
   * machinery). */

  streamField: StreamBuilder | null = null;
  errThunkFns = new Map<string, number>();
  readThunkFns = new Map<string, number>();
  readonly doneClosFns = new Map<string, { struct: number; fn: number } | null>();
  readonly dynDoneClosFns = new Map<string, { env: number; fn: number } | null>();
  readonly writeThunkFns = new Map<string, number>();
  readonly finalThunkFns = new Map<string, number>();
  readonly destroyThunkFns = new Map<string, number>();
  readonly finThunkFns = new Map<string, number>();
  plainQuotableFunc: number | null = null;
  /* ── INC-29 U1 — node:net (net.ts; abi.ts netCall, evPoll source 2) ── */

  netField: NetBuilder | null = null;
  tlsField: TlsBuilder | null = null;
  x509Field: X509Builder | null = null;
  cryptoField: CryptoBuilder | null = null;
  zlibField: ZlibBuilder | null = null;
  dgramField: DgramBuilder | null = null;
  tlsDynBytesField: number | null = null;
  netThrowTmpField: number | null = null;
  /** INC-29 U1: the listener ADAPTER for a user callback of type `cbType`
   * on a 'data' list (the fixed (Buffer) closure) or a 'connection' list
   * (the fixed (Socket) closure): a function of the fixed type whose
   * environment holds the user's closure, which it calls with nothing,
   * or the value boxed for a `dyn` parameter. Interned per callback
   * type. */
  readonly netAdapterFns = new Map<string, { fn: number; env: number }>();
  /** The bound close (`server.close.bind(server)` as a value): a closure
   * of the call site's own `(cb?) => void | Server` type over the server,
   * running the REAL close with the callback's function arm (or none). */
  readonly netCloseBindFns = new Map<string, { fn: number; env: number }>();
  /** The close override's zero-argument wrapper: calls the user function
   * with the `undefined` arm of its callback union. */
  readonly netOverrideFns = new Map<string, { fn: number; env: number }>();
  netAttemptCheckField: number | null = null;
  netConnectOptsChkField: number | null = null;
  netFenceTmpField: number | null = null;
  readonly netDynChunkFields = new Map<boolean, number>();
  dynBytesPayloadField: number | null = null;
  /* ── INC-29 U1 — the checked-dynamic HANDLE surface of node:net ──────
   * A Socket or Server crossing into dyn boxes BY REFERENCE (DK.HANDLE,
   * DYN_NUM = 1 Socket / 2 Server, DYN_REF = the struct); dyn.ts reaches
   * its members through these two hooks. A member or event the surface
   * does not model throws a named "not supported yet" Error. */

  /** A dyn listener's environment: a subtype of the list's fixed closure
   * holding the dyn function and the receiver it is called with (`this`
   * is the emitter, as Node calls a listener). */
  readonly netDynEnvFields = new Map<number, number>();
  /** The adapter function calling a dyn listener: `args` pushes the dyn
   * argument values from the fixed closure's own parameters (local 1). */
  readonly netDynAdapterFns = new Map<string, number>();
  netBoxBufferField: number | null = null;
  psKeyGetField: number | null = null;
  psInField: number | null = null;
  readonly psInvokeFns = new Map<string, number>();
  netHandleKeyGetField: number | null = null;
  readonly netHandleInvokeFns = new Map<string, number | null>();
  /* ── INC-29 U2 — node:http (http.ts over net.ts) ───────────────────── */

  /** Bodies built after the walk (registerLate). */
  readonly lateBuilds: (() => void)[] = [];
  /** Set once `run` has drained `lateBuilds`: a body registered after that
   * builds at once. */
  lateBuildsDone = false;
  httpField: HttpBuilder | null = null;
  /** The listener ADAPTER for a user callback of type `cbType` on an http
   * list whose fixed closure takes `fixed` (the list's own arguments): a
   * function of the fixed type whose environment holds the user's
   * closure, which it calls with the arguments its own parameters take
   * (a prefix of the list's, or the value boxed for a `dyn` parameter). */
  readonly httpAdapterFns = new Map<string, { fn: number; env: number }>();
  /* ── INC-29 U4 — node:dgram (dgram.ts) ── */

  /** The 'message' listener ADAPTER: the fixed (bytes, address, family,
   * port, size) closure calling the user's (msg[, rinfo]) with the rinfo
   * record built. Interned per callback type. */
  readonly dgramMsgAdapters = new Map<string, { fn: number; env: number }>();
  readonly httpFns = new Map<string, number>();
  /** A headers object / flat array (dyn) as writeHead's list: `(dyn) ->
   * hentArr` with the kind in the global `httpHdrKind` (0 none, 1 an
   * object, 2 a flat array, 3 an odd flat array) and the count in
   * `httpHdrN`. */
  httpHdrKindG: number | null = null;
  httpHdrNG: number | null = null;
  /** A chunk from a dynamic value: (string, bytes) through the two
   * globals; `forEnd` reads Node's `if (chunk)` (no chunk: both null);
   * else write_'s ERR_STREAM_NULL_VALUES / ERR_INVALID_ARG_TYPE. Answers
   * 0 with the error pending. */
  httpChunkStrG: number | null = null;
  httpChunkBytesG: number | null = null;
  /** The dispatch for `d.<method>(...args)` on an http handle, or null
   * when no http handle has `method`. */
  readonly httpHandleInvokeFns = new Map<string, number | null>();
  cpaField: ChildAsyncBuilder | null = null;
  hevField: HostEvBuilder | null = null;
  /** INC-28 U2: the exit-listener ADAPTER for a user callback of type
   * `cbType` — a function of the fixed exit-listener closure type
   * (hasCode, code, signum) whose environment holds the user's closure,
   * and which calls it with the `number | null` code and the
   * `string | null` signal name built in the call site's own unions
   * (0, 1 or 2 parameters — validate.ts's shapes). Interned per callback
   * type. Null when a parameter's representation refused by name. */
  readonly exitAdapterFns = new Map<string, { fn: number; env: number }>();
  /** INC-28 U2: the error-listener ADAPTER for a user callback of type
   * `cbType` (no parameter, or the %Error one — validate.ts's shapes): a
   * function of the fixed error-listener closure type whose environment
   * holds the user's closure. Interned per callback type. */
  readonly errorAdapterFns = new Map<string, { fn: number; env: number }>();
  /** INC-28 U3: the stream-listener ADAPTER for a user callback of type
   * `cbType` — a function of the fixed 'data' closure type (the chunk) or
   * the void closure type ('end') whose environment holds the user's
   * closure. A 'data' callback takes nothing, the Buffer, or a
   * Buffer-armed union (the chunk is wrapped at its bytes arm — the
   * stream never emits a string here: setEncoding has no lowering).
   * Interned per callback type. */
  readonly streamAdapterFns = new Map<string, { fn: number; env: number }>();
  /* ── increment 23 P3, rider 3: timers.queueMicrotask — the objection
   * emitter.ts's own timer-surface doc comment records ("admitting a
   * plain closure would widen [the microtask queue's] type for every
   * async program") answered by a FRAME SUBTYPE, per Joe's "build what
   * is needed to do it right": `mtFrame <: frameBase { clos }` (one
   * field, never on a struct cycle — the ordinary, non-rec-group
   * `recordInfo` path already knows to declare a `%frame.`-prefixed
   * shape's supertype automatically, emitter.ts:2622's own established
   * rule) plus ONE shared, zero-capture "resume" closure
   * (`%w.async.mtResume`) whose function frame-casts, unwraps `clos`,
   * and calls the user's real zero-arg closure — `resumeClosPair()`'s
   * OWN type (an ORDINARY closure like any other in this language, per
   * emitter.ts:3000's own doc comment: "the waiter queue's call_ref
   * goes through this pair, and so does every `closure` node over a
   * resume"). `%w.async.hop(clos, frame)` (promises.ts) is the SAME
   * enqueue the bare `await <non-thenable>` turn already uses — SAME
   * queue, ZERO type widening, exactly the brief's own claim. */

  /** `mtFrame`'s own `RecordInfo` — registered lazily (this shape is
   * synthesized entirely by this backend; nothing in the frontend's own
   * IR ever mentions it, so `mod.records`' own startup registration
   * loop never sees it — the SAME reason `this.recordShapes` is a plain
   * mutable `Map`, not a frozen snapshot: a late `.set()` here, BEFORE
   * the shape is ever looked up, is exactly as valid as an early one). */
  mtFrameInfoCache: RecordInfo | null = null;
  mtResumeFunc: number | null = null;
  /** `%w.async.mtEnqueue(clos: <the user's zero-arg closure>) -> void`
   * — wraps `clos` in a fresh `mtFrame`, mints the ONE shared resume
   * closure (zero-capture, so a fresh `struct.new` per call is as cheap
   * as an interned global would be — no captures to distinguish one
   * call site's resume from another's), and calls `%w.async.hop`
   * (promises.ts) exactly like the bare `await <non-thenable>` turn
   * already does. */
  mtEnqueueFunc: number | null = null;
  /** `%w.async.mtEnqueueDyn(v: dyn) -> void, may-throw` — the Dyn form's
   * OWN kind check first (a byte-exact `ERR_INVALID_ARG_TYPE`, NOT
   * `dynCheckHelper`'s generic "expected X at $, got Y" — Node's real
   * queueMicrotask message is its OWN shape, matching `error.
   * argTypeThrow`'s ALREADY-established rendering, increment 22 board
   * #26, not a P2b invention), THEN delegates the actual extraction to
   * `dynCheckHelper`'s own "func" arm (the SAME sig-compare-or-adapter
   * unwrap `u as typeof someClosure` already uses) — trivially
   * satisfied once the kind check above has already passed, so its OWN
   * (unreachable in practice) throw path is dead code here, never the
   * one Node's message needs to match. */
  mtEnqueueDynFunc: number | null = null;
  /* ── Unit B: node:diagnostics_channel and AsyncLocalStorage (dc.ts) ── */

  dcField: DcBuilder | null = null;
  /** The libCall being emitted — the one SrcLoc dynThenGoFn wants. */
  dcLoc: SrcLoc | undefined = undefined;
  /** %w.dc.cellToDyn() → the PENDING exception as one dyn value —
   * caughtToDyn's ladder over the cell itself (boxPromiseReasonToDyn's
   * twin): numbers, booleans, strings, an Error through the identity
   * cache, a thrown dyn value as itself, the S022 empty object for the
   * rest. The cell is left as it is. */
  dcCellToDynField: number | null = null;
}
