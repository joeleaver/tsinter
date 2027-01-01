/* The Assembler's state for typed and dynamic values: unions, the
 * checked-dynamic surface, JSON, util.inspect, the dyn walkers and
 * serializers, the function boundary, classes and virtual dispatch,
 * the expression walk's caches, object keys and the Function-eval
 * emitter. */
import type { IrType } from "../../../../ir/nodes.js";
import { ClassBuilder } from "../../classes.js";
import { VecBuilder } from "../../arrays.js";
import { LackingKeys } from "../record/lacking.js";
import { DynBuilder } from "../../dyn.js";
import { BytesMarks } from "../../bytes-mark.js";
import { InspectBuilder } from "../../inspect.js";
import { CallIc } from "../../ic-call.js";
import { ReadIc } from "../../ic-read.js";
import { WriteIc } from "../../ic-write.js";
import { LitShape } from "../../lit-shape.js";
import { BoxIntern } from "../../box-intern.js";
import { LoopNum } from "../../loop-num.js";
import { UrlBuilder } from "../../url.js";
import { UrlEngine } from "../../url-whatwg.js";
import { QsBuilder } from "../../querystring.js";
import { IdnaBuilder } from "../../url-idna.js";
import { UriBuilder } from "../../uri.js";
import { DateBuilder } from "../../date.js";
import { OsTablesBuilder } from "../../ostables.js";
import { ProcessBuilder } from "../../process.js";
import { PathBuilder } from "../../path.js";
import { FsBuilder } from "../../fs.js";
import { FsLaddersBuilder } from "../../fs-ladders.js";
import { ChildProcBuilder } from "../../childproc.js";
import { MapBuilder } from "../../maps.js";
import { JsonBuilder } from "../../json.js";
import { StrBuilder } from "../../strings.js";
import { ArraySort, type SortInstance } from "../../sort.js";
import { Slices } from "../../slices.js";
import { CasingBuilder } from "../../casing.js";
import { CollationBuilder } from "../../collation.js";
import { RegexBuilder } from "../../regex-value.js";
import { RegexStateBuilder } from "../../regex-state.js";
import { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import { RegexCompilerBuilder } from "../../regex-compiler.js";
import { BytesBuilder } from "../../typedarrays.js";
import { StrdecBuilder } from "../../strdec.js";
import { SymBuilder } from "../../symbols.js";
import { BigBuilder } from "../../bigint.js";
import { UnionBuilder } from "../../unions.js";
import { UnionClasses } from "../../union-classes.js";
import { AssemblerHostState } from "./host.js";

export class AssemblerDynamicState extends AssemblerHostState {
  /* ── unions ─────────────────────────────────────────────────────────────
   * One shared open base struct { tag } every payload arm subtypes with
   * { tag, payload } (unions.ts). A union value is (ref null base)
   * EVERYWHERE — mapType never refuses a union type; arms gate at the
   * sites that read or build their payloads. The dispatch helpers
   * (ToBoolean / equality / ToString) intern per union, and the emitter
   * resolves each arm's representation first so refusals for arms a
   * helper genuinely needs stay in the census with honest names. */

  unionsField: UnionBuilder | null = null;
  unionClassesField: UnionClasses | null = null;
  /* ── the checked-dynamic surface (dyn.ts) ───────────────────────────────
   * One `$dyn` struct with an explicit kind tag, four interned constant
   * boxes, and the dispatch helpers the C runtime spells as scr_dyn_*.
   * Interned by first use, so a module with no `unknown` in it emits
   * neither the type nor a single helper. */

  dynField: DynBuilder | null = null;
  /* ── JSON.parse (json.ts) ──────────────────────────────────────────────
   * A recursive-descent parser over the tier's UTF-16 string, emitted
   * once per module that calls `JSON.parse` and interned by first use. */

  jsonField: JsonBuilder | null = null;
  /* ── util.inspect (inspect.ts) ─────────────────────────────────────────
   * The append buffer, the UTF-16 measures, the quoting ladder and the
   * leaf renderings; the frontend's synthesized per-type traversals
   * (lowering/inspect/helper.ts) drive them through `insp.*` libCalls. Interned by
   * first use, so a module that never inspects anything is byte-identical
   * to what it compiled to before. */

  inspField: InspectBuilder | null = null;
  urlField: UrlBuilder | null = null;
  urlEngineField: UrlEngine | null = null;
  idnaField: IdnaBuilder | null = null;
  qsField: QsBuilder | null = null;
  dynToNumberIdx: number | null = null;
  dynNumberCallIdx: number | null = null;
  urlResolve1Idx: number | null = null;
  uriField: UriBuilder | null = null;
  dateField: DateBuilder | null = null;
  procField: ProcessBuilder | null = null;
  /** INC-26 pass P1's own builder (process.ts) — the argv/env snapshot,
   * the 'exit' listener list and its drain. Structurally new (its own
   * `cached()` memo, its own `%w.proc.*` prefix), sharing the module's
   * existing string-vec machinery (arrayOf(STRING)'s VecInfo) rather than
   * inventing a second array representation. */
  /** SEMANTICS.md S118: the host OS's signal and errno numbers, by name
   * (ostables.ts). */
  osField: OsTablesBuilder | null = null;
  pathField: PathBuilder | null = null;
  fsField: FsBuilder | null = null;
  fslField: FsLaddersBuilder | null = null;
  cpField: ChildProcBuilder | null = null;
  /** INC-28 U3: node:string_decoder's three pure functions (strdec.ts). */
  strdecField: StrdecBuilder | null = null;
  /* ── the type-directed dyn walkers ─────────────────────────────────────
   * The C emitter GENERATES these as C functions (emit-walkers.ts's
   * sc_td_N / sc_dc_N / sc_dm_N families); here they are emitted wasm
   * functions with the same interning discipline — one per typeKey, the
   * index published BEFORE the body is built so a self-referential shape
   * terminates instead of recursing forever.
   *
   * They live at the emitter rather than in dyn.ts because building the
   * STATIC side of a conversion is emitter knowledge: record structs,
   * vectors, union arm subtypes and their canonical tags. dyn.ts owns the
   * representation and the primitives; these own the type direction.
   *
   * A walker body is emitted OUTSIDE any IR function, so there is no
   * `fn` state and no handler stack: a nested check that throws leaves
   * the cell set, and `emitWalkerPending` returns the result type's zero
   * so the CALLER's own pending check fires. That is exactly the
   * discipline the generated C follows (`if (scr_exc_pending()) return
   * NULL;`) minus the release calls the GC makes unnecessary. */

  readonly dynFromFns = new Map<string, number>();
  readonly dynCheckFns = new Map<string, number>();
  readonly dynMatchFns = new Map<string, number>();
  /* ── the type-directed JSON serializers ────────────────────────────────
   * `JSON.stringify(v)` compiles to a walker chosen by v's STATIC type —
   * C's sc_jw_* family (emit-walkers.ts jsonWriteHelper), ported with the
   * same interning discipline as the dyn walkers above. Each writes into
   * the module's one output buffer (json.ts's jb globals) and returns
   * nothing; the SITE brackets the call with the buffer's begin/finish.
   *
   * Nothing here can throw in this increment. Every static JSON-safe type
   * the tier admits today is ACYCLIC (recordInfo refuses shapes recursive
   * through their own fields, which is exactly the cycle-capable set), and
   * no user code runs mid-walk — so there is no circular-structure check
   * to pay for and no pending check at the site. Recursive shapes and
   * their circular detection are their own stage. */

  readonly jsonWriteFns = new Map<string, number>();
  readonly jsonCyclicShapes = new Map<string, boolean>();
  readonly dynFitsFns = new Map<string, number>();
  /* ── the checked-dynamic FUNCTION boundary ─────────────────────────────
   * Three interned per-SIGNATURE helpers, the C emitter's sc_dfk_ /
   * sc_dfb_ / sc_dfa_ families one for one:
   *
   *   %w.dyn.fnThunk:<key> — the CALL GLUE a boxed closure carries.
   *   Uniform shape for every signature (dyn.ts's `thunkSig`), so the box
   *   can hold it without naming the closure's own type: validate each
   *   dyn argument into the declared parameter type, call through the
   *   closure, convert the result back to dyn.
   *
   *   %w.dyn.fnBox:<key> — what `dynFrom` on a func-typed value calls:
   *   the closure, the thunk's funcref, the interned SIG id, the
   *   best-effort name and the declared arity, in one `struct.new`.
   *
   *   %w.dyn.fnAdapter:<key> — the shim a func-targeted `dynCheck` wraps
   *   a NON-identical boxed signature in: a closure of the TARGET type
   *   whose env captures the dyn box, converts its typed arguments into
   *   dyn, calls through the box, and validates the result back.
   *
   * THE SIG IS AN INTERNED i32, not a string: C `strcmp`s a literal and
   * LLVM interns, and an i32 compare asks the same question once at
   * compile time. Same id ⇔ same typeKey ⇔ same IR type ⇔ same ABI, which
   * is what makes both the exact-unwrap fast path and the thunk's
   * closure downcast sound.
   *
   * FN_CLOS IS SOURCED FROM THE VALUE, NEVER FROM THE ABI. Every module
   * function takes a closure as arg0 and DIRECT calls pass `ref.null`
   * (the uniform-ABI dead argument) — but that null must never reach a
   * box: FN_CLOS is `eq`, `ref.eq(null, null)` is TRUE, and two distinct
   * functions boxed over it would answer `f === g` true with nothing to
   * see. Every producer here takes the closure from the IR value's own
   * emission — the interned per-function global for a capture-free
   * function, the env `struct.new` for a capturing one — which is what
   * `closure` already pushes. C is immune for free (a ScrClosure is
   * always a real pointer); this lane is immune by discipline. */

  readonly dynFnSigIds = new Map<string, number>();
  readonly dynFnThunks = new Map<string, number>();
  /** GH #713: the view request, the callee closure it names (dyn/view-request.ts). */
  viewRequestG: number | null = null;
  /** GH #1056: the value a function has just parsed and returned, and that
   * function's closure (dyn/new-results.ts). */
  newValueG: number | null = null;
  newMakerG: number | null = null;
  readonly dynMisfitFns = new Map<string, number>();
  newResultFnsMemo: ReadonlySet<string> | null = null;
  readonly dynFnDirects = new Map<string, { type: number; thunk: number } | null>();
  readonly dynFnBoxes = new Map<string, number>();
  readonly dynFnAdapters = new Map<string, { fn: number; env: number }>();
  readonly viewSigIds = new Map<string, number>();
  /* ── classes ────────────────────────────────────────────────────────────
   * One wasm struct per emitted class, subtyped along the source
   * hierarchy, with preorder intervals carried as data (classes.ts is the
   * design doc). Built lazily like every other family here — a module
   * that never touches a user class pays nothing, and the builder's
   * constructor runs the shared class-graph numbering. */

  classesField: ClassBuilder | null = null;
  /* ── classes as VALUES ──────────────────────────────────────────────────
   * One immortal class object per class, holding the interval, a
   * construct thunk and the JS-visible name. Its struct subtypes $ci
   * (classes.ts) so instanceOfValue reads the target's interval through
   * the same head an instance's vt exposes.
   *
   * The global is filled LAZILY on first evaluation rather than by a
   * constant initializer, for one hard reason: the name is a string, and
   * `array.new_data` is not a constant expression in WasmGC (verified
   * against V8, not assumed). The zero-capture closure interning right
   * above does the same dance for the same shape of reason, and it buys
   * the identity JS requires — `C === C` — because the fill happens once. */

  readonly classObjGlobals = new Map<string, number>();
  readonly ctorThunks = new Map<string, number>();
  /* ── virtual dispatch ───────────────────────────────────────────────────
   * A slot's ABI is the DECLARER's: the root-most class that declares the
   * method fixes `this`, and every override is otherwise ABI-identical
   * (the frontend's override-exactness rule). Wasm function subtyping
   * cannot paper over the difference — a `(ref null $Dog)` parameter is
   * NOT usable where `(ref null $Animal)` is expected (parameters are
   * contravariant, and the subtyping runs the other way) — so an override
   * that narrowed `this` needs an ADAPTER, exactly the C backend's sc_vm_*
   * thunks. The LLVM lane needs none because every pointer is `ptr`. */

  readonly vtAdapters = new Map<string, number>();
  /* ── statements ─────────────────────────────────────────────────────── */

  globalEagerFlatField: Set<string> | null = null;
  vecsField: VecBuilder | null = null;
  mapsField: MapBuilder | null = null;
  bigField: BigBuilder | null = null;
  /** U8a (loop-num.ts): the LoopNum operator plumbing, built on first use. */
  loopNumField: LoopNum | null = null;
  /** BigInt in the one dynamic world's operators (a module that uses
   * BigInt only): when either operand (locals a, b) holds a BIGINT, the
   * `big` arm answers; otherwise the existing number/string code runs in
   * the else arm. closeBigDyn ends the if (and runs the pending check for
   * the arms that can throw). */
  bigDynOpen: boolean[] = [];
  bigDynFns = new Map<string, number>();
  symsField: SymBuilder | null = null;
  strsField: StrBuilder | null = null;
  casingField: CasingBuilder | null = null;
  collationField: CollationBuilder | null = null;
  regexField: RegexBuilder | null = null;
  regexInterpField: RegexInterpreterBuilder | null = null;
  regexStateField: RegexStateBuilder | null = null;
  slicesField: Slices | null = null;
  regexCompilerField: RegexCompilerBuilder | null = null;
  getSubstitutionField: number | null = null;
  dynRegexTestFn: number | null = null;
  bytesField: BytesBuilder | null = null;
  bytesMarksField: BytesMarks | null = null;
  /* ── object keys: identity hash, key equality (docs/design/object-keys.md) ──
   *
   * An object's identity hash is a lazily assigned i32 slot (idh) in its
   * own struct — records, vectors, user-rooted class instances, errT,
   * dynamic objects, maps — 0 until the object is first hashed as a key,
   * then the next value of one module-wide counter: O(1) and stable for
   * the object's life. Kinds without a slot (closures, regexes, handles,
   * typed arrays, promises, class objects) hash to one constant: correct,
   * linear for those keys only. Equality never consults the hash, so a
   * collision (a copy that copied the slot, say) is only a collision. */

  readonly keyFns = new Map<string, number>();
  idhCounterG: number | null = null;
  /** The static types whose views can reach a dynamic key, by view sig
   * (recorded at each jsView): a view hashes through its token's slot. */
  readonly viewSigTypes = new Map<number, IrType>();
  viewTokHashIdx: number | null = null;
  warnHintPrintedGlobal: number | null = null;
  defaultWarningReportFunc: number | null = null;
  warnIsDeprecationFunc: number | null = null;
  refusedCodeCastsFunc: number | null = null;
  /** Pooled string literals (perf unit P1): one lazily built array per
   * distinct literal VALUE, held in a module global, so a literal
   * evaluated in a loop allocates once and equal literals share a
   * reference (strEq's ref.eq fast path). Sound because string identity
   * is unobservable in JS and no helper writes into an array it did not
   * allocate itself (strings.ts's header invariant; SCRIPTC_WASM_LIT_CHECK=1
   * re-verifies a pooled literal's units at every use and traps on a
   * mismatch). */
  readonly litGlobals = new Map<string, number>();
  litCheckFunc: number | null = null;
  arraySortField: ArraySort | null = null;
  readonly sortInstances = new Map<string, SortInstance>();
  readonly sortClassifiers = new Map<string, number>();
  holesMadeField: number | null = null;
  /** The records that lack a key (record/lacking.ts), told before the
   * emission (emitter.ts newAssembler). */
  lacking = new LackingKeys();
  readonly lackingFns = new Map<string, number>();
  /** F2 (increment 21 review): jsOp:getProp's Number.prototype-six
   * placeholder, ONE interned dyn FUNC per NAME — never a fresh
   * struct.new per call site. Node's own answer requires this:
   * `Number.prototype.toString` IS one function object, and every NUM
   * receiver reading "toString" sees the SAME one (zz6b's own probe:
   * `(5).toString === (6).toString` is `true` in Node — same name,
   * different receiver VALUES, still one function; `(5).toString !==
   * (5).toFixed` — different names, never equal). A global lazily built
   * on first use (checked null, built once, `global.set`, read every
   * call after) gives same-name-different-receiver identity for free
   * (the SAME box every time); it is NOT enough alone, though —
   * strictEq's FUNC arm ORs box identity with FN_CLOS identity (dyn.ts),
   * so two DIFFERENT names sharing a null FN_CLOS would still collide
   * (`ref.eq(null, null)` is true) even with distinct boxes. The name's
   * OWN interned string doubles as FN_CLOS: a real, non-null, per-name
   * heap ref (an `arrayType("i16")` instance, a valid `eq` subtype,
   * pushed where FN_CLOS's abstract `eq`-typed field expects one — no
   * cast needed, upcasting into an abstract heap type validates without
   * one), built exactly ONCE per name (inside the null-guard, so never
   * rebuilt), and structurally never producible by a REAL closure's own
   * boxing path (envTypeFor's struct family, never a bare string array)
   * — so a placeholder can never coincidentally `===` a real function
   * either (zz6c's own probe). */
  nativeMethodPlaceholderFns = new Map<string, number>();
  ctorGetFns = new Map<string, number>();
  /** instanceCtorHelper's function (objmodel/constructor-read.ts). */
  instanceCtorFn: number | null = null;
  /** classViewTextHelper's function (dyn/view-text.ts). */
  classViewTextFn: number | null = null;
  ctorPlaceholderFns = new Map<string, number>();
  /** The built-in constructors among them (SIG -2), by name. */
  builtinCtorBoxes = new Map<string, number>();
  convThunks = new Map<string, number>();
  readIc: ReadIc | null = null;
  callIcInst: CallIc | null = null;
  writeIc: WriteIc | null = null;
  litShape: LitShape | null = null;
  boxIntern: BoxIntern | null = null;
  protoFenceGetPropFns = new Map<string, number>();
  /* ── increment 21 stage B, gate 3: the Function-eval EMITTER ──────────
   * The other half of parseFnEvalConstruct (this file's header comment
   * above FnEvalValue): a recognized plan compiles to a REAL synthetic
   * thunk of dyn.ts's uniform `thunkSig()` shape — boxed as an ordinary
   * dyn FUNC value, called through the SAME `dyn.callFn()`/`invoke()`
   * machinery as any other dyn-typed callable. PARSE SUCCESS ≠ SEMANTIC
   * SUPPORT: a plan node this pass does not cover refuses NAMED here,
   * distinctly from parseFnEvalConstruct's own parse failure.
   *
   * Covers the FULL closed grammar (§3 of the design doc): object and
   * array patterns, nesting, holes, nested-pattern subs, rest (object —
   * `dyn.objWalk(v, KEYS)`'s own-key enumeration with a runtime
   * exclusion list, exactly the way `for-in`/`Object.keys` already
   * walk; array — a second unbounded `dyn.iterPack` drain sliced from
   * where the leading `iterN` left off), defaults (literal scalars,
   * array/object literals recursively, `temp`/`extra` references,
   * call-shaped via `dyn.callFn()` — the SAME call machinery gate 2's
   * callFn jsOp uses), and property keys (literal — kept on the
   * getProp proto-fence dispatch path; computed via extra/call —
   * `dyn.toStr()`, ToPropertyKey reducing to ToString since this
   * representation has no Symbol kind). The one KNOWN, narrow gap:
   * computed keys do not route through the proto-fence tables (compile-
   * time-keyed, not usable against a runtime string), so a computed key
   * that happens to equal an unmodeled prototype member name on a
   * receiver missing an OWN property of that name reads plain
   * `keyGet`'s undefined rather than the real prototype function — not
   * observed in any measured corpus shape, documented rather than
   * registered as an S-entry (a scoped limitation, not a deliberate
   * divergence). */

  /** Each recognized `construct(Function, ...)` gets its OWN fresh
   * identity object for the boxed FUNC's closure slot (dyn.ts's boxFn
   * doc: two functions boxed with the SAME `eq` closure compare `===`
   * true — `ref.eq(null, null)` is true, so a shared `ref.null` would be
   * wrong). `struct.new` of a zero-field marker type, pushed fresh at
   * EVERY execution of the construct site, actually matches real JS
   * MORE precisely than an interned-per-callsite global would (Node's
   * own `new Function(...)` mints a genuinely new function object on
   * every call, not just every callsite) — and needs no lazy-init
   * dance since freshness is exactly what is wanted here, unlike an
   * ordinary capture-free closure value. */
  fnEvalClosMarkerT: number | null = null;
  fnEvalSeq = 0;
  readonly tailFns = new Map<string, number>();
}
