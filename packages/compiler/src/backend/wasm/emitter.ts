/* STAGE D P3 SCOPE NOTE (worktree stage-d-p3, base f1f7c12): node:assert +
 * board #75 (listeners()/rawListeners() narrower-arity adapters). Named
 * claims: tests/corpus/1677-emitter-listeners.ts, 1680-assert-bytes.ts,
 * 1681-assert-funcs.ts.
 *
 * IR → WebAssembly (WasmGC). The wasm backend consumes the SAME in-memory
 * IrModule the C and LLVM backends do (never the JSON dump) and produces a
 * binary module — bytes, not text, and not a translation unit: nothing on
 * this lane reaches clang. A .wasm has no scr_* runtime linked beside it
 * and no C ABI to conform to; the runtime surface the other two backends
 * call into becomes, over time, either emitted GC code or a host import
 * (abi.ts is the import contract — one `write` for console output today).
 *
 * ONE WALK, two sinks. `emitWasmModule` and `surveyWasmModule` run the
 * SAME emitting walk; they differ only in what `refuse` does with a
 * construct outside the tier. The emit sink THROWS at the first one —
 * the compiler contract: never partial, never guessed code. The survey
 * sink RECORDS and returns, and the walk keeps going so it can name every
 * construct the program needs: a refused expression stands in as one
 * `unreachable` (stack-polymorphic, so surrounding emission stays
 * type-consistent) with its operands unwalked — an expression's operands
 * stay unreachable work until the expression's own kind lands — and a
 * refused statement emits nothing but still descends into nested BODIES.
 * The bytes a survey walk produces are garbage by construction and are
 * never assembled; only the emit sink's walk reaches `ModuleBuilder.emit`.
 * Sharing the dispatch is what keeps the two honest: a kind the emit path
 * refuses is definitionally in the survey, which the harness asserts on
 * every refused corpus program.
 *
 * REFUSAL AT USE, NOT AT DECLARATION. The IR's declaration sections
 * (records, unions, classes, globals) are deliberately NOT
 * gated: every module carries the five synthesized runtime error classes
 * (%Error, %TypeError, %RangeError, %SyntaxError, %DOMException) and a
 * per-file `%loaded` global whether the program mentions them or not, so
 * gating on their PRESENCE refuses every program for something it never
 * uses. Declarations become wasm artifacts lazily, at first use: a module
 * global gets its wasm slot when a varRef/assign first names it (and its
 * TYPE is gated right there); a declaration nothing reaches emits nothing
 * and is not work. Function signatures are the one exception with a
 * twist: every function must land in the type section, so its signature
 * and locals ARE gated — but only AFTER its body walk, so the census
 * stays dominated by the body constructs that are the real work items,
 * and the placeholder types the pre-pass uses for unmappable signatures
 * can never survive into emitted bytes (the post-body gate refuses before
 * `emit()` can run). The two whole-module emission modes have no use site
 * to refuse at and so are still gated up front.
 *
 * The switches over IrStmt/IrExpr list EVERY member with an exhaustive
 * `never` default (docs/ir.md's rule): a new IR kind breaks this build
 * loudly instead of silently falling into a generic refusal. As kinds are
 * implemented they move out of the grouped refusal arms into their own
 * case — the diff for one increment stays local, and the grouped arms
 * shrink to exactly the work that remains. */
import { ConsoleSwap } from "./console-swap.js";
import {
  type IrGlobal,
  type IrModule,
  type IrRecordShape,
  type IrType,
  type IrUnionDef,
  type SrcLoc,
  moduleUsesBigint,
  moduleUsesSymbol,
  type IrWasmLib,
} from "../../ir/nodes.js";
import { computeMayThrow } from "../shared/may-throw.js";
import { LibBudget } from "./lib-budget.js";
import {
  ClassBuilder,
} from "./classes.js";
import {
  IMPORT_CHDIR,
  IMPORT_CP_CALL,
  IMPORT_EV_POLL,
  IMPORT_EXIT,
  IMPORT_NET_CALL,
  IMPORT_RANDOM,
  IMPORT_SLEEP,
  IMPORT_SIG_CALL,
  IMPORT_STDIN_CALL,
  IMPORT_FETCH,
  IMPORT_TLS_CALL,
  IMPORT_WATCH_CALL,
  IMPORT_FS_CALL,
  IMPORT_HOST_NUM,
  IMPORT_HOST_STR,
  IMPORT_KILL,
  IMPORT_MODULE,
  IMPORT_NOW,
  IMPORT_SEED,
  IMPORT_UMASK,
  IMPORT_WALL_CLOCK,
  IMPORT_TZ_CALL,
  IMPORT_WRITE,
} from "./abi.js";
import { VecBuilder } from "./arrays.js";
import {
  DynBuilder,
} from "./dyn.js";
import { isTypedCrossing, typedCarrierIds } from "./dyn-typed.js";
import { isTypedCtorValue, isTypedNewFromDyn } from "./dyn-typed-ctor.js";
import { BytesMarks } from "./bytes-mark.js";
import { InspectBuilder } from "./inspect.js";
import { armIcStats, clearIcStats } from "./ic-stats.js";
import { CallIc } from "./ic-call.js";
import { ReadIc } from "./ic-read.js";
import { WriteIc } from "./ic-write.js";
import { LitShape } from "./lit-shape.js";
import { BoxIntern } from "./box-intern.js";
import { LoopNum } from "./loop-num.js";
import { UrlBuilder } from "./url.js";
import { UrlEngine } from "./url-whatwg.js";
import { QsBuilder } from "./querystring.js";
import { IdnaBuilder } from "./url-idna.js";
import { UriBuilder } from "./uri.js";
import { DateBuilder } from "./date.js";
import { OsTablesBuilder } from "./ostables.js";
import { ProcessBuilder } from "./process.js";
import { PathBuilder } from "./path.js";
import { FsBuilder } from "./fs.js";
import { FsLaddersBuilder } from "./fs-ladders.js";
import { ChildProcBuilder } from "./childproc.js";
import { ChildAsyncBuilder } from "./childasync.js";
import { NetBuilder } from "./net.js";
import { HostEvBuilder } from "./hostev.js";
import { FetchBuilder } from "./fetch.js";
import { TlsBuilder } from "./tls.js";
import { X509Builder } from "./tls-x509.js";
import { CryptoBuilder } from "./crypto.js";
import { ZlibBuilder } from "./zlib.js";
import { DgramBuilder } from "./dgram.js";
import { HttpBuilder } from "./http.js";
import { MapBuilder } from "./maps.js";
import { JsonBuilder } from "./json.js";
import {
  PromiseBuilder,
} from "./promises.js";
import {
  GeneratorBuilder,
} from "./generators.js";
import { StrBuilder } from "./strings.js";
import { setFlatCrossing } from "./stringsb/flat.js";
import { ArraySort, type SortInstance } from "./sort.js";
import { Ropes } from "./ropes.js";
import { Slices } from "./slices.js";
import { CasingBuilder } from "./casing.js";
import { CollationBuilder } from "./collation.js";
import { RegexBuilder } from "./regex-value.js";
import { RegexStateBuilder } from "./regex-state.js";
import { RegexInterpreterBuilder } from "./regex-interpreter.js";
import { RegexCompilerBuilder } from "./regex-compiler.js";
import { BytesBuilder } from "./typedarrays.js";
import { StrdecBuilder } from "./strdec.js";
import { TimerBuilder } from "./timers.js";
import { NextTickBuilder } from "./nexttick.js";
import { DcBuilder } from "./dc.js";
import { EventsBuilder } from "./events.js";
import {
  StreamBuilder,
} from "./stream.js";
import { SymBuilder } from "./symbols.js";
import { BigBuilder } from "./bigint.js";
import { UnionBuilder } from "./unions.js";
import { UnionClasses } from "./union-classes.js";
import { usesClassUnions } from "../../ir/class-unions.js";
import { resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "./codeb/state.js";
import { Ieee754 } from "./ieee754.js";
import { F64, I32, I64, ModuleBuilder, type FieldType, type ValType } from "./module.js";
import { lowerResumableFunctions, type Refuse } from "./statemachine.js";
import { asIrModule, type WExpr, type WFunction, type WModule } from "./smb/wir.js";
import { WasmUnsupportedError } from "./unsupported.js";
import { planI32, type I32Plan, type Range } from "./i32.js";
import { inlineArrayCallbacks } from "./inline-hof.js";
import { NO_I32 } from "./assembler/consts/env-flags.js";
import {
  LIB_STAGE_BASE,
  wasmLibValTypes,
} from "./assembler/consts/library.js";
import {
  moduleCanLackKey,
  irHasReservedKeyLit,
  moduleHasIdentityKeys,
  zoneFreeDateLiteral,
  isObjModelNode,
  isIslandObjectCreate,
} from "./assembler/ir-facts.js";
import {
  reachableFunctionNames,
  timerSurfaceReachable,
  hostCallsReachable,
  mathRandomReachable,
  dateNowReachable,
  perfNowReachable,
} from "./assembler/reach/core.js";
import {
  fsCallReachable,
  spawnSyncMayThrowView,
  cpCallReachable,
  eventModuleReachable,
  pipeModuleReachable,
} from "./assembler/reach/fs-child.js";
import {
  fetchModuleReachable,
  netModuleReachable,
  httpModuleReachable,
  libCallWhere,
  tlsHostKey,
  isCryptoRandomKey,
  isTlsKey,
  closeOverrideReachable,
} from "./assembler/reach/net.js";
import {
  hostStrReachable,
  hostNumReachable,
  procStreamReachable,
  emitWarningReachable,
  killReachable,
  chdirReachable,
  umaskReachable,
  exitReachable,
  exitListenerSurfaceReachable,
  unhandledRejectionReachable,
  rejectionHandledReachable,
} from "./assembler/reach/process.js";
import type {
  FnState,
  RecordInfo,
} from "./assembler/state.js";
import {
  hasStrConcat,
  hasStrView,
} from "./assembler/string-prescan.js";
import { installPart } from "../../partial-class/install-part.js";
import { radixIntPart } from "./assembler/coerce/radix-int.js";
import { radixScanPart } from "./assembler/coerce/radix-scan.js";
import { decimalScanPart } from "./assembler/coerce/decimal-scan.js";
import { toNumberPart } from "./assembler/coerce/to-number.js";
import { libFailurePart } from "./assembler/library/failure.js";
import { libBoundaryPart } from "./assembler/library/boundary.js";
import { libMemoryPart } from "./assembler/library/memory.js";
import { libHeapPart } from "./assembler/library/heap.js";
import { libRunPart } from "./assembler/library/run.js";
import { mathRandomPart } from "./assembler/scalar/math-random.js";
import { outputStagingPart } from "./assembler/output/staging.js";
import { numberToStringPart } from "./assembler/scalar/number-to-string.js";
import { intlNumberFormatPart } from "./assembler/scalar/intl-number-format.js";
import { toInt32FmodPart } from "./assembler/scalar/to-int32-fmod.js";
import { mathPart } from "./assembler/scalar/math.js";
import { powPart } from "./assembler/scalar/pow.js";
import { scalarStringsPart } from "./assembler/scalar/strings.js";
import { promiseAwaitedPart } from "./assembler/promise/awaited.js";
import { fsPromisesPart } from "./assembler/promise/fs-promises.js";
import { promiseConstructorPart } from "./assembler/promise/constructor.js";
import { promiseTypedAdoptPart } from "./assembler/promise/typed-adopt.js";
import { promiseAllPart } from "./assembler/promise/all.js";
import { promiseRacePart } from "./assembler/promise/race.js";
import { promiseThenBridgePart } from "./assembler/promise/then-bridge.js";
import { promiseDynViewPart } from "./assembler/promise/dyn-view.js";
import { promiseDynAdoptPart } from "./assembler/promise/dyn-adopt.js";
import { promiseDynThenPart } from "./assembler/promise/dyn-then.js";
import { promiseIslandBridgePart } from "./assembler/promise/island-bridge.js";
import { assertLibCallPart } from "./assembler/assert/lib-call.js";
import { assertScalarEqPart } from "./assembler/assert/scalar-eq.js";
import { assertEqFailPart } from "./assembler/assert/eq-fail.js";
import { assertDynEqFailPart } from "./assembler/assert/dyn-eq-fail.js";
import { assertThrowsPart } from "./assembler/assert/throws.js";
import { assertShapeEndPart } from "./assembler/assert/shape-end.js";
import { assertIfErrorPart } from "./assembler/assert/if-error.js";
import { assertDynPart } from "./assembler/assert/dyn.js";
import { assertRegexPart } from "./assembler/assert/regex.js";
import { assertDeepEqualMemoPart } from "./assembler/assert/deep-equal-memo.js";
import { libcallTailPart } from "./assembler/libcall-node/tail.js";
import { libcallBufferPart } from "./assembler/libcall-node/buffer.js";
import { libcallQuerystringPart } from "./assembler/libcall-node/querystring.js";
import { libcallUrlPart } from "./assembler/libcall-node/url.js";
import { libcallEventsPart } from "./assembler/libcall-node/events-lib-call.js";
import { libcallEventsMaxListenersPart } from "./assembler/libcall-node/events-max-listeners.js";
import { libcallEventsDynPart } from "./assembler/libcall-node/events-dyn.js";
import { libcallStreamPart } from "./assembler/libcall-node/stream-lib-call.js";
import { libcallStreamIoPart } from "./assembler/libcall-node/stream-io.js";
import { libcallStreamFlowPart } from "./assembler/libcall-node/stream-flow.js";
import { libcallTimersPart } from "./assembler/libcall-node/timers.js";
import { libcallDiagnosticsChannelPart } from "./assembler/libcall-node/diagnostics-channel.js";
import { keysHashEqPart } from "./assembler/keys/hash-eq.js";
import { typedIntegrityPart } from "./assembler/integrity/typed-integrity.js";
import { typedContainersPart } from "./assembler/integrity/typed-containers.js";
import { type IntegrityLive, NO_INTEGRITY_LIVE, typedIntegrityLive } from "./assembler/integrity/live.js";
import { type ExtrasLive, NO_EXTRAS_LIVE, extrasLiveOf } from "./assembler/extras/live.js";
import { extrasPart } from "./assembler/extras/extras.js";
import { recordAttrKeysPart } from "./assembler/extras/attr-keys.js";
import { keysDynUnionPart } from "./assembler/keys/dyn-union.js";
import { keysMapInfoPart } from "./assembler/keys/map-info.js";
import { opsIntegerPart } from "./assembler/ops/integer.js";
import { opsBinaryPart } from "./assembler/ops/binary.js";
import { opsMapSetPart } from "./assembler/ops/map-set.js";
import { opsArrayPart } from "./assembler/ops/array.js";
import { undefSlotUndefPart } from "./assembler/undef/slot-undef.js";
import { netHostHooksPart } from "./assembler/net/host-hooks.js";
import { netListenersPart } from "./assembler/net/listeners.js";
import { netLibCallPart } from "./assembler/net/lib-call.js";
import { netDynValuesPart } from "./assembler/net/dyn-values.js";
import { netDynInvokePart } from "./assembler/net/dyn-invoke.js";
import { netTlsPart } from "./assembler/net/tls.js";
import { netDgramPart } from "./assembler/net/dgram.js";
import { httpListenersPart } from "./assembler/http/listeners.js";
import { httpLibCallPart } from "./assembler/http/lib-call.js";
import { httpDynHelpersPart } from "./assembler/http/dyn-helpers.js";
import { httpDynHandlePart } from "./assembler/http/dyn-handle.js";
import { processOutputStreamsPart } from "./assembler/process/output-streams.js";
import { processKillPart } from "./assembler/process/kill.js";
import { processEmitWarningPart } from "./assembler/process/emit-warning.js";
import { stringsPooledLiteralsPart } from "./assembler/strings/pooled-literals.js";
import { dynWalkerKitPart } from "./assembler/dyn/walker-kit.js";
import { dynFromPart } from "./assembler/dyn/from.js";
import { dynMatchPart } from "./assembler/dyn/match.js";
import { dynFitsPart } from "./assembler/dyn/fits.js";
import { dynCheckPart } from "./assembler/dyn/check.js";
import { dynFnBoundaryPart } from "./assembler/dyn/fn-boundary.js";
import { dynCoercePart } from "./assembler/dyn/coerce.js";
import { dynPropIcPart } from "./assembler/dyn/prop-ic.js";
import { streamInitDynPart } from "./assembler/stream/init-dyn.js";
import { errorsSetCellPart } from "./assembler/errors/set-cell.js";
import { errorsFenceFatalPart } from "./assembler/errors/fence-fatal.js";
import { undefReceiverThrowsPart } from "./assembler/undef/receiver-throws.js";
import { errorsKindPart } from "./assembler/errors/kind.js";
import { errorsUncaughtPart } from "./assembler/errors/uncaught.js";
import { errorsInspectHeadsPart } from "./assembler/errors/inspect-heads.js";
import { errorsSysErrorPart } from "./assembler/errors/sys-error.js";
import { errorsDomexceptionPart } from "./assembler/errors/domexception.js";
import { errorsThrowPart } from "./assembler/errors/throw.js";
import { errorsPlainErrorPart } from "./assembler/errors/plain-error.js";
import { jsonWritePart } from "./assembler/json/write.js";
import { structuredCloneValidatePart } from "./assembler/structured-clone/validate.js";
import { structuredClonePart } from "./assembler/structured-clone/clone.js";
import { islandShimsPart } from "./assembler/island/shims.js";
import { islandEnginePart } from "./assembler/island/engine.js";
import { islandSitesPart } from "./assembler/island/sites.js";
import { streamReadThunksPart } from "./assembler/stream/read-thunks.js";
import { streamDoneClosPart } from "./assembler/stream/done-clos.js";
import { streamWriteThunksPart } from "./assembler/stream/write-thunks.js";
import { opsBigintLibcallPart } from "./assembler/ops/bigint-libcall.js";
import { opsDynOperatorsPart } from "./assembler/ops/dyn-operators.js";
import { recordLayoutPart } from "./assembler/record/layout.js";
import { recordKeyWalkPart } from "./assembler/record/key-walk.js";
import { recordKeyedAccessPart } from "./assembler/record/keyed-access.js";
import { exprCorePart } from "./assembler/expr/core.js";
import { exprCollectionsPart } from "./assembler/expr/collections.js";
import { exprUnionsPart } from "./assembler/expr/unions.js";
import { exprChainsAsyncPart } from "./assembler/expr/chains-async.js";
import { exprCaughtBoundaryPart } from "./assembler/expr/caught-boundary.js";
import { exprDynOpsPart } from "./assembler/expr/dyn-ops.js";
import { exprDynFieldsPart } from "./assembler/expr/dyn-fields.js";
import { exprClassesPart } from "./assembler/expr/classes.js";
import { exprBytesPart } from "./assembler/expr/bytes.js";
import { exprGeneratorsRegexPart } from "./assembler/expr/generators-regex.js";
import { exprTemplatesMarshalPart } from "./assembler/expr/templates-marshal.js";
import { exprJsExitUndefPart } from "./assembler/expr/js-exit-undef.js";
import { streamSimplexCtorPart } from "./assembler/stream/simplex-ctor.js";
import { streamDuplexCtorPart } from "./assembler/stream/duplex-ctor.js";
import { promiseMicrotaskPart } from "./assembler/promise/microtask.js";
import { promisePayloadPart } from "./assembler/promise/payload.js";
import { processChdirErrorPart } from "./assembler/process/chdir-error.js";
import { processChildAdaptersPart } from "./assembler/process/child-adapters.js";
import { processHostFuncsPart } from "./assembler/process/host-funcs.js";
import { stringsSubstitutionPart } from "./assembler/strings/substitution.js";
import { stringsRegexPart } from "./assembler/strings/regex.js";
import { stringsWindowShadowsPart } from "./assembler/strings/window-shadows.js";
import { objmodelLibCallPart } from "./assembler/objmodel/lib-call.js";
import { objmodelBuiltinValuesPart } from "./assembler/objmodel/builtin-values.js";
import { objmodelConstructorReadPart } from "./assembler/objmodel/constructor-read.js";
import { loopCheckpointPart } from "./assembler/loop/checkpoint.js";
import { loopExitStatusPart } from "./assembler/loop/exit-status.js";
import { libcallNodePathArgsPart } from "./assembler/libcall-node/path-args.js";
import { libcallNodeCryptoZlibPart } from "./assembler/libcall-node/crypto-zlib.js";
import { outputConsolePart } from "./assembler/output/console.js";
import { fnEvalPatternsPart } from "./assembler/fn-eval/patterns.js";
import { fnEvalValuesPart } from "./assembler/fn-eval/values.js";
import { dynViewClassPart } from "./assembler/dyn/view-class.js";
import { genValuesPart } from "./assembler/gen/values.js";
import { closuresListenerIdentityPart } from "./assembler/closures/listener-identity.js";
import { libCallIslandInspectPart } from "./assembler/expr/libcall/island-inspect.js";
import { libCallDynPart } from "./assembler/expr/libcall/dyn.js";
import { libCallErrorsRegexPart } from "./assembler/expr/libcall/errors-regex.js";
import { libCallMathStringPart } from "./assembler/expr/libcall/math-string.js";
import { libCallDateBuffersProcessPart } from "./assembler/expr/libcall/date-buffers-process.js";
import { libCallPathHostPart } from "./assembler/expr/libcall/path-host.js";
import { libCallProcessPart } from "./assembler/expr/libcall/process.js";
import { libCallFsSyncPart } from "./assembler/expr/libcall/fs-sync.js";
import { libCallChildProcessPart } from "./assembler/expr/libcall/child-process.js";
import { libCallFsStatIoPart } from "./assembler/expr/libcall/fs-stat-io.js";
import { libCallOsPart } from "./assembler/expr/libcall/os.js";
import { libCallFsPromisesEventsPart } from "./assembler/expr/libcall/fs-promises-events.js";
import { jsOpValuesPart } from "./assembler/expr/jsop/values.js";
import { jsOpCallMethodPart } from "./assembler/expr/jsop/call-method.js";
import { jsOpCallsPart } from "./assembler/expr/jsop/calls.js";
import { stmtControlPart } from "./assembler/stmt/control.js";
import { stmtStoresThrowPart } from "./assembler/stmt/stores-throw.js";
import { stmtSeamsPart } from "./assembler/stmt/seams.js";
import { stmtDispatchPart } from "./assembler/stmt/dispatch.js";
import { moduleRunPart } from "./assembler/module/run.js";
import { errorsExceptionsPart } from "./assembler/errors/exceptions.js";
import { stringsValuesPart } from "./assembler/strings/values.js";
import { closuresTypesPart } from "./assembler/closures/types.js";
import { islandEngineLinkPart } from "./assembler/island/engine-link.js";
import { processEnvPerfPart } from "./assembler/process/env-perf.js";
import { unionsArmsPart } from "./assembler/unions/arms.js";
import { classesLayoutPart } from "./assembler/classes/layout.js";
import { typesMapTypePart } from "./assembler/types/map-type.js";
import { typesContainersPart } from "./assembler/types/containers.js";
import { walkFunctionPart } from "./assembler/walk/function.js";
import { walkControlPart } from "./assembler/walk/control.js";
import { walkBindingsPart } from "./assembler/walk/bindings.js";
import { walkExprEntryPart } from "./assembler/walk/expr-entry.js";
import { buildersValuesPart } from "./assembler/builders/values.js";
import { buildersAsyncPart } from "./assembler/builders/async.js";
import { buildersDynPart } from "./assembler/builders/dyn.js";
import { buildersTextPart } from "./assembler/builders/text.js";
import { buildersHostPart } from "./assembler/builders/host.js";
import { buildersNetPart } from "./assembler/builders/net.js";

export { WasmUnsupportedError } from "./unsupported.js";

/** The program's source texts while a module is emitted (emitWasmModule's
 * `sourceTexts`): what a backend-built fence reads its line from. */
let fenceSourceTexts: ReadonlyMap<string, string> | null = null;

export function emitWasmModule(mod: IrModule, sourceTexts?: ReadonlyMap<string, string>): Uint8Array {
  // The resumable lowering shares the sink: a function it declines names
  // itself in the same census the walk feeds, and on this path throws out
  // of the pass exactly like a construct the walk refuses would.
  const refuse: Refuse = (kind, loc) => {
    throw new WasmUnsupportedError(kind, loc);
  };
  fenceSourceTexts = sourceTexts ?? null;
  try {
    const asm = new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse);
    asm.run();
    return asm.finish();
  } finally {
    fenceSourceTexts = null;
    setTrapHook(null);
    clearIcStats();
    setCanonNaNFunc(null);
    setFlatCrossing(null);
    setCharsType(null);
    resetZeroTailTypes();
  }
}

/** Every distinct construct this module needs from the wasm backend, in
 * first-encountered order — the work queue behind one program. Nothing
 * throws and nothing is assembled: this answers "what would it take to
 * compile this?", not "does it compile?". */
export function surveyWasmModule(mod: IrModule): string[] {
  const seen = new Set<string>();
  const refuse: Refuse = (kind) => {
    seen.add(kind);
  };
  try {
    new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse).run();
  } finally {
    setTrapHook(null);
    clearIcStats();
    setCanonNaNFunc(null);
    setFlatCrossing(null);
    setCharsType(null);
    resetZeroTailTypes();
  }
  return [...seen];
}

/* ── the assembler: one walk, both sinks ───────────────────────────────── */

export class Assembler {
  readonly mb = new ModuleBuilder();
  readonly globalById = new Map<string, IrGlobal>();
  /** Perf unit P1: integer lowering's plan (i32.ts). */
  i32Plan: I32Plan = { locals: new Map(), globals: new Map(), guardedSteps: new Set() };
  readonly unionsById = new Map<string, IrUnionDef>();
  readonly globalWasmIndex = new Map<string, number>();
  /** Strings unit S1: a string global's FLAT SHADOW global (the local
   * flatShadow, module-wide) — minted with the global itself
   * (globalIndex), so every write site finds it. */
  readonly globalFlatShadow = new Map<string, number>();
  readonly funcIndexByName = new Map<string, number>();
  readonly funcByName = new Map<string, WFunction>();
  readonly strType: number;
  /** Strings unit S2: the concatenation-node helpers (ropes.ts). */
  readonly ropes: Ropes;
  /** Whether this module can hold a string NODE at all — a concatenation
   * node (hasStrConcat, strings unit S2) or a slice view (strViewsLive): the
   * flatten crossing, value positions and lazy shadows follow it. */
  readonly nodesLive: boolean;
  /** Unit U (SEMANTICS.md S119): the module was lowered with undefSlots —
   * every typed slot can hold its kind's undefined. */
  readonly undefSlots: boolean;

  /** GH #171 (ir/class-unions.ts): the program uses a construct only class
   * unions have, so their boxes are refined and their narrowings checked. */
  readonly classUnions: boolean;
  /** Object keys (docs/design/object-keys.md): the module has an
   * identity-keyed container, so records, vectors, user class instances,
   * dynamic objects and maps carry the identity-hash slot. */
  readonly idKeys: boolean;
  /** SEMANTICS.md S156: the representations carrying an integrity level. */
  readonly integrityLive: IntegrityLive;
  /** Array-extending interfaces: the representations carrying an extras
   * table slot (assembler/extras/live.ts). */
  readonly extrasLive: ExtrasLive;
  /** S119 (i): a value here can reach typed storage from dynamic code, so
   * a record may lack a key. A wholly typed module pays nothing. */
  readonly undefMarksLive: boolean;
  /** Strings unit S3: whether this module can build a slice view
   * (hasStrView — slices.ts). */
  readonly strViewsLive: boolean;
  readonly cursorGlobal: number;
  readonly writeFunc: number;
  /** Library mode: the module's boundary (null on an executable build). */
  readonly lib: IrWasmLib | null;
  /** Library mode: host import function indices by "module.name". */
  readonly libImports = new Map<string, number>();
  libRandomFunc: number | null = null;
  libWriteFunc: number | null = null;
  /** `tsinter.now`'s index, or null in a module that cannot arm a timer
   * (see the prescan in the constructor). */
  readonly nowFunc: number | null;
  /** Phase 2 E0/E1: the module reaches the island engine (`__island_eval`)
   * and carries it — engine.ts; the bridge is the `%isl.*` helpers. */
  readonly engineLive: boolean;
  /** `tsinter.seed`'s index, or null in a module that never reaches
   * `Math.random` (mathRandomReachable's prescan, INC-25 P1 — the exact
   * `now`/timerSurfaceReachable shape). */
  readonly seedFunc: number | null;
  /** `tsinter.wallClock`'s index, or null in a module that never reaches
   * `date.now` (dateNowReachable's prescan, INC-25 P6, D3/D6/C-1 — minted
   * right after `seedFunc` so `seed`'s own index is unchanged). */
  readonly wallClockFunc: number | null;
  /** `tsinter.hostStr`'s index, or null in a module that never reaches
   * argv, env (get/set/unset/pairs), cwd, platform, arch, execPath,
   * versions.node/openssl, or chdir's OWN error-path cwd read (INC-26 P1/
   * P3, hostStrReachable's prescan). */
  readonly hostStrFunc: number | null;
  /** `tsinter.hostNum`'s index — THROUGH P2 the SAME reach set as
   * `hostStrFunc`; INC-26 P3 breaks the alias (hostNumReachable's own
   * prescan, see its header comment). */
  readonly hostNumFunc: number | null;
  /** `tsinter.exit`'s index, or null in a module that never calls
   * `process.exit` (INC-26 P1, exitReachable's prescan). */
  readonly exitFunc: number | null;
  /** `tsinter.kill`'s index, or null in a module that never calls
   * `process.kill`/`process.killNum` (INC-26 P3, killReachable's prescan,
   * design §2.7). */
  readonly killFunc: number | null;
  /** `tsinter.chdir`'s index, or null in a module that never calls
   * `process.chdir` (INC-26 P3, chdirReachable's prescan, design §0.5 W5). */
  readonly chdirFunc: number | null;
  /** `tsinter.umask`'s index, or null in a module that never calls
   * `process.umask` (INC-26 P3, umaskReachable's prescan, design §0.5 W4). */
  readonly umaskFunc: number | null;
  /** `tsinter.fsCall`'s index, or null in a module that never calls one of
   * the 13 fs.* keys (INC-26 P4, fsCallReachable's prescan, design §2.6).
   * ONE effect-dispatcher import behind all 13 — never §2.7's kill/chdir/
   * umask shape (one key, one import each). */
  readonly fsCallFunc: number | null;
  readonly cpCallFunc: number | null;
  /** INC-28 U2: `tsinter.evPoll`'s index, or null in a module that is not
   * an EVENT MODULE (eventModuleReachable). */
  readonly evPollFunc: number | null;
  /** INC-28 U2: the module reaches cp.spawn or cp.spawnOpts — it exports
   * `_loop` instead of `_tick` (abi.ts). Computed once. */
  readonly eventModule: boolean;
  /** INC-28 U3: the module pipes a child's output (pipeModuleReachable). */
  readonly pipeModule: boolean;
  /** INC-29 U1: the module reaches node:net's host I/O (netModuleReachable):
   * an event module whose poll phase reads the net kinds (net.ts). */
  readonly netModule: boolean;
  /** The module holds a process output stream as a value (procStream):
   * the dynamic HANDLE surface carries the process-stream arms. */
  readonly procStreamModule: boolean;
  /** The module carries a bigint (moduleUsesBigint): the dynamic world
   * gets its BIGINT kind's arms. */
  readonly bigModule: boolean;
  /** The module holds a symbol (nodes.ts moduleUsesSymbol): dyn.ts boxes
   * symbols (DK.SYMBOL) and keys properties by them. */
  readonly symModule: boolean;
  /** A property key can be a symbol's reserved string here (a symbol, or
   * a well-known symbol's reserved key such as U3's Symbol.hasInstance):
   * every runtime key of a dynamic keyed read, write, `in` and delete is
   * checked against the reserved prefix (dyn.ts keyGuard). */
  readonly reservedKeysLive: boolean;
  /** INC-29 U1: the module reaches cp.spawn / cp.spawnOpts (the INC-28 U2
   * event-module condition, before net joined it). */
  readonly cpEventModule: boolean;
  /** INC-29 U1: some function sets a server's close override. */
  readonly closeOverride: boolean;
  /** INC-29 U2: the module reaches node:http (httpModuleReachable). */
  readonly httpModule: boolean;
  /** INC-29 U1: `tsinter.netCall`'s index, or null outside a net module. */
  readonly netCallFunc: number | null;
  /** INC-29 U4: the module reaches node:tls / node:https / the CA store. */
  readonly tlsModule: boolean;
  /** INC-29 U4: the module can replace the default CA set. */
  readonly caSetModule: boolean;
  /** INC-29 U4: the module reaches node:dgram. */
  readonly dgramModule: boolean;
  /** INC-29 U4: `tsinter.tlsCall`'s index, or null outside a TLS module. */
  readonly tlsCallFunc: number | null;
  /** `tsinter.random`'s index (node:crypto's randomness), or null. */
  readonly randomFunc: number | null;
  /** Unit H: `tsinter.sleep`'s index (Atomics.wait's synchronous sleep),
   * or null outside a module that reaches `atomics.wait`. */
  readonly sleepFunc: number | null;
  /** Unit G1: `tsinter.sigCall`'s index, or null in a module that reaches no
   * signal listener (hostev.ts). */
  readonly sigCallFunc: number | null;
  /** Unit G3: `tsinter.watchCall`'s index, or null in a module that never
   * reaches fs.watch (hostev.ts). */
  readonly watchCallFunc: number | null;
  /** Unit G2: `tsinter.stdinCall`'s index, or null in a module that never
   * reaches process.stdin's events or node:readline (hostev.ts). */
  readonly stdinCallFunc: number | null;
  readonly hevStdin: boolean;
  /** Units G1-G3: the module reaches a host-event surface of hostev.ts
   * (signals, fs.watch) — an event module whatever else it reaches. */
  readonly hevSignals: boolean;
  readonly hevWatch: boolean;
  /** fs/promises FileHandle: the module reaches an fh.* libCall, so its
   * closed-handle errors carry Node's `syscall` (class:sysErr), which
   * fromError and insp.error print — a FileHandle-free module keeps its
   * bytes. */
  readonly fhLive: boolean;
  readonly hevModule: boolean;
  /** #227: `tsinter.fetch`'s index, or null outside a fetch module. */
  readonly fetchCallFunc: number | null;
  /** `tsinter.tzCall`'s index (the host's local time zone, abi.ts), or null
   * in a module that reads no local time (SEMANTICS.md S113). */
  readonly tzCallFunc: number | null;
  /** #227: the module reaches the global fetch() or the AbortSignal
   * statics (fetchModuleReachable) and no other event source: it boxes
   * fetch values (fetch.ts). */
  readonly fetchModule: boolean;
  /** #227: fetch() itself is reached — an event module whose poll phase
   * reads source 6 and that imports tsinter.fetch. */
  readonly fetchEvents: boolean;
  /** #227: fetch reached beside node:net or the asynchronous spawn — the
   * fetch sites refuse (fetch:with-net-or-child). */
  readonly fetchBlocked: boolean;
  /** The exit-drain gate's static fact — see exitListenerSurfaceReachable's
   * own comment (INC-26 P1). Computed ONCE in the constructor; every drain
   * gate site reads this, never the mutable `procField`/
   * `hasExitListenerSurface()` state. */
  readonly needsExitDrain: boolean;
  /** Does the program write process.exitCode (process.setExitCode /
   * clearExitCode reached)? Static, like needsExitDrain: the quiescence
   * drain and `_status` consult the held code only then, so a program
   * that never writes it emits exactly what it did before. */
  readonly usesExitCode: boolean;
  /** process.exitCode's held state: [is a code set, the code (ToInt32)]. */
  exitCodeGlobalsField: { set: number; val: number; captured: number } | null = null;
  /** Same reasoning, for `process.onUnhandledRejection` — see
   * unhandledRejectionReachable's own comment. */
  readonly needsUnhandledRejectionDispatch: boolean;
  /** RULING P1-R3: same reasoning, for `process.onRejectionHandled` — see
   * rejectionHandledReachable's own comment. Gates `subscribe`/
   * `subscribeHandled`'s fire check, distinct from
   * `needsUnhandledRejectionDispatch` (a module can register one event
   * without the other). */
  readonly needsRejectionHandledDispatch: boolean;
  /** Board #139 (INC-26 B1, design-139-v2 §C): true iff EITHER of the two
   * listener-reachability prescans above is true — the gate for
   * emitCheckpointCore's fixed-point loop term (reportInvoked()/
   * drainPendingHandledInvoked() vs the plain report()/
   * drainPendingHandled()). A listener-free module (this field false)
   * takes emitCheckpointCore's UNCHANGED, byte-identical code path. */
  readonly needsListenerLoopTerm: boolean;
  /** Unit B: the module reaches AsyncLocalStorage (any `als.*` libCall) —
   * promise jobs and the timer/immediate/nextTick callbacks then carry
   * the AsyncContextFrame they were scheduled in (dc.ts). */
  readonly alsLive: boolean;
  /** INC-27 U5: does any reachable function reach a libCall that can MINT
   * a DOMException (the constructor and its clone, structuredClone and
   * its transfer failure, atob/btoa)? A STATIC prescan fact, for the
   * needsExitDrain reason: the arms it gates live in SHARED helpers that
   * any construct may build first — fromError's numeric `code` and
   * `cause` members, insp.error's DOMException header, the fieldSet
   * check and the dyn member write's check — so a module that can never
   * hold a DOMException keeps exactly the bytes it had before those arms
   * existed. */
  readonly domexLive: boolean;
  /** INC-27 U5: does any reachable function reach
   * `dyn.objCreateNullProto`? The same kind of STATIC prescan fact as
   * domexLive: it gates the null-prototype arms that live in SHARED
   * paths — dyn toStr's named refusal and the `.toString()` method's
   * TypeError — so a module that can never build a null-prototype object
   * keeps its bytes. node:http builds them too (an agent's `sockets` /
   * `freeSockets` / `requests` tables and `getHeaders()`, board #229), so
   * any http or https call counts. */
  readonly nullProtoLive: boolean;
  /** node:querystring: the record shapes qs.parse results have in this
   * module (empty when qs.parse is unreachable, so no other module's
   * bytes depend on the null-prototype gates). */
  readonly qsParseShapes = new Map<string, string>();
  /** Set only while qs.stringify fetches its own argument's dynFrom
   * walker (the one conversion where the prototype is unobservable). */
  qsDynFromDirect = false;
  /** Board #228: can a checked-dynamic value exist at all — does any
   * reachable IR node have the dyn type? Gates the caught-value ToString
   * arm's dyn routing, so a module with no dyn values never interns the
   * dyn types for it. */
  readonly dynValuesLive: boolean;
  /** Board #192: util.format's %o over a dyn value is reachable. */
  readonly inspHiddenLive: boolean;
  /** Board #218: the module builds an opaque container stand-in (an
   * untyped JavaScript `new Map()` / `new WeakMap()` / `new WeakSet()`,
   * dyn.ts OBJ_PROTO codes 2-4), so the OBJ_PROTO readers test codes
   * exactly. */
  readonly builtinObjLive: boolean;
  /** Unit H (SEMANTICS.md S115): the module shares a typed composite with
   * dynamic code as a live view (jsView). */
  readonly viewsLive: boolean;
  /** SEMANTICS.md S156: some view carries an integrity accessor. */
  readonly viewIntegLive: boolean;
  /** SEMANTICS.md S161: some record view carries inherited keys. */
  readonly viewInhLive: boolean;
  /** Unit A2: the module defines an island getter (jsOp defineGetter). */
  readonly accessorsLive: boolean;
  /** Unit A2: the module calls the island's `Object.create`. */
  readonly objCreateLive: boolean;
  /** Units U3 + U4 (objmodel.ts): the module reaches an object-model op. */
  readonly objModelLive: boolean;
  readonly globalBoxLive: boolean;
  /** Unit A2: the module builds an island tag call's strings array. */
  readonly tplLive: boolean;
  /** Unit F1: the module builds an island RegExp (the island's
   * `new RegExp(...)`, jsOp construct over globalGet("RegExp")). */
  readonly regexIslandLive: boolean;
  /** Unit I: a WHATWG URL crosses into a dynamic value (jsMarshal / dynFrom
   * of a URL, or of a union with a URL arm). */
  readonly urlDynLive: boolean;
  /** Unit I: a non-u8 typed array crosses into a dynamic value. */
  readonly typedDynLive: boolean;
  /** Unit I: the module reads `constructor` off a dynamic value that may
   * be a typed array or a Buffer. */
  readonly bytesCtorLive: boolean;
  /** Item 10: the program marks a Buffer or DataView on the value
   * (`bytes.mark`; bytes-mark.ts), so bytes<u8> boxing reads the mark. */
  readonly bytesMarkLive: boolean;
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
  fn!: FnState;

  constructor(
    readonly mod: WModule,
    readonly refuse: Refuse,
  ) {
    // SCRIPTC_WASM_IC_STATS=1 (ic-stats.ts): the counters, armed before
    // anything can mint the box type.
    armIcStats(this.mb);
    // The uniform artifact contract (abi.ts): every module imports write,
    // owns a memory, and exports it — even a pure-compute program. Hosts
    // stay one shape; the cost is one page and one trivial import.
    //
    // Strings are arrays of UTF-16 CODE UNITS — the register's stance
    // (SEMANTICS.md S002): length/indexing/identity are JS-exact,
    // lone surrogates survive storage, and UTF-8 exists only at the write
    // boundary (the stage helper transcodes, replacing lone surrogates
    // with U+FFFD exactly as Node's stdout write does). Storage is
    // MUTABLE because array.new_default/array.copy (the concat path)
    // require it — strings stay immutable by discipline: nothing outside
    // the concat builder may write an element.
    this.strType = this.mb.arrayType("i16", true);
    // No raw ref.cast to it from here on (codeb/gc.ts castChars).
    setCharsType(this.strType);
    // Strings unit S2: concatenation nodes (ropes.ts), and the flatten
    // crossing every code-unit reader goes through (strings.ts emitFlat).
    // A module with no concatenation can hold no node: it keeps the
    // plain-cast crossing (strings.ts, crossing unset).
    // Strings unit S3: slice views (slices.ts) — a module with no view
    // producer keeps S2's two shapes, byte-identical.
    this.strViewsLive = hasStrView(mod);
    this.ropes = new Ropes(this.mb, this.strType, () => this.concatHelper(), () => this.strTooLongHelper(), this.strViewsLive);
    this.nodesLive = this.strViewsLive || hasStrConcat(mod);
    this.undefSlots = (mod as { undefSlots?: true }).undefSlots === true;
    this.classUnions = this.undefSlots && usesClassUnions(asIrModule(mod), () => reachableFunctionNames(mod));
    // A check of a class union is sound only where no fold dropped a
    // narrowing it stands behind (lowerToIr, LowererMode.classUnionChecks).
    if (this.classUnions && (mod as { classUnionChecks?: true }).classUnionChecks !== true) {
      throw new Error("internal: a module using class unions was lowered without classUnionChecks");
    }
    resetZeroTailTypes();
    this.idKeys = moduleHasIdentityKeys(mod);
    this.integrityLive = this.undefSlots ? typedIntegrityLive(mod) : NO_INTEGRITY_LIVE;
    this.extrasLive = this.undefSlots ? extrasLiveOf(mod) : NO_EXTRAS_LIVE;
    this.undefMarksLive = this.undefSlots && moduleCanLackKey(mod as unknown as { functions: unknown });
    setFlatCrossing(this.nodesLive ? { strType: this.strType, flat: () => this.ropes.flat(), flatCast: () => this.ropes.flatCast() } : null);
    // Phase 2 E0/E1: a module that reaches the island engine carries it
    // (engine.ts), and the engine's code owns memory 0 — so the decision
    // is made HERE, before any instruction is built, and moves every
    // memory instruction of ours to memory 1. Every other module is
    // byte-identical to a build without engine support.
    this.engineLive = libCallWhere(mod, (fn) => fn === "island.eval");
    if (this.engineLive) this.mb.reserveEngineMemory();
    // ── begin INC-26 host-import block (the ONE prescan-guarded importFunc site; wasm-host-fs-p5 (f) anchors here) ──
    // Library mode (docs/design/wasm-library-mode.md §2.6): the closed
    // import world. The host imports the program reaches come first (imports
    // occupy the front of the function index space), then `write` becomes
    // a function of the module's own (its bytes are the failure text, never
    // output), and any other `tsinter` import the program would need is the
    // named refusal library:import:<name>.
    setTrapHook(null);
    setCanonNaNFunc(null);
    this.lib = (mod as { wasmLib?: IrWasmLib }).wasmLib ?? null;
    if (this.lib !== null) {
      const lib = this.lib;
      const reached = hostCallsReachable(mod);
      const randomReached = mathRandomReachable(mod);
      for (const imp of lib.imports) {
        const key = `${imp.module}.${imp.name}`;
        const isRandom = imp.role === "random" && randomReached;
        const isReport = lib.report !== null && lib.report.module === imp.module && lib.report.name === imp.name;
        if (!reached.has(key) && !isRandom && !isReport) continue;
        const params: ValType[] = [];
        for (const c of imp.params) params.push(...wasmLibValTypes(c));
        const idx = this.mb.importFunc(imp.module, imp.name, this.mb.funcType(params, imp.result === null ? [] : wasmLibValTypes(imp.result)));
        this.libImports.set(key, idx);
        if (imp.role === "random") this.libRandomFunc = idx;
      }
      const libWrite = this.mb.declareFunc(this.mb.funcType([I32, I32, I32], []), "%lib.write");
      this.libWriteFunc = libWrite;
      this.libInit();
      const realImport = this.mb.importFunc.bind(this.mb);
      this.mb.importFunc = (module: string, name: string, type: number): number => {
        if (module === IMPORT_MODULE && name === IMPORT_WRITE) return libWrite;
        if (module === IMPORT_MODULE) {
          this.refuse(`library:import:${name}`);
          return libWrite;
        }
        return realImport(module, name, type);
      };
    }
    this.writeFunc = this.mb.importFunc(
      IMPORT_MODULE,
      IMPORT_WRITE,
      this.mb.funcType([I32, I32, I32], []),
    );
    // The timer runtime's clock (abi.ts). Imports occupy the FRONT of the
    // function index space, so this decision cannot wait for the walk to
    // discover a `timers.*` libCall — it is made by prescanning the
    // REACHABLE functions the same generic way reachability itself is
    // found. Over-approximating costs one unused import in a module that
    // then refuses anyway; under-approximating would be an emitter bug,
    // and the runtime says so by name if it ever happens.
    // INC-25 P6 (D3/abi.ts's own text): `perf.now` reads the SAME clock
    // timers do, so it widens `now`'s minting condition rather than
    // getting a clock of its own — `timers.*` (prefix) OR `perf.now`
    // (exact), the same over-approximation stance as before.
    // INC-29 U1: a net module's `_loop` is built from the timer runtime,
    // which reads `now`, whether or not the program arms a timer itself.
    const netMod = netModuleReachable(mod);
    // Units G1-G3: a host-event module's `_loop` reads `now` too.
    const hevSignals = libCallWhere(mod, (fn) => fn === "process.onSignal" || fn === "process.offSignal");
    const hevWatch = libCallWhere(mod, (fn) => fn === "fs.watch" || fn === "fs.watchCb" || fn === "watcher.close");
    const hevStdin = libCallWhere(mod, (fn) => fn === "stdin.onData" || fn === "stdin.onEnd" || fn === "stdin.onError" || fn === "stdin.nextChunk" || fn.startsWith("rl."));
    const hevMod = hevSignals || hevWatch || hevStdin;
    this.hevSignals = hevSignals;
    this.hevWatch = hevWatch;
    this.fhLive = libCallWhere(mod, (fn) => fn.startsWith("fh."));
    this.hevStdin = hevStdin;
    this.hevModule = hevMod;
    // #227: a fetch module's `_loop` reads `now` too.
    const fetchReach = fetchModuleReachable(mod);
    const fetchReached = fetchReach !== "none";
    const fetchMod = fetchReached && !netMod && !eventModuleReachable(mod);
    const fetchCalled = fetchMod && fetchReach === "fetch";
    this.nowFunc =
      timerSurfaceReachable(mod) || perfNowReachable(mod) || netMod || hevMod || fetchMod || this.engineLive
        ? this.mb.importFunc(IMPORT_MODULE, IMPORT_NOW, this.mb.funcType([], [F64]))
        : null;
    // `seed`'s twin decision (INC-25 P1, abi.ts §8.1): present only in
    // modules that reach Math.random, minted by the same front-of-the-
    // function-index-space prescan `now` uses.
    this.seedFunc = (mathRandomReachable(mod) && this.lib === null) || this.engineLive
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_SEED, this.mb.funcType([], [I64]))
      : null;
    // `wallClock`'s decision (INC-25 P6, D3/D6, C-1): present only in
    // modules that reach `date.now` — minted RIGHT AFTER `seedFunc` so
    // `seed`'s own index position is unchanged by this pass.
    // INC-29 U2: an http module reads it too (a response's Date header).
    // Phase 2 E0: the island engine reads both clocks (its WASI
    // clock_time_get shim: Date.now and performance.now inside an eval).
    this.wallClockFunc = dateNowReachable(mod) || httpModuleReachable(mod) || this.engineLive
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_WALL_CLOCK, this.mb.funcType([], [F64]))
      : null;
    // `hostStr`/`hostNum`'s decision (INC-26 P1, D2): present only in
    // modules that reach argv, env, cwd or platform, minted right after
    // `wallClockFunc` so nothing before it moves.
    this.hostStrFunc = hostStrReachable(mod)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_HOST_STR, this.mb.funcType([I32, I32, I32, I32], [I32]))
      : null;
    // SEMANTICS.md S118: a module that receives a host-OS signal or errno
    // number (kill, child processes, net, signals, stdin) names it through
    // hostNum kinds 16/17 (ostables.ts), so it imports hostNum as well.
    this.hostNumFunc =
      hostNumReachable(mod) || killReachable(mod) || cpCallReachable(mod) || eventModuleReachable(mod) || netMod || httpModuleReachable(mod) || hevSignals || hevStdin
        ? this.mb.importFunc(IMPORT_MODULE, IMPORT_HOST_NUM, this.mb.funcType([I32, I32], [F64]))
        : null;
    // `exit`'s decision (INC-26 P1, D3): present only in modules that call
    // `process.exit`, minted right after `hostNumFunc`.
    // A module that writes process.exitCode needs it too: an uncaught
    // error then exits with the held code (reportUncaughtHelper).
    this.exitFunc = exitReachable(mod) || libCallWhere(mod, (fn) => fn === "process.setExitCode" || fn === "process.clearExitCode")
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_EXIT, this.mb.funcType([I32], []))
      : null;
    // `kill`/`chdir`/`umask`'s decisions (INC-26 P3, design §2.7/§0.5):
    // three NEW conditional imports, each minted right after `exitFunc` so
    // nothing before it moves. Each carries its OWN errno enumeration
    // (§3B/§0.5) — never §6.3's fs table (a later pass, not yet built) and
    // never each other's.
    this.killFunc = killReachable(mod)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_KILL, this.mb.funcType([I32, I32], [I32]))
      : null;
    this.chdirFunc = chdirReachable(mod)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_CHDIR, this.mb.funcType([I32, I32], [I32]))
      : null;
    this.umaskFunc = umaskReachable(mod)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_UMASK, this.mb.funcType([I32, I32], [I32]))
      : null;
    // `fsCall`'s decision (INC-26 P4, design §2.6): ONE effect-dispatcher
    // import behind THIRTEEN keys, minted right after `umaskFunc` so
    // nothing before it moves. Signature: (op, aPtr, aLen, bPtr, bLen, x,
    // y) -> status (i32); never throws (§6.1) — a THIRD, separate errno
    // enumeration from kill's and chdir's (§6.3).
    this.fsCallFunc = fsCallReachable(mod)
      ? this.mb.importFunc(
          IMPORT_MODULE,
          IMPORT_FS_CALL,
          this.mb.funcType([I32, I32, I32, I32, I32, I32, I32], [I32]),
        )
      : null;
    // `cpCall`'s decision (INC-28 U1, abi.ts): ONE op-dispatched import
    // behind the five child_process keys, minted right after `fsCallFunc`
    // so nothing before it moves. Signature: (op, ptr, len, h, which) ->
    // i32; the host holds each finished child's result behind a handle.
    this.cpCallFunc = cpCallReachable(mod)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_CP_CALL, this.mb.funcType([I32, I32, I32, I32, I32], [I32]))
      : null;
    // `evPoll`'s decision (INC-28 U2, abi.ts): the host's event queue, in
    // event modules only, minted LAST so no earlier import index moves.
    this.cpEventModule = eventModuleReachable(mod);
    this.netModule = netMod;
    this.procStreamModule = procStreamReachable(mod);
    this.bigModule = moduleUsesBigint(asIrModule(mod));
    this.symModule = moduleUsesSymbol(asIrModule(mod));
    this.reservedKeysLive = this.symModule || irHasReservedKeyLit(mod);
    this.closeOverride = closeOverrideReachable(mod);
    this.httpModule = httpModuleReachable(mod);
    // INC-29 U1: a net module is an event module too; units G1-G3: so is a
    // host-event module; #227: so is a module that calls fetch().
    this.fetchModule = fetchMod;
    this.fetchEvents = fetchCalled;
    this.fetchBlocked = fetchReached && !fetchMod;
    this.eventModule = this.cpEventModule || netMod || hevMod || fetchCalled;
    this.pipeModule = pipeModuleReachable(mod);
    this.evPollFunc = this.eventModule
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_EV_POLL, this.mb.funcType([I32, I32], [I32]))
      : null;
    // `netCall`'s decision (INC-29 U1, abi.ts): ONE op-dispatched import for
    // node:net's OS-level operations, minted after evPoll so no earlier
    // import index moves.
    this.netCallFunc = netMod
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_NET_CALL, this.mb.funcType([I32, I32, I32, I32, I32], [I32]))
      : null;
    // `tlsCall`'s decision (INC-29 U4, abi.ts): the host's TLS engine, in
    // modules that reach node:tls, node:https or the CA store, minted after
    // netCall so no earlier import index moves.
    this.tlsModule = libCallWhere(mod, isTlsKey);
    this.caSetModule = libCallWhere(mod, (fn) => fn === "tlsca.set");
    this.dgramModule = libCallWhere(mod, (fn) => fn.startsWith("dgram."));
    this.tlsCallFunc = libCallWhere(mod, tlsHostKey)
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_TLS_CALL, this.mb.funcType([I32, I32, I32, I32, I32], [I32]))
      : null;
    // `random`'s decision: node:crypto's entropy read, in modules that
    // reach randomUUID / randomBytes, minted after tlsCall so no earlier
    // import index moves. Phase 2 E2: the island engine reads it too (the
    // shared web prelude's crypto.getRandomValues / randomUUID).
    this.randomFunc = libCallWhere(mod, isCryptoRandomKey) || this.engineLive
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_RANDOM, this.mb.funcType([I32, I32], []))
      : null;
    // `sleep`'s decision (unit H, abi.ts): Atomics.wait's synchronous
    // sleep, in modules that reach `atomics.wait`, minted after random so
    // no earlier import index moves.
    this.sleepFunc = libCallWhere(mod, (fn) => fn === "atomics.wait")
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_SLEEP, this.mb.funcType([F64], []))
      : null;
    // `sigCall`'s decision (unit G1, abi.ts): signal subscriptions, in
    // modules that reach a signal listener, minted after sleep so no
    // earlier import index moves.
    this.sigCallFunc = hevSignals
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_SIG_CALL, this.mb.funcType([I32, I32], [I32]))
      : null;
    // `watchCall`'s decision (unit G3, abi.ts): file-system event watches,
    // in modules that reach fs.watch, minted after sigCall so no earlier
    // import index moves.
    this.watchCallFunc = hevWatch
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_WATCH_CALL, this.mb.funcType([I32, I32, I32, I32], [I32]))
      : null;
    // `stdinCall`'s decision (unit G2, abi.ts): reads of fd 0, in modules
    // that reach process.stdin's events or node:readline, minted after
    // watchCall so no earlier import index moves.
    this.stdinCallFunc = hevStdin
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_STDIN_CALL, this.mb.funcType([I32], [I32]))
      : null;
    // `fetch`'s decision (#227, abi.ts): the host's fetch, in fetch modules
    // only, minted LAST so no earlier import index moves.
    this.fetchCallFunc = fetchCalled
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_FETCH, this.mb.funcType([I32, I32, I32, I32, I32], [I32]))
      : null;
    // `tzCall`'s decision (SEMANTICS.md S113, abi.ts): the host's local
    // time zone, in modules that parse a date string that may be an
    // offset-less date-time (local time) — a parse of a string literal that
    // carries its zone, or has no time, never asks — minted after fetch so
    // no earlier import index moves.
    this.tzCallFunc = this.engineLive || libCallWhere(mod, (fn, args) => (fn === "date.parseGetTime" && !zoneFreeDateLiteral(args[0])) || fn === "date.tzOffsetMin")
      ? this.mb.importFunc(IMPORT_MODULE, IMPORT_TZ_CALL, this.mb.funcType([I32, F64, I32, I32], [F64]))
      : null;
    // ── end INC-26 host-import block ──
    // The exit-drain gate's STATIC fact (see exitListenerSurfaceReachable's
    // own comment on why this must not be a runtime flag): true iff
    // process.exit/onExit/offExit is reached anywhere in the module.
    this.needsExitDrain = this.exitFunc !== null || exitListenerSurfaceReachable(mod);
    this.usesExitCode = libCallWhere(mod, (fn) => fn === "process.setExitCode" || fn === "process.clearExitCode");
    this.needsUnhandledRejectionDispatch = unhandledRejectionReachable(mod);
    this.needsRejectionHandledDispatch = rejectionHandledReachable(mod);
    this.needsListenerLoopTerm = this.needsUnhandledRejectionDispatch || this.needsRejectionHandledDispatch;
    this.alsLive = libCallWhere(mod, (fn) => fn.startsWith("als."));
    this.domexLive = this.libCallReachable(mod, [
      "error.newDom",
      "error.domClone",
      "dyn.structuredClone",
      "dyn.cloneTransferFail",
      "str.atob",
      "str.btoa",
    ]) || this.fetchModule;
    // Unit A2: the island's `Object.create(...)` (jsOp callMethod over
    // globalGet("Object")) can build a null-prototype object or a linked
    // one; both readers' refusals are installed only where it appears.
    this.objModelLive = (mod as { objModel?: true }).objModel === true || this.irNodeReachable(mod, (rec) => isObjModelNode(rec));
    // Units U3 + U4 (review): globalThis taken as a dynamic value — every
    // reflection helper stops on its box (dyn.globalReflectGuard).
    this.globalBoxLive = this.objModelLive && this.irNodeReachable(mod, (rec) => {
      if (rec["kind"] !== "libCall" || rec["fn"] !== "om.builtinValue") return false;
      const a = (rec["args"] as { kind?: string; value?: unknown }[] | undefined)?.[0];
      return a?.kind === "strLit" && a.value === "globalThis";
    });
    this.objCreateLive = this.objModelLive || this.irNodeReachable(mod, (rec) => isIslandObjectCreate(rec));
    this.nullProtoLive =
      this.objCreateLive ||
      this.irNodeReachable(
        mod,
        (rec) =>
          rec["kind"] === "libCall" &&
          typeof rec["fn"] === "string" &&
          (rec["fn"] === "dyn.objCreateNullProto" || rec["fn"].startsWith("http.") || rec["fn"].startsWith("https.")),
      );
    this.accessorsLive = this.objModelLive || this.irNodeReachable(mod, (rec) => rec["kind"] === "jsOp" && rec["op"] === "defineGetter");
    this.tplLive = this.irNodeReachable(mod, (rec) => (rec["kind"] === "jsOp" && rec["op"] === "tplStrings") || rec["kind"] === "tplStringsDyn");
    {
      const unionHasUrl = (id: string): boolean => (mod.unions ?? []).some((u) => u.id === id && u.arms.some((arm) => arm.kind === "url"));
      const unionHasBytes = (id: string): boolean => (mod.unions ?? []).some((u) => u.id === id && u.arms.some((arm) => arm.kind === "bytes"));
      const crossing = (pred: (t: IrType) => boolean) => (rec: Record<string, unknown>): boolean => {
        if (rec["kind"] !== "jsMarshal" && rec["kind"] !== "dynFrom") return false;
        const t = (rec["value"] as { type?: IrType } | undefined)?.type;
        return t !== undefined && pred(t);
      };
      // A crossing whose type carries a non-u8 typed array anywhere (a
      // record field, a union arm, a boxed function's parameter or
      // result), either way (dyn-typed.ts).
      const carriers = typedCarrierIds(mod.records ?? [], mod.unions ?? []);
      // (Item 10, PR 2: or a 32-bit constructor read as a value, whose
      // `new` makes one; dyn-typed-ctor.ts.)
      this.typedDynLive = this.irNodeReachable(mod, (rec) => isTypedCrossing(rec, carriers) || isTypedCtorValue(rec, true));
      this.bytesMarkLive = this.irNodeReachable(mod, (rec) => rec["kind"] === "libCall" && rec["fn"] === "bytes.mark");
      if (this.bytesMarkLive) this.bytesB.openForMarks();
      // GH #382: where dynamic code can freeze, seal or preventExtensions
      // a value, a typed array it holds can lose its extensibility, which
      // $bytes then records (dyn-typed-integrity.ts); so it does where
      // typed code can and something reads it (SEMANTICS.md S156,
      // assembler/integrity/typed-containers.ts).
      if (this.bytesLevelLive(mod)) this.bytesB.withIntegrityLevel();
      this.bytesCtorLive =
        this.irNodeReachable(mod, (rec) => isTypedCtorValue(rec, false) || isTypedNewFromDyn(rec)) ||
        this.irNodeReachable(
          mod,
          (rec) =>
            (rec["kind"] === "jsOp" &&
              (rec["op"] === "getProp" || rec["op"] === "callMethod" || rec["op"] === "optCallMethod") &&
              rec["name"] === "constructor") ||
            (rec["kind"] === "dynInvoke" && rec["method"] === "constructor") ||
            // GH #135: a checked-dynamic `x.constructor` read.
            (rec["kind"] === "dynKeyGet" &&
              (rec["key"] as { kind?: string; value?: unknown } | undefined)?.kind === "strLit" &&
              (rec["key"] as { value?: unknown }).value === "constructor"),
        ) &&
        this.irNodeReachable(mod, crossing((t) => t.kind === "bytes" || (t.kind === "union" && unionHasBytes(t.unionId))));
      this.urlDynLive = this.irNodeReachable(mod, (rec) => {
        if (rec["kind"] !== "jsMarshal" && rec["kind"] !== "dynFrom") return false;
        const t = (rec["value"] as { type?: IrType } | undefined)?.type;
        return t !== undefined && (t.kind === "url" || (t.kind === "union" && unionHasUrl(t.unionId)));
      });
    }
    this.regexIslandLive = this.irNodeReachable(mod, (rec) => {
      // A typed RegExp shared into dynamic code (jsvalLiftExpr's regex arm).
      if (rec["kind"] === "jsMarshal" && (rec["value"] as { type?: IrType } | undefined)?.type?.kind === "regex") return true;
      if (rec["kind"] !== "jsOp" || rec["op"] !== "construct") return false;
      const callee = (rec["args"] as Record<string, unknown>[] | undefined)?.[0];
      return callee?.["kind"] === "jsOp" && callee["op"] === "globalGet" && callee["name"] === "RegExp";
    });
    this.inspHiddenLive = this.libCallReachable(mod, ["insp.dynHidden"]);
    this.irNodeReachable(mod, (rec) => {
      if (rec["kind"] === "libCall" && rec["fn"] === "qs.parse") {
        const t = rec["type"] as IrType;
        if (t.kind === "record") this.qsParseShapes.set(t.shapeId, "qs.parse");
      }
      // fs/promises FileHandle: read/write resolve to Node's
      // `{ __proto__: null, bytesRead | bytesWritten, buffer }`, under the
      // same null-prototype gates (lower-filehandle.ts).
      if (rec["kind"] === "libCall" && (rec["fn"] === "fh.read" || rec["fn"] === "fh.write" || rec["fn"] === "fh.writeStr")) {
        const t = rec["type"] as IrType;
        if (t.kind === "promise" && t.inner.kind === "record") this.qsParseShapes.set(t.inner.shapeId, rec["fn"] === "fh.read" ? "fh.read" : "fh.write");
      }
      return false;
    });
    this.dynValuesLive = this.irNodeReachable(mod, (rec) => {
      const t = rec["type"];
      return t !== null && typeof t === "object" && (t as Record<string, unknown>)["kind"] === "dyn";
    });
    this.builtinObjLive = this.irNodeReachable(mod, (rec) => rec["kind"] === "dynObjLit" && rec["builtin"] !== undefined);
    this.viewsLive = this.irNodeReachable(mod, (rec) => rec["kind"] === "jsView");
    this.viewIntegLive = this.irNodeReachable(mod, (rec) => rec["kind"] === "jsView" && rec["integ"] !== undefined);
    this.viewInhLive = this.irNodeReachable(mod, (rec) => rec["kind"] === "jsView" && rec["inherited"] !== undefined);
    // INC-26 P3 (brief-p3-v2.md §3D, rev-26 CP1 pre-read D-3/E-1): force
    // `this.nextTick` (the GETTER, interning the queue NOW) in any module
    // that reaches `process.emitWarning`, BEFORE any function body is
    // walked and therefore before any checkpoint can be emitted —
    // `emitWarningReachable`'s own header explains the hazard this closes
    // (board #139's mechanism). Safe this early: `NextTickBuilder`'s own
    // constructor (nexttick.ts) is pure field assignment over three LAZY
    // closures (voidClos/excKind/reportUncaught — none evaluated here),
    // so eagerly touching the getter changes the emitted module ONLY
    // through `hasTicks` becoming true where it would otherwise start
    // false — nothing else moves (rev-26 CP1 pre-read E-1).
    //
    // INC-26 B1 (board #139) tried widening this to three more triggers —
    // `unhandledRejectionReachable`/`rejectionHandledReachable`/a direct
    // `process.nextTick` scan — on the theory that ordinary user-function
    // walk order could cause the same lateness for those paths too.
    // WITHDRAWN: `emitFirstCheckpoint` and `tick()` (timers.ts) are each
    // requested from exactly one call site, both strictly AFTER the whole
    // module's function-walk loop completes, so `hasTicks` is already
    // final for ordinary walked code — timer-ful module or not — before
    // any checkpoint is ever built; the widening's target was
    // unreachable. Proof: rev-27's
    // inc26-work/inc26/rev27/findings-rev27-r139g-b1.txt, corroborated by
    // this pass's own R139-g measurement (wasm-host-boards-b1.test.ts —
    // green with and without this trigger).
    if (emitWarningReachable(mod)) {
      void this.nextTick;
    }
    this.mb.ensureMemory(1);
    this.cursorGlobal = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0 (library mode: above the error buffer)
      w.sleb(this.lib !== null ? LIB_STAGE_BASE : 0);
    });
    if (this.engineLive) this.attachIslandEngine();
    for (const g of mod.globals ?? []) this.globalById.set(g.id, g);
    if (!NO_I32) this.i32Plan = planI32(asIrModule(mod));
    if (process.env["SCRIPTC_WASM_P1_DEBUG"] === "1") {
      for (const [fn, m] of this.i32Plan.locals) for (const [id, r] of m) process.stderr.write(`i32 ${fn} ${id} [${r.lo}, ${r.hi}]\n`);
      for (const [id, r] of this.i32Plan.globals) process.stderr.write(`i32 global ${id} [${r.lo}, ${r.hi}]\n`);
    }
    for (const r of mod.records ?? []) this.recordShapes.set(r.id, r);
    for (const u of mod.unions ?? []) this.unionsById.set(u.id, u);
    // The native backends' may-throw analysis is a pure function of the
    // IR — reused verbatim to place the pending-exception checks. It runs
    // on the LOWERED module and walks it generically, so the `%async.*`
    // kinds recurse through it like any node it has no case for.
    const mt = computeMayThrow(asIrModule(spawnSyncMayThrowView(mod)));
    this.mayThrow = mt.fns;
    this.mayThrowIndirect = mt.indirect;
    // GH #133: the functions whose own body reads the ambient receiver
    // (`this` in a plain JavaScript function, libCall dyn.this). A direct
    // call of one is a plain call — `this` undefined — so it brackets the
    // ambient stack with undefined; otherwise it would read the receiver
    // of whatever method or element call is running around it.
    // An async body's start (the resume kick, keepThis) forwards the
    // ambient receiver to the body: its wrapper reads it as surely as the
    // body would, so a plain call of the wrapper brackets undefined. Kicks
    // count only once some function reads the receiver at all, so a
    // program that never reads `this` emits no brackets (byte-identical).
    const readsThis = (n: unknown, kicks: boolean): boolean => {
      if (Array.isArray(n)) return n.some((x) => readsThis(x, kicks));
      if (n === null || typeof n !== "object") return false;
      const r = n as Record<string, unknown>;
      if (r["kind"] === "libCall" && r["fn"] === "dyn.this") return true;
      if (kicks && (r["kind"] === "callValue" || r["kind"] === "call") && r["keepThis"] === true) return true;
      for (const k in r) if (k !== "loc" && k !== "type" && readsThis(r[k], kicks)) return true;
      return false;
    };
    for (const fn of mod.functions) if (readsThis(fn.body, false)) this.thisReaders.add(fn.name);
    if (this.thisReaders.size > 0) {
      for (const fn of mod.functions) if (readsThis(fn.body, true)) this.thisReaders.add(fn.name);
    }
    for (const cls of mod.classes ?? []) {
      for (const m of cls.methods ?? []) {
        if (this.mayThrow.has(`%${cls.name}.${m}`)) this.mayThrowMethods.add(m);
      }
    }
    // Top-level await: the lowering turned the entry into a spawn wrapper,
    // so its promise-typed return IS the "this program has a module
    // evaluation promise" flag (an entry the pass declined stays void and
    // refuses at its own gate). Read here so the checkpoint — which the
    // timer runtime may build before `_start` — and `_start` itself always
    // agree about whether the root global exists.
    this.asyncEntry =
      mod.functions.find((fn) => fn.name === mod.entry)?.returnType.kind === "promise";
  }

  readonly mayThrow: Set<string>;
  readonly mayThrowIndirect: boolean;
  readonly thisReaders = new Set<string>();
  /** Method names with at least one may-throw implementation — a virtual
   * dispatch cannot name its callee, so the pending check keys on the
   * METHOD (the native lanes' mayThrowMethods, ported). */
  readonly mayThrowMethods = new Set<string>();
  readonly asyncEntry: boolean;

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

  errDataPresMemo: readonly number[] | null = null;
  errProtoMemo: Map<number, readonly string[]> | null = null;

  errNamePresMemo: readonly number[] | null = null;

  errProtoDeclaresFn: number | null = null;
  errExactKindFn: number | null = null;

  readonly undefThunks = new Map<string, number>();

  readonly pathArgsCheck = new Map<boolean, number>();

  undefIndexThrowFunc: number | null = null;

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
   * order, but its BODY is not known until every `.listeners()`/
   * `.rawListeners()` call site has run (each may grow the cascade). Its
   * `setBody` therefore happens ONCE, in `finalizeListenerUnwrap`,
   * called from `Assembler.run()` immediately after the main per-
   * function walk loop — by construction every reachable function has
   * been walked by then, so the accumulated base list is complete. A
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
   * captures nothing else, but the general form costs nothing).
   * Consumed once by `finalizeListenerUnwrap`. Order is provably
   * irrelevant (see this section's own DISJOINTNESS note); kept as
   * first-encountered purely so the generated cascade is deterministic
   * across otherwise-identical compiles. */
  readonly universalUnwrapBases: { base: number; field: number; unbox: number | null }[] = [];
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
  universalUnwrapFinalized = false;
  listenerUnwrapSigField: number | null = null;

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
  readonly recordKeySetFns = new Map<string, number>();

  /* ── the resumable lowering's runtime ───────────────────────────────────
   *
   * One promise struct, one waiter queue, one rejection ledger
   * (promises.ts) — plus the empty OPEN struct every frame shape subtypes,
   * which is what gives every `%<fn>.resume` the same wasm signature and
   * so lets the queue be typed at all. Both are interned on first use, so
   * a module with no promise surface emits neither. */

  frameBaseField: number | null = null;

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

  dynCoerceIdx: number | null = null;

  dynToNumberIdx: number | null = null;

  dynToPrimNumIdx: number | null = null;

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

  /* ── expressions ────────────────────────────────────────────────────── */

  walkExprValue(e: WExpr): void {
    if (this.undefSlots) this.emitMarkedRecvCheck(e);
    const code = this.fn.code;
    switch (e.kind) {
      case "boolLit":
      case "numLit":
      case "strLit":
      case "varRef":
      case "call":
      case "closure":
      case "callValue":
      case "selfRef":
      case "bin":
      case "unary":
      case "incDec":
      case "assignExpr":
      case "toBool":
      case "logical":
      case "ternary":
      case "seqExpr":
        this.walkExprCore(e);
        return;

      case "strEq":
      case "strCmp":
      case "strConcat":
      case "arrayLit":
      case "arrayNewLen":
      case "arrayGet":
      case "arrIntrinsic":
      case "mapNew":
      case "mapIntrinsic":
      case "setNew":
      case "setIntrinsic":
      case "recordLit":
      case "recordGet":
      case "recordKeyGet":
      case "recordOrder":
      case "recordOvfKeys":
        this.walkExprCollections(e);
        return;

      case "toString":
      case "unionWrap":
      case "unionNarrow":
      case "unionIsTag":
      case "unionEq":
      case "unionDisc":
      case "unionKeyGet":
        this.walkExprUnions(e);
        return;

      case "nullish":
      case "orDefault":
      case "%async.mint":
      case "%wasm.scratch":
      case "%async.frameCast":
      case "%async.settled":
      case "%async.settledUnion":
      case "newPromise":
      case "promiseWithResolvers":
      case "optChain":
      case "chainRecv":
      case "intrinsic":
        this.walkExprChainsAsync(e);
        return;

      /* The broad libCall namespace names its member: "expr:libCall" would
       * collapse the entire runtime surface into one histogram bucket, and
       * that bucket would top the queue forever while saying nothing about
       * what to implement; the member name IS the work item. */
      case "libCall":
        if (this.walkLibCallIslandInspect(e, code) !== false) return;
        if (this.walkLibCallDyn(e, code) !== false) return;
        if (this.walkLibCallErrorsRegex(e, code) !== false) return;
        if (this.walkLibCallMathString(e, code) !== false) return;
        if (this.walkLibCallDateBuffersProcess(e, code) !== false) return;
        if (this.walkLibCallPathHost(e, code) !== false) return;
        if (this.walkLibCallProcess(e, code) !== false) return;
        if (this.walkLibCallFsSync(e, code) !== false) return;
        if (this.walkLibCallChildProcess(e, code) !== false) return;
        if (this.walkLibCallFsStatIo(e, code) !== false) return;
        if (this.walkLibCallOs(e, code) !== false) return;
        if (this.walkLibCallFsPromisesEvents(e, code) !== false) return;
        this.refuse(`libCall:${e.fn}`, e.loc);
        code.unreachable();
        return;

      case "strIntrinsic":
      case "caughtTest":
      case "caughtNarrow":
      case "caughtCheck":
      case "dynFrom":
      case "dynCheck":
        this.walkExprCaughtBoundary(e);
        return;

      case "dynKeyGet":
      case "dynHasKey":
      case "dynScalarEq":
      case "dynDestrCheck":
      case "dynIterN":
      case "dynArrLit":
      case "dynObjLit":
      case "dynCall":
        this.walkExprDynOps(e);
        return;

      // SEMANTICS.md S156 (assembler/integrity/typed-integrity.ts).
      case "typedIntegrity":
        return this.emitTypedIntegrity(e);
      case "typedLevel":
        return this.emitTypedLevel(e);
      case "typedDefined":
        return this.emitTypedDefined(e);
      // SEMANTICS.md S161: a prototype literal's slot (same part).
      case "recordProto":
        return this.emitRecordProto(e);
      case "arrExtras":
        return this.emitArrExtras(e);
      case "dynInvoke":
      case "caughtToDyn":
      case "dynTest":
      case "fieldGet":
      case "upcast":
      case "downcast":
      case "arityWiden":
      case "fieldIncDec":
        this.walkExprDynFields(e);
        return;

      case "new":
      case "instanceOf":
      case "classRef":
      case "newValue":
      case "instanceOfValue":
      case "virtualCall":
      case "jsonStringify":
        this.walkExprClasses(e);
        return;

      case "bytesNew":
      case "bytesIntrinsic":
        this.walkExprBytes(e);
        return;

      case "%gen.sent":
      case "%gen.retPark":
      case "%gen.excIsGenret":
      case "%gen.new":
      case "genResume":
      case "regexLit":
      case "regexIntrinsic":
        this.walkExprGeneratorsRegex(e);
        return;

      case "tplStringsDyn":
      case "templateStrings":
      case "unitLit":
      case "yieldExpr":
      case "awaitExpr":
      case "awaitUnionExpr":
      case "promiseVoidWiden":
      case "jsBridgePromise":
      case "dynFromJsval":
      case "jsMarshal":
        this.walkExprTemplatesMarshal(e);
        return;

      /* An operation on island values (jsval ≡ dyn, increment 21): the
       * closed 37-op surface (nodes.ts:4897–4963), routed to the EXISTING
       * dyn runtime for the NO-COERCION ops only (stage A scope) —
       * everything else refuses NAMED under the stable "expr:jsOp"
       * census bucket (the outer kind, not the op), exactly as the
       * blanket refusal this replaces did. Exhaustive over IrJsOp: a
       * missing arm is a compile error, not a silent fallthrough. */
      case "jsOp": {
        const op = e.op;
        switch (op) {
          case "truthy":
          case "typeof":
          case "toStr":
          case "getProp":
          case "setProp":
          case "getIdx":
          case "setIdx":
          case "objLit":
          case "arrLit":
          case "undefLit":
          case "nullLit":
          case "add":
          case "sub":
          case "mul":
          case "div":
          case "mod":
          case "pow":
          case "neg":
          case "plus":
          case "lt":
          case "le":
          case "gt":
          case "ge":
          case "eq":
          case "neq":
          case "instanceOf":
          case "not":
          case "iterNew":
          case "optCallMethod":
            this.walkJsOpValues(e);
            return;

          case "callMethod":
            this.walkJsOpCallMethod(e);
            return;

          case "callFn":
          case "construct":
          case "callSpread":
          case "objSpread":
          case "defineGetter":
          case "tplStrings":
          case "globalGet":
            this.walkJsOpCalls(e);
            return;
          default: {
            const rest: never = op;
            throw new Error(`jsOp: unhandled op "${rest}"`);
          }
        }
      }

      case "jsExit":
      case "jsView":
      case "jsFits":
      case "jsUnview":
      case "jsViewOfClass":
      case "slotUndef":
      case "isUndef":
      case "arrHasUndef":
      case "hostCall":
        this.walkExprJsExitUndef(e);
        return;

      default: {
        const rest: never = e;
        this.refuse(`expr:${(rest as WExpr).kind}`, (rest as WExpr).loc);
        code.unreachable();
      }
    }
  }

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

  readonly i32Lookup = (id: string): Range | null => this.fn.i32Locals.get(id) ?? this.i32Plan.globals.get(id) ?? null;

  arraySortField: ArraySort | null = null;

  readonly sortInstances = new Map<string, SortInstance>();
  readonly sortClassifiers = new Map<string, number>();

  holesMadeField: number | null = null;
  readonly undefFlags = new Map<string, number>();
  fieldAbsentFunc: number | null = null;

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
  ctorPlaceholderFns = new Map<string, number>();

  /** ` at <file>:<line>` for a fence's code tag, the form the frontend's
   * located fences carry (lowerer.ts locateRuntimeFences), from the
   * frontend's source texts (emitWasmModule's `sourceTexts`); "" without
   * them. */
  fenceSiteTag(loc: SrcLoc | undefined): string {
    if (loc === undefined) return "";
    const text = fenceSourceTexts?.get(loc.file);
    if (text === undefined) return "";
    let line = 1;
    for (let i = 0; i < loc.start && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
    return ` at ${loc.file}:${line}`;
  }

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

  /* ── increment 23 P1's standalone helpers ───────────────────────────
   * Every function below builds a DIFFERENT wasm function's own body (a
   * fresh `Code` instance, own local numbering) — they use BARE
   * `c.ifVoid()/c.block()/c.loop()/c.end()`, NEVER `this.openIf()`/
   * `this.close()` (those track `this.fn`, the CURRENTLY-COMPILING
   * PROGRAM function's own depth — unrelated to a standalone helper's
   * structure), and never `this.acquireScratch`/`this.emitUnwind` for
   * the same reason (scratch pooling and the try-stack both live on
   * `this.fn`). `this.insp.*` (InspectBuilder), `this.strEqHelper()`,
   * `this.exc()`, `emitSetCellError` (explicit `c` param), and
   * `pushStrLitInto` (explicit `c` param) are all module-level and safe
   * to call from anywhere, exactly like inspb/circular.ts's own growEq/
   * circCheck/seenPush already do. */

  sameValueF64Func: number | null = null;

  eqFailFunc: number | null = null;

  neqFailFunc: number | null = null;

  dynEqFailFunc: number | null = null;

  dynNeqFailFunc: number | null = null;

  /* ── the deepStrictEqual cycle memo (assert.deqEnter/deqLeave) ───────
   * Node's REAL memo (lib/internal/util/comparisons.js, handleCycles —
   * SEMANTICS.md S056 has the full measured record and why the exact
   * gate is not portable) is not one rule but TWO, gated by which of
   * three phases the memo is in for the CURRENT top-level comparison:
   *   depth 1 (memos===undefined): record the pair (a,b) as top; WALK
   *     unconditionally — nothing to compare against yet.
   *   depth 2 (set===undefined, deep===false): PAIR rules against the
   *     top pair ONLY — a===top.a -> answer (b===top.b); b===top.b ->
   *     UNEQUAL; otherwise record (c,d) as "mid", deep=true, WALK.
   *   depth ≥3 (deep===true, set still undefined on the FIRST such
   *     call): promote — seed one Set with {a,b,c,d} — then and for
   *     EVERY later call in this comparison, regardless of nominal
   *     depth, apply the 3-way SET rule: both present -> EQUAL, exactly
   *     one -> UNEQUAL, neither -> push both and WALK.
   * detectCycles's stack-overflow gate (fresh Node runs NO memo at all
   * until a real overflow) is NOT ported — S056, Joe's option A: this
   * memo runs on every comparison, deterministically.
   * State: a `depth` counter (counts open WALK frames only — a frame
   * opens exactly when a call returns WALK and its matching deqLeave
   * fires when that frame's own walk returns); the top pair (a,b) and
   * the mid pair (c,d), one slot each — Node's memos object holds
   * exactly one of each, never stacked, because the pair-rule phase is
   * reachable only until the FIRST promotion anywhere in the tree, and
   * a fresh mid slot is only opened after the previous one's frame has
   * fully closed; a `deep`/`setActive` flag pair mirroring memos.deep /
   * (memos.set !== undefined); and the promoted set itself, kept as the
   * two parallel growable eqref arrays below (modeled on inspb/circular.ts's
   * circCheck/seenPush precedent, doubled for pairs) — a flat scan of
   * both columns for a value is exactly Set-membership, since every
   * push adds both sides. deqLeave classifies its own cleanup by the
   * PRE-decrement depth value alone (1 -> full reset, matching a fresh
   * memos next call; 2 -> the mid-pair/deep cleanup; ≥3 -> pop one set
   * entry) — this is safe even for a later sibling that nominally lands
   * at depth 2 through the set rule (once promoted, setActive is
   * permanently true, so its "conditional pop" degenerates to exactly
   * the ordinary pop; see FINDINGS for the traced proof). Called only
   * from deepEqHelper's cycle wrapper (lower-assert-deep.ts), strictly LIFO,
   * never across a suspension. InspectBuilder's own growEq/eqArr/EQ_REF
   * are private to that class — EQ_REF/EQ_HEAP are already module-scope
   * consts in THIS file — so this is its own small copy of the array
   * shape rather than threading a public accessor through for one
   * caller. */

  deqArrT: number | null = null;
  deqAG: number | null = null;
  deqBG: number | null = null;
  deqLenG: number | null = null;
  deqTopAG: number | null = null;
  deqTopBG: number | null = null;
  deqMidAG: number | null = null;
  deqMidBG: number | null = null;
  deqDeepG: number | null = null;
  deqSetActiveG: number | null = null;
  deqDepthG: number | null = null;

  growDeqAFunc: number | null = null;
  growDeqBFunc: number | null = null;

  pushDeqPairFunc: number | null = null;

  deqEnterFunc: number | null = null;

  deqLeaveFunc: number | null = null;

  /* ── assert.throws(fn, {name/code/message}) — the 3-slot shape
   * accumulator ────────────────────────────────────────────────────── */

  shapeErrG: number | null = null;
  shapeVal0G: number | null = null;
  shapeVal1G: number | null = null;
  shapeVal2G: number | null = null;
  shapePresent0G: number | null = null;
  shapePresent1G: number | null = null;
  shapePresent2G: number | null = null;
  // INC-24 P6: a shape key's expected value can be a regex, per-key
  // (assert/throws.ts's own `k.kind === "str" ? shapeStr : shapeRe`
  // dispatch — measured directly, ALL THREE of code/message/name accept
  // a regex on the Node side, not just message). isRegexNG discriminates
  // which val the slot actually holds; regexVal0/1/2G is the PARALLEL
  // regex-typed storage (shapeValNG stays string-typed and unused for a
  // regex-carrying slot).
  shapeIsRegex0G: number | null = null;
  shapeIsRegex1G: number | null = null;
  shapeIsRegex2G: number | null = null;
  shapeRegexVal0G: number | null = null;
  shapeRegexVal1G: number | null = null;
  shapeRegexVal2G: number | null = null;

  shapeEndFunc: number | null = null;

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

  /* ── new Promise(executor) ──────────────────────────────────────────────
   *
   * `new Promise<T>((resolve, reject) => ...)` is a mint, one or two
   * settler CLOSURES over that promise, and a synchronous call. The
   * settlers are emitted functions (one per payload representation, since
   * the body is just "settle my captured promise with my argument"), and
   * their environment is a one-field subtype of the settler signature's
   * closure struct holding the promise — envTypeFor's shape without an IR
   * function to derive it from.
   *
   * The executor is the ONE call site with a custom pending check: a
   * throw out of it REJECTS the promise (JS-exact) and the creator keeps
   * running, so the cell is drained into the rejection rather than
   * unwound. */

  readonly settlerFns = new Map<string, number>();

  /* ── board #234: a TYPED destination adopting an any-held promise ──────
   *
   * `async function g(): Promise<T> { return x; }` and `new Promise<T>((r)
   * => r(x))` with `x` an `any` reach this emitter as a resolution whose
   * value is `dynCheck(x → T)`: the cast to the typed slot would run
   * BEFORE settle's adoption prologue could see a PROMISE box, so Node's
   * adoption became the boundary's "expected number, got Promise". Both
   * sites (the state machine's `%async.settle` and a call of a closure
   * that may be a typed settler) evaluate `x` once and ask
   * %w.async.adoptAs:<T> first. A PROMISE box is adopted exactly as
   * adoptInSettle adopts one (already-resolved ignored, the chaining-cycle
   * TypeError, the ADOPTING mark, NewPromiseResolveThenableJob's hop, a
   * handled subscription) — only the reaction differs: a fulfilment is
   * read as dyn, cast to T by the same %w.dyn.check:<T> walker (a failed
   * cast rejects the destination with the boundary TypeError, as the
   * direct path would have), and settled through T's own settler. Node's
   * two jobs. Anything else takes the unchanged direct path, its dynCheck
   * re-walked over the already-evaluated operand (`%wasm.scratch`). */

  readonly adoptAsFns = new Map<string, number | null>();
  typedResolverKeysField: Set<string> | null = null;

  readonly jsExitScalarFns = new Map<string, number>();

  jsExitArrField: number | null = null;

  /* ── Promise.all / Promise.race ─────────────────────────────────────────
   *
   * Both are the same three moves: mint a result promise, and subscribe
   * one REACTION to every entry. A reaction is an ordinary waiter whose
   * closure is one of the interned functions below and whose frame is one
   * of promises.ts's two entry nodes — so the promise runtime needs no
   * change at all, and the FIFO the reactions ride is the microtask queue
   * itself.
   *
   * WHICH IS ALSO WHERE THE TURNS COME FROM. ECMAScript builds both
   * combinators out of `.then(...)` on each entry, so an entry's
   * settlement ENQUEUES its reaction rather than running it: the result
   * settles one microtask turn after the deciding entry, and an awaiter of
   * the result resumes a turn after that. Riding the waiter queue gives
   * exactly that. (The deleted C runtime ran its callbacks synchronously
   * inside settle and landed the result a turn early — measured against Node with
   * a competing microtask chain, which no corpus program has; Node is the
   * oracle, so this lane queues. See promises.ts's reaction block.)
   *
   * FIRST-SETTLE-WINS IS FREE. Every reaction settles the RESULT, and
   * settle already ignores a non-pending promise, so the first reaction to
   * run decides and every later one is a no-op — no flags, no unlinking.
   *
   * AND EVERY ENTRY IS HANDLED. Both subscribe through
   * subscribeHandled(): attaching a handler is what makes a rejection
   * handled in JS, so a loser's rejection never reaches the
   * unhandled-rejection report. */

  readonly allFns = new Map<string, number>();
  readonly allRxFns = new Map<string, number>();
  readonly raceRxFns = new Map<string, number>();

  /* ── the import bridge's promise machinery (increment 21, stage C) ────
   *
   * `Promise.resolve().then(builder)` (lowering/island/dynamic-import.ts lowerOwnModuleImport) and
   * `jsBridgePromise` both need ONE new reaction shape beyond Promise.all
   * /race's: "run a handler closure with the settled value, then settle a
   * DESTINATION promise with whatever it returns — adopting a thenable
   * result rather than nesting it." `raceReactionFor`'s "copy" path
   * (typeEquals(from,to)) already IS the degenerate case of this — copy
   * the WHOLE outcome, unread — which is exactly right for jsval-shaped
   * promises: their fulfilment payload is ALWAYS (kind=EXC_REF, ref=<dyn
   * box>), so a promise-of-jsval settling from ANOTHER promise-of-jsval
   * is a plain field-wise copy, no conversion. Both the `then` reaction's
   * adoption step and jsBridgePromise's jsval/dyn arm reuse it directly
   * (`raceReactionFor(JSVAL, JSVAL, loc)`, forced onto the "copy" key)
   * rather than duplicating settleFrom-over-raceEntryT a third time. */

  thenEntryField: number | null = null;

  thenReactionField: number | null = null;

  /* ── the dyn promise side (INC-27 U4) ──────────────────────────────────
   *
   * A statically typed promise crossing into dyn is boxed BY REFERENCE
   * (emitDynFromBody's promise arm) whatever its inner type, so identity
   * is the promise and a second crossing is `===`. Its settled value is
   * converted to dyn only when a dyn reader asks for it, and then ONCE:
   * %w.dynprom.view caches the result on the promise (PROM_DYNVIEW), so
   * two reactions on one promise see one object and one Error.
   *
   * THE GATE. A module that boxes a typed promise (the adapt arm, whichever
   * site requested its walker — the IR dynFrom node, a boxed function's
   * return conversion, an argument adapter, a composite's field) or that
   * runs a dyn receiver's then/catch/finally sets `dynPromGate` while it
   * is being walked. finalizeDynProm samples it ONCE, after every function
   * has been walked; only then are the readers that could meet a typed
   * payload given their bodies — the import spine's `.then` reaction
   * (thenRx), the shared "copy" reaction (the spine's bridge), the trio's
   * and a dyn Promise.race's own copy (%w.dynprom.copyRx), the jsval/dyn
   * payload reader %w.prom.readDyn — converting in a
   * gated module, exactly today's instructions in every other one, whose
   * promise struct also stays unchanged. A walker built where it was
   * requested and SET here is the whole mechanism; a typed box minted
   * after the sample is an emitter bug and throws.
   *
   * THE TRIO. `.then(onF, onR)` / `.catch(onR)` / `.finally(onF)` on a
   * PROMISE box (%w.dynthen.go) mint the derived promise and subscribe one
   * reaction to the receiver's own waiter list, so dyn and typed reactions
   * on one promise keep one order. The reaction (%w.dynthen.rx) runs one
   * microtask after the receiver settles: a callable handler gets the dyn
   * view (fulfilment) or the reason (rejection), a non-callable one passes
   * the outcome through; a throw rejects the derived promise; a returned
   * value resolves it through %w.dynthen.resolve — a PROMISE box is
   * ADOPTED with Node's two extra jobs (one hop, then a subscribe whose
   * reaction settles the derived promise), a promise resolved with itself
   * rejects with Node's TypeError, an object with its own callable `then`
   * rejects with a named run-time refusal (adopting a non-promise
   * thenable is not built), anything else fulfils it. `.finally` calls its
   * handler with no arguments and then waits for the handler's result
   * (%w.dynthen.fin) before settling with the receiver's own outcome —
   * or with the result's rejection. */

  dynPromGate = false;
  dynPromGateSampled = false;
  dynPromGateValue = false;
  readonly dynPromConvTypes: IrType[] = [];
  readonly dynPromConvByKey = new Map<string, number>();
  readonly dynPromDeferred: {
    idx: number;
    locals: ValType[];
    bytes: Uint8Array;
    gated: () => { locals: ValType[]; bytes: Uint8Array } | null;
  }[] = [];
  dynPromViewField: number | null = null;
  dynPromConvField: number | null = null;
  copyRaceLoc: SrcLoc | null = null;
  copyBridgeUsed = false;
  dynThenGoField: number | null = null;
  dynThenRxField: number | null = null;
  dynThenEntryField: number | null = null;
  dynThenFinEntryField: number | null = null;
  dynThenResolveField: number | null = null;
  dynThenAdoptField: number | null = null;
  dynThenFinField: number | null = null;

  /* ── adopting a promise held in dyn (boards #176 #177 #182 #184) ─────────
   *
   * The untyped-value bridge's promise half. A value of dyn type (an `any`
   * or `unknown`) can hold a PROMISE box, and three paths can meet one:
   *
   *   1. THE RESOLVE FUNCTION. `async function g(): Promise<any> { return
   *      x }`, `new Promise((r) => r(x))` and `Promise.resolve(x)`'s slow
   *      path all reach promises.ts's shared settle with (EXC_REF, <the
   *      box>). ECMA-262's promise resolve function ADOPTS a thenable
   *      (NewPromiseResolveThenableJob), so settle's prologue
   *      (adoptInSettle) does too: one hop, then a subscription whose
   *      reaction settles the destination — Node's two extra jobs. A
   *      promise resolved with itself rejects with Node's TypeError; an
   *      object with its own callable `then` is a NAMED run-time refusal
   *      (Joe's ruling 2026-10-23: full thenable adoption is not built).
   *   2. PROMISERESOLVE. `Promise.resolve(x)` and `await x` (the island
   *      bridge, emitJsBridgePromise) take %w.dynprom.resolve: a PROMISE
   *      box answers its own promise — V8's `IsPromise(x) && x.constructor
   *      === %Promise%` identity, no job — and any other value a fresh
   *      promise settled through (1).
   *   3. ISLAND then/catch/finally. `x.then(...)` on an `any` lowers to
   *      jsOp callMethod; a PROMISE receiver takes the reaction trio
   *      (%w.dynthen.*, below), exactly as an `unknown` receiver's
   *      dynInvoke does.
   *
   * Identity in (2) means a `Promise<any>` slot can, in a GATED module,
   * hold a statically typed promise whose payload is not dyn-shaped (an
   * f64, a typed record). Every jsval/dyn payload read therefore goes
   * through %w.prom.readDyn (emitSettledPayload), whose body
   * finalizeDynProm chooses: today's two instructions in an ungated module,
   * a dyn-box test falling back to %w.dynprom.view in a gated one.
   *
   * THE IMPORT SPINE IS HELD FIXED. lowering/island/dynamic-import.ts's lowerOwnModuleImport
   * synthesizes `jsBridgePromise(jsOp then(jsOp resolve(globalGet
   * "Promise"), builder))`; isImportSpineThen recognizes exactly that IR
   * shape and keeps the original thenRx + copying bridge for it. Its
   * timing is board #181's (an every-lane fix; SEMANTICS.md S083's
   * import() cells), and the claimed TLA/import programs depend on it. */

  /** Set while walking by every site that can FULFIL a promise with a dyn
   * value (a dyn-typed settle or settler, %w.dynprom.resolve, the trio);
   * finalizeDynProm reads it to decide whether settle gets the adoption
   * prologue. A module that never fulfils with a dyn value cannot meet a
   * PROMISE box (or a thenable object) at settle, and keeps settle's
   * bytes. */
  settleAdoptNeeded = false;
  dynPromResolveField: number | null = null;
  promReadDynField: number | null = null;

  dynCopyRxField: number | null = null;

  bridgeArrSettleField: number | null = null;
  bridgeListT: number | null = null;
  bridgeListG: number | null = null;
  bridgeSettledField: number | null = null;

  bridgeAttachField: number | null = null;
  bridgeRootField: number | null = null;

  /* ── library mode (docs/design/wasm-library-mode.md) ────────────────────
   * The module's exports are the entry's exported functions; module
   * evaluation runs at the start of the FIRST export call (whichever it
   * is), then a drain; every call runs its body, then a drain. A failure —
   * an uncaught exception, an unhandled rejection, a fence, the depth limit
   * — writes its text into the error buffer, hands it to the profile's
   * report import, and traps; the instance is then stopped for good
   * (SEMANTICS.md S140): every later call reports code 4 and traps. A call
   * that finds the state still IN_CALL knows the previous call trapped
   * without reporting (an engine trap), so the rule covers every trap. */

  libStateG = -1;
  libCodeG = -1;
  libErrLenG = -1;
  libDepthG = -1;
  libReportingG = -1;
  /** The scratch arena's base (the persistent heap sits below it and
   * moves it up as it grows), the heap's top, the free list's head. */
  libStageBaseG = -1;
  libHeapTopG = -1;
  libFreeHeadG = -1;
  libTrapFunc = -1;
  /** SEMANTICS.md S153: the execution budget (the profile's `budget`). */
  libBudget: LibBudget | null = null;
  libDepthFailFunc: number | null = null;
  libFenceFunc: number | null = null;
  libToI32Func: number | null = null;
  libToI64S: number | null = null;
  libToI64U: number | null = null;

  libMemFenceFunc: number | null = null;

  libCheckRangeFunc: number | null = null;

  libMemToBytesFunc: number | null = null;

  libStageStrFunc: number | null = null;

  readonly libStageListFns = new Map<number, number>();

  libAllocFunc: number | null = null;
  libFreeFunc: number | null = null;
  libGrowFunc: number | null = null;
  libCorruptFunc: number | null = null;

  libBytesToMemFunc: number | null = null;

  libScratchFunc: number | null = null;

  stageBytesFunc: number | null = null;

  stageStrUtf16Func: number | null = null;

  /* ── the scalar runtime, emitted on first use ───────────────────────────
   *
   * Self-contained bodies over their own Code (hand-counted br depths —
   * they never touch fn state). Each is the bit-exact port of the
   * semantics the native lanes get from C: toInt32 is ECMA ToInt32 via
   * exponent/mantissa surgery (i64.trunc_sat saturates instead of
   * wrapping, so it cannot be used), fmod is musl's shift-subtract
   * fmod (JS % IS C fmod), and the string trio works over the UTF-16
   * unit arrays (S002) — equality unit-wise, ordering per S005's
   * code-point stance or the utf16 flag's raw unit order. */

  f64ToStrFunc: number | null = null;
  d2dFunc: number | null = null;
  ensureRyuTablesFunc: number | null = null;

  toExponentialFunc: number | null = null;

  intlNumFormatEnUsFunc: number | null = null;

  toRadixFunc: number | null = null;

  inspF64Func: number | null = null;

  toInt32Func: number | null = null;

  fmodFunc: number | null = null;

  /* ── increment 21 stage B: the caches of the string-to-number coercion
   * helpers, whose methods are the assembler/coerce/ parts (radix-int,
   * radix-scan, decimal-scan, to-number). */

  digitValFunc: number | null = null;

  radixIntPow2Func: number | null = null;

  radixIntGenericFunc: number | null = null;

  radixScanWholeFunc: number | null = null;
  radixScanPrefixFunc: number | null = null;

  log2Pow2RadixFunc: number | null = null;

  decimalWholeFunc: number | null = null;

  decimalPrefixFunc: number | null = null;

  matchInfinityWholeFunc: number | null = null;
  matchInfinityPrefixFunc: number | null = null;

  parseFloatFunc: number | null = null;

  parseIntFunc: number | null = null;

  strToNumFunc: number | null = null;

  jsToNumberFunc: number | null = null;

  jsIsStrLikeFunc: number | null = null;

  ieee754: Ieee754 | null = null;
  f16roundFunc: number | null = null;

  jsPowFunc: number | null = null;
  powCoreFunc: number | null = null;


  strEqFunc: number | null = null;

  strCmpFunc: number | null = null;
  strCmpU16Func: number | null = null;

  errToStrFunc: number | null = null;

  concatFunc: number | null = null;
  strTooLongFunc: number | null = null;
}

/* Assembler's methods that live in part files (partial-class/install-part.ts). */
installPart(Assembler, radixIntPart);
installPart(Assembler, radixScanPart);
installPart(Assembler, decimalScanPart);
installPart(Assembler, toNumberPart);
installPart(Assembler, libFailurePart);
installPart(Assembler, libBoundaryPart);
installPart(Assembler, libMemoryPart);
installPart(Assembler, libHeapPart);
installPart(Assembler, libRunPart);
installPart(Assembler, mathRandomPart);
installPart(Assembler, outputStagingPart);
installPart(Assembler, numberToStringPart);
installPart(Assembler, intlNumberFormatPart);
installPart(Assembler, toInt32FmodPart);
installPart(Assembler, mathPart);
installPart(Assembler, powPart);
installPart(Assembler, scalarStringsPart);
installPart(Assembler, promiseAwaitedPart);
installPart(Assembler, fsPromisesPart);
installPart(Assembler, promiseConstructorPart);
installPart(Assembler, promiseTypedAdoptPart);
installPart(Assembler, promiseAllPart);
installPart(Assembler, promiseRacePart);
installPart(Assembler, promiseThenBridgePart);
installPart(Assembler, promiseDynViewPart);
installPart(Assembler, promiseDynAdoptPart);
installPart(Assembler, promiseDynThenPart);
installPart(Assembler, promiseIslandBridgePart);
installPart(Assembler, assertLibCallPart);
installPart(Assembler, assertScalarEqPart);
installPart(Assembler, assertEqFailPart);
installPart(Assembler, assertDynEqFailPart);
installPart(Assembler, assertThrowsPart);
installPart(Assembler, assertShapeEndPart);
installPart(Assembler, assertIfErrorPart);
installPart(Assembler, assertDynPart);
installPart(Assembler, assertRegexPart);
installPart(Assembler, assertDeepEqualMemoPart);
installPart(Assembler, libcallTailPart);
installPart(Assembler, libcallBufferPart);
installPart(Assembler, libcallQuerystringPart);
installPart(Assembler, libcallUrlPart);
installPart(Assembler, libcallEventsPart);
installPart(Assembler, libcallEventsMaxListenersPart);
installPart(Assembler, libcallEventsDynPart);
installPart(Assembler, libcallStreamPart);
installPart(Assembler, libcallStreamIoPart);
installPart(Assembler, libcallStreamFlowPart);
installPart(Assembler, libcallTimersPart);
installPart(Assembler, libcallDiagnosticsChannelPart);
installPart(Assembler, keysHashEqPart);
installPart(Assembler, typedIntegrityPart);
installPart(Assembler, extrasPart);
installPart(Assembler, recordAttrKeysPart);
installPart(Assembler, typedContainersPart);
installPart(Assembler, keysDynUnionPart);
installPart(Assembler, keysMapInfoPart);
installPart(Assembler, opsIntegerPart);
installPart(Assembler, opsBinaryPart);
installPart(Assembler, opsMapSetPart);
installPart(Assembler, opsArrayPart);
installPart(Assembler, undefSlotUndefPart);
installPart(Assembler, netHostHooksPart);
installPart(Assembler, netListenersPart);
installPart(Assembler, netLibCallPart);
installPart(Assembler, netDynValuesPart);
installPart(Assembler, netDynInvokePart);
installPart(Assembler, netTlsPart);
installPart(Assembler, netDgramPart);
installPart(Assembler, httpListenersPart);
installPart(Assembler, httpLibCallPart);
installPart(Assembler, httpDynHelpersPart);
installPart(Assembler, httpDynHandlePart);
installPart(Assembler, processOutputStreamsPart);
installPart(Assembler, processKillPart);
installPart(Assembler, processEmitWarningPart);
installPart(Assembler, stringsPooledLiteralsPart);
installPart(Assembler, dynWalkerKitPart);
installPart(Assembler, dynFromPart);
installPart(Assembler, dynMatchPart);
installPart(Assembler, dynFitsPart);
installPart(Assembler, dynCheckPart);
installPart(Assembler, dynFnBoundaryPart);
installPart(Assembler, dynCoercePart);
installPart(Assembler, dynPropIcPart);
installPart(Assembler, streamInitDynPart);
installPart(Assembler, errorsSetCellPart);
installPart(Assembler, errorsFenceFatalPart);
installPart(Assembler, undefReceiverThrowsPart);
installPart(Assembler, errorsKindPart);
installPart(Assembler, errorsUncaughtPart);
installPart(Assembler, errorsInspectHeadsPart);
installPart(Assembler, errorsSysErrorPart);
installPart(Assembler, errorsDomexceptionPart);
installPart(Assembler, errorsThrowPart);
installPart(Assembler, errorsPlainErrorPart);
installPart(Assembler, jsonWritePart);
installPart(Assembler, structuredCloneValidatePart);
installPart(Assembler, structuredClonePart);
installPart(Assembler, islandShimsPart);
installPart(Assembler, islandEnginePart);
installPart(Assembler, islandSitesPart);
installPart(Assembler, streamReadThunksPart);
installPart(Assembler, streamDoneClosPart);
installPart(Assembler, streamWriteThunksPart);
installPart(Assembler, opsBigintLibcallPart);
installPart(Assembler, opsDynOperatorsPart);
installPart(Assembler, recordLayoutPart);
installPart(Assembler, recordKeyWalkPart);
installPart(Assembler, recordKeyedAccessPart);
installPart(Assembler, exprCorePart);
installPart(Assembler, exprCollectionsPart);
installPart(Assembler, exprUnionsPart);
installPart(Assembler, exprChainsAsyncPart);
installPart(Assembler, exprCaughtBoundaryPart);
installPart(Assembler, exprDynOpsPart);
installPart(Assembler, exprDynFieldsPart);
installPart(Assembler, exprClassesPart);
installPart(Assembler, exprBytesPart);
installPart(Assembler, exprGeneratorsRegexPart);
installPart(Assembler, exprTemplatesMarshalPart);
installPart(Assembler, exprJsExitUndefPart);
installPart(Assembler, streamSimplexCtorPart);
installPart(Assembler, streamDuplexCtorPart);
installPart(Assembler, promiseMicrotaskPart);
installPart(Assembler, promisePayloadPart);
installPart(Assembler, processChdirErrorPart);
installPart(Assembler, processChildAdaptersPart);
installPart(Assembler, processHostFuncsPart);
installPart(Assembler, stringsSubstitutionPart);
installPart(Assembler, stringsRegexPart);
installPart(Assembler, stringsWindowShadowsPart);
installPart(Assembler, objmodelLibCallPart);
installPart(Assembler, objmodelBuiltinValuesPart);
installPart(Assembler, objmodelConstructorReadPart);
installPart(Assembler, loopCheckpointPart);
installPart(Assembler, loopExitStatusPart);
installPart(Assembler, libcallNodePathArgsPart);
installPart(Assembler, libcallNodeCryptoZlibPart);
installPart(Assembler, outputConsolePart);
installPart(Assembler, fnEvalPatternsPart);
installPart(Assembler, fnEvalValuesPart);
installPart(Assembler, dynViewClassPart);
installPart(Assembler, genValuesPart);
installPart(Assembler, closuresListenerIdentityPart);
installPart(Assembler, libCallIslandInspectPart);
installPart(Assembler, libCallDynPart);
installPart(Assembler, libCallErrorsRegexPart);
installPart(Assembler, libCallMathStringPart);
installPart(Assembler, libCallDateBuffersProcessPart);
installPart(Assembler, libCallPathHostPart);
installPart(Assembler, libCallProcessPart);
installPart(Assembler, libCallFsSyncPart);
installPart(Assembler, libCallChildProcessPart);
installPart(Assembler, libCallFsStatIoPart);
installPart(Assembler, libCallOsPart);
installPart(Assembler, libCallFsPromisesEventsPart);
installPart(Assembler, jsOpValuesPart);
installPart(Assembler, jsOpCallMethodPart);
installPart(Assembler, jsOpCallsPart);
installPart(Assembler, stmtControlPart);
installPart(Assembler, stmtStoresThrowPart);
installPart(Assembler, stmtSeamsPart);
installPart(Assembler, stmtDispatchPart);
installPart(Assembler, moduleRunPart);
installPart(Assembler, errorsExceptionsPart);
installPart(Assembler, stringsValuesPart);
installPart(Assembler, closuresTypesPart);
installPart(Assembler, islandEngineLinkPart);
installPart(Assembler, processEnvPerfPart);
installPart(Assembler, unionsArmsPart);
installPart(Assembler, classesLayoutPart);
installPart(Assembler, typesMapTypePart);
installPart(Assembler, typesContainersPart);
installPart(Assembler, walkFunctionPart);
installPart(Assembler, walkControlPart);
installPart(Assembler, walkBindingsPart);
installPart(Assembler, walkExprEntryPart);
installPart(Assembler, buildersValuesPart);
installPart(Assembler, buildersAsyncPart);
installPart(Assembler, buildersDynPart);
installPart(Assembler, buildersTextPart);
installPart(Assembler, buildersHostPart);
installPart(Assembler, buildersNetPart);
