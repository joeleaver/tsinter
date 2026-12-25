/* The Assembler's state for the core walk: the module's tables, the
 * exception protocol, DOMException, structuredClone, closures, records,
 * the resumable lowering's runtime and the top-level-await root. */
import type { IrGlobal, IrRecordShape, IrUnionDef } from "../../../../ir/nodes.js";
import { FetchBuilder } from "../../fetch.js";
import { PromiseBuilder } from "../../promises.js";
import { GeneratorBuilder } from "../../generators.js";
import type { FieldType } from "../../module.js";
import type { WFunction } from "../../smb/wir.js";
import type { RecordInfo } from "../state.js";
import type { ThrownLifts } from "../errors/thrown-lift.js";
import { AssemblerConstructed } from "./constructed.js";
import type { TupleOpenLayout } from "../record/tuple-open.js";
import type { TuplePairs } from "../../../../ir/tuple-pairs.js";

export class AssemblerCoreState extends AssemblerConstructed {
  readonly globalById = new Map<string, IrGlobal>();
  readonly unionsById = new Map<string, IrUnionDef>();
  readonly globalWasmIndex = new Map<string, number>();
  /** Strings unit S1: a string global's FLAT SHADOW global (the local
   * flatShadow, module-wide) — minted with the global itself
   * (globalIndex), so every write site finds it. */
  readonly globalFlatShadow = new Map<string, number>();
  readonly funcIndexByName = new Map<string, number>();
  readonly funcByName = new Map<string, WFunction>();
  /** Library mode: host import function indices by "module.name". */
  readonly libImports = new Map<string, number>();
  /** process.exitCode's held state: [is a code set, the code (ToInt32)]. */
  exitCodeGlobalsField: { set: number; val: number; captured: number } | null = null;
  /** node:querystring: the record shapes qs.parse results have in this
   * module (empty when qs.parse is unreachable, so no other module's
   * bytes depend on the null-prototype gates). */
  readonly qsParseShapes = new Map<string, string>();
  /** Set only while qs.stringify fetches its own argument's dynFrom
   * walker (the one conversion where the prototype is unobservable). */
  qsDynFromDirect = false;
  /** `Date.now()`/`new Date()`'s wall clock reads this import and floors;
   * `performance.now()`'s ORIGIN — `now()` sampled ONCE at `_start`
   * entry, in a mutable f64 global, in any module that reaches
   * `perf.now` (C-2, allocated lazily by `perfT0Global()` below). Null
   * until first allocated. */
  perfT0GlobalField: number | null = null;
  /** Math.random generator state (design-number-v6.txt §2.3/S068): two
   * lazily-seeded xorshift128+ states, a 64-slot ToDouble cache generated
   * FORWARD and consumed in REVERSE, and the index into it. The cache is a
   * mutable GC array (not linear memory — this backend already uses GC
   * arrays for fixed-shape mutable buffers, e.g. strType below), null
   * until the first draw allocates it; nullness doubles as the "not yet
   * seeded" flag so no separate sentinel is needed. All four fields are
   * built lazily by randomHelper() the first time a module actually
   * reaches math.random — a module that reaches it not at all pays
   * nothing (mirrors this.timers's lazy interning). */
  randS0Global: number | null = null;
  randS1Global: number | null = null;
  randIndexGlobal: number | null = null;
  randCacheType: number | null = null;
  randCacheGlobal: number | null = null;
  murmur3FuncIdx: number | null = null;
  randomHelperFuncIdx: number | null = null;
  helpers: { stage: number; putc: number; flush: number } | null = null;
  readonly thisReaders = new Set<string>();
  /** The module settings (ASSEMBLER_INIT_FIELDS) that are off and that code
   * emitted so far would run differently under (GH #1001: emitter.ts
   * settingsReliedOff). Only `undefMarksLive`, `viewsLive` and
   * `mayThrowIndirect` are noted, where that code is emitted. */
  readonly reliedOff = new Set<"undefMarksLive" | "viewsLive" | "mayThrowIndirect">();
  /** Method names with at least one may-throw implementation — a virtual
   * dispatch cannot name its callee, so the pending check keys on the
   * METHOD (the native lanes' mayThrowMethods, ported). */
  readonly mayThrowMethods = new Set<string>();
  /* ── the exception protocol (pending-flag unwind, the native model) ────
   * One cell of three mutable globals: a kind tag (0 = nothing pending)
   * plus the payload in the f64 or the any-ref slot. `throw` fills the
   * cell and unwinds; after every call that can throw, the caller tests
   * the tag and unwinds too — to the innermost handler block of the
   * CURRENT function, or out through a dummy return the caller never
   * reads (its own check fires first). catch TAKES the cell into an
   * immutable snapshot struct (the ScrCaught port) and clears it. */

  excField: {
    kindG: number;
    f64G: number;
    refG: number;
    /** The thrown object's DYNAMIC class interval position — the whole
     * catch-side class test. See emitThrowValue. */
    preG: number;
    caughtT: number;
    errT: number;
    errFields: FieldType[];
  } | null = null;
  readonly builtinValueFns = new Map<string, number>();
  codegenFnFunc: number | null = null;
  dynArgStrFunc: number | null = null;
  reportUncaughtFunc: number | null = null;
  renderUncaughtFunc: number | null = null;
  fenceFatalFunc: number | null = null;
  fenceAtFunc: number | null = null;
  /** fenceAtHelper's recipes (GH #751): each distinct list of pieces of
   * a line fence's text, by the pieces. */
  readonly fenceAtRecipes = new Map<string, { index: number; pieces: readonly (string | null)[] }>();
  /** The global holding a line fence's held piece (fenceHeldGlobal). */
  fenceHeldG: number | null = null;
  /** Its body is built (a late build): no recipe may be added. */
  fenceAtBuilt = false;
  fencedGlobal: number | null = null;
  throwDynFunc: number | null = null;
  /** thrown-lift.ts: the reachable throws' lifters, once asked; the
   * %w.exc.lift helper; each lifter's thunk. */
  thrownLiftsMemo: ThrownLifts | null = null;
  thrownLiftFunc: number | null = null;
  readonly thrownThunks = new Map<string, number>();
  errDataPresMemo: readonly number[] | null = null;
  errProtoMemo: Map<number, readonly string[]> | null = null;
  errNamePresMemo: readonly number[] | null = null;
  errProtoDeclaresFn: number | null = null;
  errExactKindFn: number | null = null;
  readonly undefThunks = new Map<string, number>();
  readonly pathArgsCheck = new Map<boolean, number>();
  undefIndexThrowFunc: number | null = null;
  undefKeyThrowFuncs: { undefined?: number; null?: number } = {};
  /** %w.err.renderUncaught() — the PRINT-ONLY half of `reportUncaughtHelper`,
   * split out for P1-R2's `process.exit(n)` arm: Node's measured rule is
   * that an EXPLICIT exit code survives a throwing exit listener unchanged
   * (only an IMPLICIT 0 becomes 1) — the listener's error is still
   * printed, but the module must NOT trap (a trap has no code to give the
   * `exit` import), so that call site renders through here directly and
   * then still calls `exit(n)`. Every other call site keeps going through
   * `reportUncaughtHelper`, which is now just this render plus the drain
   * call plus the trap. Does not touch the drain — the caller decides
   * whether one is needed first. Returns (unlike reportUncaughtHelper). */
  renderUncaughtRefFunc: number | null = null;
  errClassNameFn: number | null = null;
  errDynCtorNameFn: number | null = null;
  errInspectHeadFn: number | null = null;
  errImproveHeadFns = new Map<string, number>();
  errTypedHeadFn: number | null = null;
  errTypedCtorFn: number | null = null;
  errToStrLiveFns = new Map<string, number>();
  /* ── DOMException (INC-27 U5) ───────────────────────────────────────────
   * The IR's %DOMException is %Error's shape (name, message, %code) and
   * nothing more; Node's DOMException also answers a numeric legacy
   * `code` and an optional `cause`. Neither widens the IR:
   *
   *  - `code` is DERIVED from the name on every read, the way Node's own
   *    getter derives it (a legacy-name table, 0 off it) — so there is
   *    nothing to store, and a DOMException minted anywhere (atob/btoa's
   *    InvalidCharacterError included, board #187) answers it.
   *  - `cause` lives in `class:domex`, a backend-private SUBTYPE of errT
   *    that appends two immutable fields (presence, value). errT is an
   *    OPEN struct and the frontend fences `extends DOMException`, so no
   *    user layout can overlap them; every errT reader works on it as it
   *    is. A DOMException minted as a plain errT (atob/btoa, the clone
   *    failures) simply has no cause — the readers ask with ref.test.
   *
   * The instance carries %DOMException's vt, whose preorder position sits
   * inside %Error's interval, so instanceof, String(), the catch-side
   * class test and the uncaught report all see an Error. */

  domexType: number | null = null;
  sysErrType: number | null = null;
  fetchCauseType: number | null = null;
  fetchField: FetchBuilder | null = null;
  domexCodeFunc: number | null = null;
  domexInspHeadFunc: number | null = null;
  domexNewFunc: number | null = null;
  errFromDynFunc: number | null = null;
  /* ── structuredClone over the dynamic tree (INC-27 U5) ─────────────────
   * Node's structured clone for the value kinds a dyn value can hold:
   * primitives as themselves (a dyn box is immutable, so sharing one is
   * unobservable, -0 included); arrays and objects DEEP, through a memo
   * keyed by the source payload's identity, so a shared child stays shared
   * and a cycle clones as a cycle, exactly as Node does; a null-prototype
   * object becomes an ordinary one; bytes as a fresh copy whose Buffer
   * flag drops (Node's clone of a Buffer is a plain Uint8Array); an error
   * the program built (one in the error identity cache) as a FRESH error
   * of the class its name selects, name and message copied, `code` and
   * `cause` not; a DOMException as a fresh DOMException. A promise throws
   * Node's DataCloneError; a function is a named refusal (Node's message
   * embeds the function's source text, which a compiled program does not
   * keep). The option validation is shared with a typed DOMException's
   * clone and throws Node's texts. The memo is a pair of vectors scanned
   * linearly — quadratic in the number of distinct objects, which the
   * value trees this tier builds keep small. */

  scValidateFunc: number | null = null;
  scErrCloneFunc: number | null = null;
  scCloneFunc: number | null = null;
  /* ── closures ───────────────────────────────────────────────────────────
   *
   * A function VALUE is a closure struct; per IR SIGNATURE one mutually
   * recursive pair exists:
   *
   *   rec $clos = sub open (struct (field code (ref $fn)))
   *       $fn   = func (param (ref null $clos) ...params) → results
   *
   * Every module function takes the closure as arg0 (direct calls pass
   * ref.null — one dead argument buys one uniform ABI, so a function can
   * be called directly AND flow as a value). A function with captures
   * gets an ENV subtype of $clos adding one box-ref field per capture in
   * captures[] order; its prologue ref.casts arg0 down and unpacks the
   * boxes into locals. Captured variables live in one-field mutable BOX
   * structs shared by reference — a boxed local's slot holds the box,
   * and every read/write goes through it, in the declaring function too.
   * Zero-capture closures intern per function (f === f, JS identity). */

  readonly closSigs = new Map<string, { clos: number; fn: number }>();
  readonly closInternGlobals = new Map<string, number>();
  /** INC-27 U2 — templateStrings's per-site interning: one lazy global
   * per IR `key`, the SAME closure-interning shape as closInternGlobals
   * just above. */
  readonly templateInternGlobals = new Map<string, number>();
  /* ── records ────────────────────────────────────────────────────────────
   * One mutable GC struct per shape, fields in CANONICAL (sorted) order —
   * the shape's identity. recordLit allocates with defaults and fills in
   * SOURCE order (JS evaluation order), so canonical layout never
   * reorders effects. Index-signature (overflow) shapes wait on the map
   * runtime.
   *
   * A shape RECURSIVE through its own fields cannot be one type-section
   * entry, because a struct's fields may only name types that already
   * exist — so the whole strongly-connected component becomes one
   * REC GROUP: reserve an index per member, define every member (their
   * fields may now name each other in either direction), close. The group
   * is exactly the SCC and nothing else, because group membership is part
   * of a type's canonical identity in wasm — bracketing an unrelated type
   * in would give it an identity no unbracketed twin could match.
   *
   * WHAT COUNTS AS A STRUCT-LEVEL EDGE is narrower than "mentions": only
   * a record field, or an array whose element chain reaches one, embeds
   * another shape's struct. A UNION field does not — every union value is
   * a ref to the one shared base struct, and the per-arm payload subtypes
   * are separate entries interned at their use sites — so `{ next: N |
   * null }` is not recursive at this level at all and needs no group. */

  readonly recordInfos = new Map<string, RecordInfo | null>();
  readonly recordShapes = new Map<string, IrRecordShape>();
  readonly recordInFlight = new Set<string>();
  /** Shapes whose struct is a reserved index inside the open span. */
  readonly recordReserved = new Map<string, number>();
  /** A rec-group span is open — spans do not nest (see resolveRecGroup). */
  recGroupOpen = false;
  /** SCC membership, memoized per shape: the set a shape shares a rec
   * group with, empty when it is not recursive at the struct level. */
  readonly recordSccs = new Map<string, ReadonlySet<string>>();
  readonly ovfPartFns = new Map<string, number>();
  /* ── the dynamic-keyed record surface (increment 17 stage B) ─────────
   * %w.rkg.<n> / %w.rks.<n> — interned per (shapeId, resultType[,
   * overflowOnly]) / per shapeId, C's memoized pattern (emit-walkers.ts
   * :1772-1914) ported: house style prefers one interned helper per
   * distinct signature over LLVM's per-site inlining. */

  readonly recordKeyGetFns = new Map<string, number>();
  /** Whether the module has an opening tuple (record/tuple-open.ts). */
  tuplesOpen = false;
  /** Inside a rec group: the index reserved for each member's vector. */
  readonly tupleSupers = new Map<string, number>();
  /** Opening tuples: their layouts by shape id, the helpers by name, and
   * the shared empty buffer by buffer type. */
  readonly tupleOpenLayouts = new Map<string, TupleOpenLayout>();
  readonly tupleOpenFns = new Map<string, number>();
  readonly tupleEmptyBufs = new Map<number, number>();
  /** Which tuple and array types can be one object, once asked for. */
  tuplePairs: TuplePairs | null = null;
  readonly recordKeySetFns = new Map<string, number>();
  /* ── the resumable lowering's runtime ───────────────────────────────────
   *
   * One promise struct, one waiter queue, one rejection ledger
   * (promises.ts) — plus the empty OPEN struct every frame shape subtypes,
   * which is what gives every `%<fn>.resume` the same wasm signature and
   * so lets the queue be typed at all. Both are interned on first use, so
   * a module with no promise surface emits neither. */

  frameBaseField: number | null = null;
  /** The empty struct standing in for a class value of a class named only as
   * a type (classes/layout.ts noClassRef). */
  noClassType: number | null = null;
  promsField: PromiseBuilder | null = null;
  gensField: GeneratorBuilder | null = null;
  /* ── the top-level-await root (abi.ts's `_status`, SEMANTICS.md S010) ──
   * A program whose ENTRY is an async module has a module evaluation
   * promise, and Node reports on it: rejected is exit 1 at the checkpoint
   * that saw it (before any later timer), still pending at quiescence is
   * exit 13. `_start` parks it in this global; the checkpoint and
   * `_status` are its two readers. Interned only for such a program, so
   * every other module is byte-identical to what it compiled to before. */

  rootField: number | null = null;
  /** The checkpoint: drain to quiescence, answer for a rejection nobody
   * looked at, and — in a top-level-await program — stop the world on a
   * rejected module root, which is where Node decides all three.
   *
   * TWO QUEUES, once a module calls `process.nextTick` anywhere (nexttick.
   * ts's queue exists): the tick queue drains to exhaustion, THEN the
   * microtask queue to exhaustion, and back while either has new work —
   * Node's `processTicksAndRejections`, scr_loop_run's shape (nexttick.ts's
   * header has the measured truth table). A module with no promise surface
   * at all skips every proms.* call (the queue nothing can ever populate);
   * a module with no nextTick anywhere keeps the ORIGINAL single-queue
   * checkpoint, byte-identical to before this existed.
   *
   * THE FIRST-CHECKPOINT SWAP (measured — nexttick.ts's probes b/e): an
   * already-pending microtask beats an already-queued nextTick ONLY here,
   * so the first checkpoint spends one extra, unpaired microtask drain
   * before the steady-state loop begins; every later checkpoint (isFirst
   * false) drains ticks first, plain.
   *
   * THE ROOT CHECK FOLLOWS EVERY MICROTASK DRAIN (board #196, INC-27 U5).
   * In Node a rejected top-level-await module is fatal through the
   * loader's own reaction to its evaluation promise: whatever was already
   * queued ahead of that reaction in the microtask FIFO still runs, and
   * then the process dies — no nextTick, no unhandledRejection or
   * rejectionHandled dispatch, and no later checkpoint's work runs after
   * it (measured over the failure-order rows of wasm-dynsmalls-u5.test.ts).
   * The tier cannot see the loader's reaction as a job of its own, so it
   * approximates it by checking the root after each FULL drain: exact when
   * nothing else is queued behind the failure, and otherwise it also runs
   * the rest of the queued microtasks where Node stops a few jobs in —
   * board #197, a pre-existing difference on every lane. The check used to
   * come after the ledger report, which ran a listener for an unrelated
   * rejection (and the pending ticks) before the module's own failure.
   * A program with no module root emits exactly what it did before this
   * existed — the check is three instructions that only appear with one. */
  /** Board #139 (INC-26 B1, design-139-v2): emitCheckpointCore's own
   * cross-call INVOKED accumulator for the fixed-point loop term — a
   * GLOBAL, never a local, because emitCheckpointCore shares its `Code`
   * object with whichever caller (_start via emitFirstCheckpoint, _tick
   * via emitCheckpoint) is building around it and does not own that
   * function's own local space — every other piece of cross-call state
   * this function already reads works the same way (nextTick.headGlobal(),
   * the ledger's head/tail). Lazily allocated: never built for a
   * listener-free module (gated on needsListenerLoopTerm at every use
   * site below). */
  invokedFlagField: number | null = null;
}
