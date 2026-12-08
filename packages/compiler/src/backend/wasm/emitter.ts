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
 * (records, unions, classes, globals, FFI imports) are deliberately NOT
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
  type IrExpr,
  type IrFunction,
  type IrGlobal,
  type IrLocal,
  type IrModule,
  type IrRecordShape,
  type IrType,
  type IrUnionDef,
  type SrcLoc,
  typeEquals,
  typeKey,
  DYN,
  VOID,
  RUNTIME_ERROR_CLASSES,
  RUNTIME_EMITTER_CLASS,
  arrayOf,
  STRING,
  BYTES_U8,
  F64 as IR_F64,
  keyedReadRecv,
  moduleUsesBigint,
  moduleUsesSymbol,
  type IrWasmLib,
} from "../../ir/nodes.js";
import { computeMayThrow } from "../emission/may-throw.js";
import { LibBudget } from "./lib-budget.js";
import type { LlClassMeta, LlVtSlot } from "../llvm/classes.js";
import {
  CI_PRE,
  CLASS_VT,
  ERR_IR_FIELDS,
  ClassBuilder,
  type ClassInfo,
} from "./classes.js";
import {
  EXPORT_ENTRY,
  EXPORT_LOOP,
  EXPORT_MEMORY,
  EXPORT_TICK,
  FD_STDOUT,
  PLATFORM_ID_WIN32,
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
  TZ_OP_ZONE,
  IMPORT_WRITE,
} from "./abi.js";
import { LEN, VecBuilder, type VecInfo } from "./arrays.js";
import {
  DK,
  DYN_KIND,
  DYN_REF,
  DynBuilder,
} from "./dyn.js";
import { isTypedCrossing, typedCarrierIds } from "./dyn-typed.js";
import { isTypedCtorValue, isTypedNewFromDyn } from "./dyn-typed-ctor.js";
import { BytesMarks } from "./bytes-mark.js";
import { dynArrX, dynElemHooks } from "./dyn-array.js";
import { InspectBuilder } from "./inspect.js";
import { armIcStats, clearIcStats, emitIcStatsReport, icStatsOn } from "./ic-stats.js";
import { CallIc } from "./ic-call.js";
import { icCacheableKey, ReadIc } from "./ic-read.js";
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
import { FETCH_CLASS_NAMES, FetchBuilder } from "./fetch.js";
import { TlsBuilder } from "./tls.js";
import { X509Builder } from "./tls-x509.js";
import { CryptoBuilder } from "./crypto.js";
import { ZlibBuilder } from "./zlib.js";
import { DgramBuilder } from "./dgram.js";
import { HttpBuilder } from "./http.js";
import { A } from "./asm.js";
import { MapBuilder, type MapKeyFns, type MapKeyKind } from "./maps.js";
import { JsonBuilder } from "./json.js";
import {
  PromiseBuilder,
  PROM_OBSERVED,
  PROM_REPORTED_UNHANDLED,
  PROM_STATE,
} from "./promises.js";
import {
  GEN_DONE,
  GEN_SUSPENDED,
  GeneratorBuilder,
  INJECT_GENRET,
} from "./generators.js";
import { StrBuilder, emitFlat, emitFlatCast, emitFlatInline, emitIfFlat, setFlatCrossing } from "./strings.js";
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
  ENC_NAMES,
} from "./stream.js";
import { SymBuilder } from "./symbols.js";
import { BigBuilder } from "./bigint.js";
import { UnionBuilder, type UnionArmRep } from "./unions.js";
import { UnionClasses, emitInInterval } from "./union-classes.js";
import { usesClassUnions } from "../../ir/class-unions.js";
import { UNDEF_UNION_TAG } from "./undef.js";
import { Code, addZeroTailType, resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "./code.js";
import { Ieee754 } from "./ieee754.js";
import { F64, I32, I64, ModuleBuilder, type FieldType, type ValType } from "./module.js";
import {
  asIrModule,
  lowerResumableFunctions,
  type Refuse,
  type WExpr,
  type WFunction,
  type WModule,
  type WStmt,
  type WType,
} from "./statemachine.js";
import { WasmUnsupportedError } from "./unsupported.js";
import { planI32, type I32Plan, type Range } from "./i32.js";
import { inlineArrayCallbacks } from "./inline-hof.js";
import { valKey } from "./assembler/code-helpers.js";
import { FLAT_CHECK, NO_I32 } from "./assembler/consts/env-flags.js";
import {
  EXC_F64,
  EXC_BOOL,
  EXC_STR,
  EXC_REF,
  EXC_OBJ,
  EXC_GENRET,
  ERR_NAME,
  ERR_MESSAGE,
  ERR_CODE,
  ERR_BOX,
  FETCH_CAUSE,
  DYNTHEN_THEN,
  ANY_HEAP,
  ANY_REF,
  STR_VAL,
  EQ_HEAP,
  EQ_REF,
} from "./assembler/consts/layout.js";
import {
  LIB_STAGE_BASE,
  wasmLibValTypes,
} from "./assembler/consts/library.js";
import {
  NULL_PROTO_TOSTR_REFUSAL,
  ACCESSOR_READ_REFUSAL,
  PROTO_LINK_REFUSAL,
} from "./assembler/consts/limits.js";
import {
  FLAT_STRING_EXPRS,
} from "./assembler/consts/surfaces.js";
import {
  mayBeSlotUndef,
  canonicalBool,
  moduleCanLackKey,
  capturesOwnBinding,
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
  flatReadIds,
  windowReadIds,
  accumulatingIds,
  hasStrConcat,
  VIEW_PRODUCER_METHODS,
  hasStrView,
} from "./assembler/string-prescan.js";
import { installPart } from "./assembler/install-part.js";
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
import { type IntegrityLive, NO_INTEGRITY_LIVE, typedIntegrityLive } from "./assembler/integrity/live.js";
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
  /** errT's ERR_IDH slot count (1 in a module with identity keys): the
   * shift of its subtypes' own field indices. */
  get errIdhN(): number {
    return this.idKeys ? 1 : 0;
  }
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

  /** After the key `k` was walked (top of stack): the reserved-prefix
   * check, unless the key is a literal or a symbol's own key. */
  guardDynKeyTop(k: IrExpr, code: Code = this.fn.code): void {
    if (!this.reservedKeysLive || k.kind === "strLit") return;
    if (k.kind === "libCall" && k.fn === "sym.keyStr") return;
    code.call(this.dyn.keyGuard());
  }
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

  /** The mutable f64 global `perf.now`'s T0 lives in (C-2) — allocated
   * lazily, only in a module that reaches `perf.now` (the constructor's
   * `%w.start` prelude is the ONLY writer; every `perf.now` read is a
   * plain subtraction against it). */
  perfT0Global(): number {
    this.perfT0GlobalField ??= this.mb.addGlobal(F64, true, (w) => {
      w.u8(0x44); // f64.const 0
      w.f64(0);
    });
    return this.perfT0GlobalField;
  }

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
    // No raw ref.cast to it from here on (code.ts castChars).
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
      // $bytes then records (dyn-typed-integrity.ts).
      if (this.irNodeReachable(mod, (rec) => rec["kind"] === "libCall" && rec["fn"] === "om.integrity")) {
        this.bytesB.withIntegrityLevel();
      }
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

  exc(): NonNullable<typeof this.excField> {
    if (this.excField === null) {
      const strRef: ValType = { kind: "ref", nullable: true, typeIndex: this.strType };
      // The snapshot a catch TAKES from the cell: the kind tag, the two
      // payload slots, and the thrown class's preorder position — copied
      // in because the cell is cleared on entry and a later throw inside
      // the handler would otherwise move the answer under a class test.
      const caughtT = this.mb.structType([
        { storage: I32, mutable: false },
        { storage: F64, mutable: false },
        { storage: ANY_REF, mutable: false },
        { storage: I32, mutable: false },
      ]);
      // The builtin error instance: vt, name, message, and the %code slot
      // (null = absent). Slot 0 used to be a class ID out of
      // RUNTIME_ERROR_CLASSES — it is now the same `vt` every hierarchy
      // class carries, so a builtin error and a user class answer
      // instanceof through ONE mechanism and a user `extends Error` class
      // can simply SUBTYPE this struct (its IR field prefix is exactly
      // name/message/%code). Hence OPEN rather than final. `name` and
      // `message` are MUTABLE — Node's are plain writable fields and the
      // IR's class def declares them so; vt and %code are stamped once.
      // GH #146: then the encoding slot (ERR_BOX), written once by the
      // error's first crossing into a dynamic value.
      const errFields: FieldType[] = [
        { storage: this.classes.ciRef(), mutable: false },
        { storage: strRef, mutable: true },
        { storage: strRef, mutable: true },
        { storage: strRef, mutable: false },
        { storage: EQ_REF, mutable: true },
        // Object keys: the identity-hash slot (ERR_IDH), 0 until the error
        // is first used as a Map/Set key — in a module with identity keys.
        ...(this.idKeys ? [{ storage: I32, mutable: true } as FieldType] : []),
      ];
      const errT = this.mb.openStructType("class:err", errFields);
      // Object keys: every struct.new of errT itself zeroes ERR_IDH (code.ts
      // zero tail); its subtypes (domex, fetchCause, user error classes)
      // spell the zero after ERR_BOX.
      if (this.idKeys) addZeroTailType(errT);
      const kindG = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
      const f64G = this.mb.addGlobal(F64, true, (w) => {
        w.u8(0x44);
        w.f64(0);
      });
      const refG = this.mb.addGlobal(ANY_REF, true, (w) => {
        w.u8(0xd0);
        w.sleb(ANY_HEAP);
      });
      const preG = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(-1); // no object pending
      });
      this.excField = { kindG, f64G, refG, preG, caughtT, errT, errFields };
    }
    return this.excField;
  }

  /** An already-evaluated instance's DYNAMIC preorder position, from
   * local `slot`, pushed as an i32. A hierarchy class reads it off the
   * vt — an Error-typed binding really can hold a subclass — while a
   * standalone class has exactly one possible runtime class and no vt to
   * read, so its position is a compile-time constant. */
  emitDynamicPre(slot: number, info: ClassInfo): void {
    const code = this.fn.code;
    if (!info.meta.hierarchy) {
      code.i32Const(info.meta.pre);
      return;
    }
    code.localGet(slot);
    code.structGet(info.struct, CLASS_VT);
    code.structGet(this.classes.ci(), CI_PRE);
  }

  /** The unwind at a point where an exception is pending: branch to the
   * innermost handler of THIS function, or return a dummy value the
   * caller never reads (its pending check fires before any use). The
   * caller owns the surrounding condition; `throw` unwinds directly. */
  emitUnwind(): void {
    const target = this.fn.tryStack[this.fn.tryStack.length - 1];
    if (target !== undefined) {
      this.brTo(target, false);
      return;
    }
    const code = this.fn.code;
    const rt = this.fn.fn.returnType;
    if (rt.kind !== "void") {
      const soft = this.mapTypeSoft(rt);
      if (soft.kind === "f64") code.f64Const(0);
      else if (soft.kind === "ref") code.refNull(soft.typeIndex);
      else if (soft.kind === "i64") code.i64Const(0n);
      else code.i32Const(0);
    }
    code.return_();
  }

  readonly builtinValueFns = new Map<string, number>();

  codegenFnFunc: number | null = null;

  /** The emitter contract for exceptions (the native backends' rule,
   * ported): after EVERY call that can throw, test the pending tag and
   * unwind. Values already on the stack are simply abandoned by the
   * branch — wasm truncates the operand stack at a br. */
  emitPendingCheck(): void {
    this.fn.code.globalGet(this.exc().kindG);
    this.openIf();
    this.emitUnwind();
    this.close();
  }

  caughtRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
  }

  /** `caught instanceof C` on a snapshot already in local `c`: the kind
   * is OBJ and the recorded interval position falls inside C's range.
   * The payload is never touched — which is the point. A cast-based test
   * would have to name a struct, and the thrown object may be a class
   * with no relation to C at all (an ordinary user class thrown into a
   * handler asking about Error); the interval simply answers false.
   * Leaves an i32. Shared by caughtTest's instanceof and caughtCheck. */
  emitCaughtIsClass(meta: LlClassMeta, c: number): void {
    const exc = this.exc();
    const code = this.fn.code;
    code.localGet(c);
    code.structGet(exc.caughtT, 0);
    code.i32Const(EXC_OBJ);
    code.i32Eq();
    // A root with no base spans every class in its own hierarchy, but
    // NOT other hierarchies, so the range test is still needed — unlike
    // the closed builtin table this replaces, where "any OBJ" was sound.
    this.openIfResult(I32);
    const pre = this.acquireScratch(I32);
    code.localGet(c);
    code.structGet(exc.caughtT, 3);
    code.localTee(pre);
    code.i32Const(meta.pre);
    code.i32GeS();
    code.localGet(pre);
    code.i32Const(meta.post);
    code.i32LeS();
    code.i32And();
    this.releaseScratch(I32, pre);
    code.else_();
    code.i32Const(0);
    this.close();
  }

  /** Clear the cell: no kind pending, and the payload ref dropped so the
   * GC can collect it. */
  emitCellClear(): void {
    this.emitCellClearInto(this.fn.code);
  }

  /** The same clear into ANY `Code` — the runtime builders that CATCH
   * rather than propagate need it (json.ts's `%j`, which turns the
   * circular TypeError into the text "[Circular]"). */
  emitCellClearInto(c: Code): void {
    const exc = this.exc();
    c.refNull(ANY_HEAP);
    c.globalSet(exc.refG);
    c.i32Const(-1);
    c.globalSet(exc.preG);
    c.i32Const(0);
    c.globalSet(exc.kindG);
  }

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

  /** Does any reachable function reach a libCall named in `fns`? The
   * same order-independent prescan shape as exitListenerSurfaceReachable,
   * matched on the node's `fn` field rather than on any string. */
  libCallReachable(mod: WModule, fns: readonly string[]): boolean {
    const want = new Set<string>(fns);
    return this.irNodeReachable(mod, (rec) => rec["kind"] === "libCall" && typeof rec["fn"] === "string" && want.has(rec["fn"]));
  }

  /** Whether any IR node in a reachable function's body satisfies `test`. */
  irNodeReachable(mod: WModule, test: (rec: Record<string, unknown>) => boolean): boolean {
    const reachable = reachableFunctionNames(mod);
    let found = false;
    const scan = (node: unknown): void => {
      if (found || node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) scan(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (test(rec)) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    };
    for (const fn of mod.functions) {
      if (reachable.has(fn.name)) scan(fn.body);
    }
    return found;
  }

  domexType: number | null = null;

  sysErrType: number | null = null;

  fetchCauseType: number | null = null;

  /** `class:fetchCause` (#227) — errT's five fields, then the host's
   * `cause` (an error, field 5 (6 with ERR_IDH): FETCH_CAUSE): fetch's "fetch failed" TypeError and the
   * request-construction errors that carry one. */
  fetchCauseT(): number {
    if (this.fetchCauseType !== null) return this.fetchCauseType;
    const exc = this.exc();
    this.fetchCauseType = this.mb.subStructType(
      "class:fetchCause",
      [...exc.errFields, { storage: { kind: "ref", nullable: true, typeIndex: exc.errT }, mutable: false }],
      exc.errT,
    );
    return this.fetchCauseType;
  }

  fetchField: FetchBuilder | null = null;

  /** #227's builder (fetch.ts): fetch(), its values and its poll phase. */
  get fetch(): FetchBuilder {
    this.fetchField ??= new FetchBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      dyn: () => this.dyn,
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      fetchCallFunc: () => this.fetchCallFunc,
      evPollFunc: () => this.evPollFuncOrThrow(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      strToUtf8: () => this.bytesB.fromStrHelper("utf8"),
      textDecode: () => this.bytesB.textDecodeHelper(),
      jsonParse: () => this.json.parse(),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      exc: () => this.exc(),
      cellClear: (c) => this.emitCellClearInto(c),
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      errT: () => this.exc().errT,
      causeT: () => this.fetchCauseT(),
      errIdh: this.idKeys,
      vtGlobal: (className) => this.classes.vtGlobal(className),
      plainErrVtByName: (c, nameLocal) => this.emitPlainErrVtByName(c, nameLocal, "foreign"),
      errPre: (c, pushErr) => {
        pushErr();
        c.structGet(this.exc().errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
      },
      setCellError: (c, className, name, pushMessage, code) => this.emitSetCellError(c, className, name, pushMessage, code),
      domexNew: () => this.domexNewHelper(),
      voidClos: () => this.closPairFor([], []),
      setTimeoutHandle: () => this.timers.setTimeoutHandle(),
      unrefTimer: () => this.timers.refOp(false),
      numReceived: () => this.bytesB.numReceivedHelper(),
      excObjTag: EXC_OBJ,
      excRefTag: EXC_REF,
      // Units G1-G3: a host-event source's records beside the requests.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
    });
    return this.fetchField;
  }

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

  run(): void {
    // The two whole-module emission modes: library mode replaces main with
    // the profile's exported symbols, and the island's embedded npm graph
    // is an engine embedding. Neither has a use-site construct to refuse
    // at, so both are gated here.
    if (this.mod.lib !== undefined) this.refuse("module:lib");
    if (this.mod.embedded !== undefined) this.refuse("module:embedded");

    // Only REACHABLE functions exist for this backend — declaration-side
    // refusal-at-use taken to functions. The frontend synthesizes helpers
    // eagerly (%unit.strand traps, retag helpers) whether or not a call
    // survives into the IR, and an unreached function is not work: it is
    // neither declared, walked (so its constructs stay out of the census),
    // nor emitted — dead-strip for free.
    const reachable = this.reachableFunctions();
    // Pass 1: indices for every reachable function, so bodies can call
    // forward. Signatures use the SOFT type map here (placeholder i32 for
    // what the tier can't represent); the honest gate runs after each
    // body walk.
    for (const fn of this.mod.functions) {
      if (!reachable.has(fn.name)) continue;
      // Uniform ABI: arg0 is the closure (see the closures block) — the
      // function type IS the signature's closure-pair fn type.
      this.funcIndexByName.set(fn.name, this.mb.declareFunc(this.fnClosPair(fn).fn, fn.name));
      this.funcByName.set(fn.name, fn);
    }

    for (const fn of this.mod.functions) {
      if (!reachable.has(fn.name)) continue;
      // node:querystring: the frontend's per-type inspect helper over a
      // qs.parse result would print it without Node's
      // "[Object: null prototype]" header.
      if (this.qsParseShapes.size > 0 && fn.name.startsWith("%util.insp.") && fn.params[0] !== undefined && this.qsNullProtoType(fn.params[0].type)) {
        this.refuse(`libCall:${this.nullProtoOrigin(fn.params[0].type)}:null-proto-inspect`, fn.loc);
      }
      // ...and a cast, annotated binding or return as ANOTHER record type
      // copies it into a fresh shape (%rec.capture / %rec.width) that the
      // three gates no longer recognize, where Node keeps the same
      // null-prototype object. A spread (%rec.merge / %rec.declmerge) is
      // an ordinary-prototype copy in Node too, so it stays open.
      if (
        this.qsParseShapes.size > 0 &&
        (fn.name.startsWith("%rec.capture.") || fn.name.startsWith("%rec.width.")) &&
        fn.params[0] !== undefined &&
        this.qsNullProtoType(fn.params[0].type)
      ) {
        this.refuse(`libCall:${this.nullProtoOrigin(fn.params[0].type)}:null-proto-reshape`, fn.loc);
      }
      if (fn.name === "%str.chars" && this.emitStrCharsBody(fn)) continue;
      this.walkFunction(fn);
    }
    // Board #75's universal unwrap: every reachable function has now been
    // walked, so every `.listeners()`/`.rawListeners()` call site has had
    // its chance to grow the marker-base cascade — finalize its body now
    // (a no-op if nothing ever referenced it). See this file's own
    // "board #75" section header for the deferred-finalization story.
    this.finalizeListenerUnwrap();
    // INC-27 U4: the dyn promise readers' bodies are chosen here, after
    // every function has been walked and so after the last place a typed
    // promise can be boxed into dyn — see finalizeDynProm.
    this.finalizeDynProm();
    // Object keys: the view-token hash dispatch, once every view sig is known.
    this.finalizeKeyViewHash();
    // Unit B review: where the %error encoding can exist, JSON.stringify
    // skips an Error's non-enumerable name/message (json.ts
    // hideErrorMembers). Sampled after the dyn promise view, whose body
    // is the last place fromError can be requested.
    if (this.dynField !== null && this.dynField.built("fromError") && this.jsonField !== null) {
      this.jsonField.hideErrorMembers();
    }

    if (this.lib !== null) {
      this.runLibrary(this.lib);
      return;
    }
    const entry = this.funcIndexByName.get(this.mod.entry);
    const entryFn = this.funcByName.get(this.mod.entry);
    if (entry === undefined || entryFn === undefined) {
      throw new Error(`entry function "${this.mod.entry}" not in module`);
    }
    // _start is ()→() while %main carries the closure arg — a 2-instruction
    // wrapper bridges.
    const start = this.mb.declareFunc(this.mb.funcType([], []), "%w.start");
    {
      const c = new Code();
      // C-2: T0 sampled ONCE, here, at `_start` ENTRY — before the
      // program's own first instruction runs. Verified (this pass's own
      // CP1 + rev-25's independent read, both citing this exact site):
      // `%w.start` is exported as `_start` with no wasm `start` SECTION
      // anywhere in this backend, so "T0 at instantiation" is not a
      // choice this emitter could even make by accident — `_start`
      // entry IS the earliest point `now()` is ever read here.
      if (perfNowReachable(this.mod) || this.engineLive) {
        c.call(this.nowFuncOrThrow());
        c.globalSet(this.perfT0Global());
      }
      c.refNull(this.fnClosPair(entryFn).clos);
      c.call(entry);
      const root = this.rootGlobal();
      if (root !== null) {
        // Top-level await: the entry answered with its module evaluation
        // promise. Park it — the checkpoint and `_status` read it from
        // here — and mark it HANDLED, because the loader owns it: its
        // rejection is the program's own stop (rootReport), never an
        // unhandled rejection the ledger walk should answer for.
        c.globalSet(root);
        c.globalGet(root);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_OBSERVED);
      } else if (entryFn.returnType.kind === "promise") {
        throw new Error("emitter bug: a promise-returning entry with no root global");
      }
      if (this.mayThrow.has(this.mod.entry)) {
        // An exception that unwound out of %main is UNCAUGHT: Node's
        // observables are exit 1 plus a stderr report, and the trap
        // bridge reports exactly that exit (stderr skipped on nonzero
        // exits — SEMANTICS.md S007's surviving half). BEFORE the drain,
        // deliberately: a synchronous uncaught throw exits without
        // running a single microtask, which is Node's order.
        // GATE FIX C5 (BLOCKING): the bare `unreachable` used to be the
        // whole story — no report at all, unlike S010's unhandled-
        // rejection trap a few lines below, which already prints its
        // reason first. reportUncaughtHelper is that same "print, then
        // trap" shape for the throw side (fd 2 only — S007's stderr
        // exemption on a nonzero exit means this is never a differential
        // requirement, only a loudness one CLAUDE.md already asks for).
        c.globalGet(this.exc().kindG);
        c.ifVoid();
        c.call(this.reportUncaughtHelper());
        c.end();
      }
      // The first checkpoint: run microtasks (and, once a module calls
      // process.nextTick anywhere, ticks — nexttick.ts) to quiescence,
      // then answer for any rejection nobody ever looked at. Frames still
      // parked on a promise that never settles are simply dropped — an
      // empty queue IS exit 0, which is what Node does with a suspended
      // await nothing will resolve (a suspended MODULE root is the one
      // exception: that is exit 13, and `_status` is where the host reads
      // it). Nothing is emitted at all when the module has no promise
      // surface and no nextTick surface (the runtime interns on first
      // use, so two null builders means neither was ever needed).
      //
      // Where the program can still have macrotasks left, that is only
      // the FIRST checkpoint: `_tick` carries the loop from here, and the
      // host does the waiting (abi.ts). emitFirstCheckpoint (not
      // emitCheckpoint) — this ONE call site is the special first one
      // (emitCheckpointCore's header).
      this.emitFirstCheckpoint(c);
      // INC-26 P1 drain site 4/6 (design §4.3(b)): for a module with NO
      // `_tick` at all, `_start`'s own tail IS quiescence — nothing else
      // will ever run after this point, so this is where the 'exit'
      // listeners fire. `this.timersField`'s final value is already
      // settled here (the export line just below makes the identical
      // assumption one statement later). Gated on `needsExitDrain` (a
      // static prescan fact, computed in the constructor) rather than the
      // listener struct's own lazily-built state, so a module using only
      // argv/env/cwd/platform pays nothing for this AND the gate cannot
      // depend on which construct happened to run first.
      // INC-28 U2: an event module's quiescence belongs to its `_loop`
      // (abi.ts), so its timer runtime exists before this tail is built
      // whether or not the program arms a timer.
      if (this.eventModule) void this.timers;
      if (this.timersField === null) this.emitImplicitDrainAndCheck(c);
      if (icStatsOn()) {
        const h = this.ensureHelpers();
        emitIcStatsReport(c, { pushStrLit: (x, v) => this.pushStrLitInto(x, v), ...h, f64ToStr: this.inspF64Helper() });
      }
      this.mb.setBody(start, [], c.bytes());
    }
    this.mb.exportFunc(EXPORT_ENTRY, start);
    if (this.eventModule) this.mb.exportFunc(EXPORT_LOOP, this.timers.loop());
    else if (this.timersField !== null) this.mb.exportFunc(EXPORT_TICK, this.timersField.tick());
    // INC-29 U2: bodies built last (http.ts's drain: its checkpoint must
    // see every queue the module ended up with).
    for (let i = 0; i < this.lateBuilds.length; i++) this.lateBuilds[i]!();
    this.lateBuildsDone = true;
    this.emitStatus();
    this.mb.exportMemory(EXPORT_MEMORY);
  }

  finish(): Uint8Array {
    return this.mb.emit();
  }

  /** The entry's transitive closure over function-name references, found
   * by a GENERIC deep scan of each reached function's IR: any string
   * value that names a module function is an edge. Deliberately blunt —
   * per-kind field enumeration would silently miss the edge a new expr
   * kind carries, while the scan can only OVER-approximate (a strLit
   * spelling a function's exact "%"-name — no real program), which merely
   * keeps a function alive. The edges the scan CANNOT see — a class
   * surface names classes and methods, never function names — are spelled
   * out beside it in `reachableFunctionNames`. */
  reachableFunctions(): Set<string> {
    return reachableFunctionNames(this.mod);
  }

  /** The string valtype — nullable in every binding position (a local is
   * NULL until its first assign; definite assignment keeps reads off it). */
  get strRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  }

  /** The string VALUE type (strings unit S1): what a string-typed binding,
   * parameter, result, field, element or capture holds — `(ref null eq)`,
   * the one type a flat `$chars` array (`strRef` above) and the later rope
   * and slice nodes all fit. Every reader that needs code units goes
   * through `emitFlat`, and walkExpr applies it to every string-typed
   * expression, so the expression walk always leaves a flat `$chars`
   * on the stack; a raw read of value storage that skips it cannot flow
   * where `$chars` is expected without failing validation. */
  get strVal(): ValType {
    return STR_VAL;
  }

  /** Flatten-if-needed: the value on the stack (any string value — eqref
   * or anyref storage, nullable) becomes a `(ref null $chars)`: a flat
   * array answers itself, a concatenation node (strings unit S2, ropes.ts)
   * is flattened once and caches the result in place (%w.str.flat). */
  emitFlat(code: Code = this.fn.code): void {
    if (!this.nodesLive || (this.fn as FnState | undefined)?.code !== code) {
      emitFlat(code, this.strType);
      return;
    }
    // In a function body the flat test is inlined (a call per crossing
    // cost a field-comparing sort comparator ~25%; inline, ~10%): only a
    // node takes the call. (br_on_cast would make it one instruction;
    // wasm2c's whole-program subset does not translate it yet.)
    const t = this.acquireScratch(STR_VAL);
    emitFlatInline(code, this.strType, t);
    this.releaseScratch(STR_VAL, t);
  }

  /** A string expression's length as an i32 without flattening it
   * (strings unit S2): a binding with a filled flat shadow answers from
   * the shadow, anything else from the value (%w.str.len — a node stores
   * its length). */
  emitStrValueLength(e: WExpr): void {
    const code = this.fn.code;
    if (!this.nodesLive) {
      // Every string is flat: the length of the flat read.
      this.walkExpr(e);
      code.arrayLen();
      return;
    }
    const win = this.windowShadowOf(e);
    if (win !== undefined) {
      // The window shadow's length; unfilled (a rope, or null), the
      // value's own — %w.str.len never flattens, and traps on null.
      if (FLAT_CHECK) this.emitWindowEnsure(e as WExpr & { kind: "varRef" }, win);
      code.localGet(win.b);
      code.refIsNull();
      code.ifResult(I32);
      code.localGet(this.localIndex((e as WExpr & { kind: "varRef" }).localId));
      code.call(this.ropes.len());
      code.else_();
      code.localGet(win.len);
      code.end();
      return;
    }
    if (e.kind === "varRef") {
      const global = this.globalById.get(e.localId);
      const shadow = this.bindingShadow(e.localId, e.loc);
      if (shadow !== undefined) {
        const get = (i: number): void => (shadow.global ? code.globalGet(i) : code.localGet(i));
        const slot = global !== undefined ? this.globalIndex(global, e.loc) : this.localIndex(e.localId);
        if (this.bindingEager(e.localId)) {
          if (FLAT_CHECK) this.emitFlatCheck(shadow.slot, slot, shadow.global);
          get(shadow.slot);
          code.arrayLen();
          return;
        }
        get(shadow.slot);
        code.refIsNull();
        code.ifResult(I32);
        if (this.strViewsLive && !shadow.global) {
          // A lazy binding read only through window readers (strings
          // unit S3) never fills its shadow: test the value inline.
          emitIfFlat(code, this.strType, slot, I32, () => code.arrayLen(), () => code.call(this.ropes.len()));
        } else {
          get(slot);
          code.call(this.ropes.len());
        }
        code.else_();
        get(shadow.slot);
        code.arrayLen();
        code.end();
        return;
      }
    }
    if (this.isFlatStringExpr(e)) {
      this.walkExprValue(e);
      code.arrayLen();
      return;
    }
    this.walkValue(e);
    code.call(this.ropes.len());
  }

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

  /** The (closure struct, function type) pair for a wasm-level signature. */
  closPairFor(params: ValType[], results: ValType[]): { clos: number; fn: number } {
    const key = `${params.map(valKey).join(",")}=>${results.map(valKey).join(",")}`;
    const cached = this.closSigs.get(key);
    if (cached !== undefined) return cached;
    const base = this.mb.recGroup2(`closrec:${key}`, (b) => [
      {
        kind: "struct",
        fields: [{ storage: { kind: "ref", nullable: false, typeIndex: b + 1 }, mutable: false }],
        sub: { supers: [], final: false },
      },
      {
        kind: "func",
        params: [{ kind: "ref", nullable: true, typeIndex: b }, ...params],
        results,
      },
    ]);
    const made = { clos: base, fn: base + 1 };
    this.closSigs.set(key, made);
    return made;
  }

  /** The shared trailing-slot representation for a rest-typed func value's
   * synthesized last parameter — read by BOTH closSigFor (below, the hard/
   * mapType-opt-in arm) and mapTypeSoft's own func arm, so the two never
   * independently drift on what a boxed rest vector looks like. */
  restTrailingValType(): ValType {
    return this.dyn.dynRef();
  }

  /** The pair for an IR func TYPE — honest refusals for unmappable
   * components; a rest-marked type is refused by default unless the
   * caller opts in, and a distinct key covers restAbi "jsval", which
   * only `jsvalRest` callers admit (unit A1): the ISLAND-REST type SPELLS
   * its trailing engine array as its last declared parameter, so its
   * wasm signature is the declared list as it stands — no hidden slot.
   * Only the sites that pass that array explicitly opt in: the value's
   * own representation (mapType/mapTypeSoft), `callValue` (whose IR
   * args carry the arrLit), and the dyn box/thunk pair (which packs the
   * surplus itself). Every fixed-arity caller (static-API callbacks,
   * listeners, the dynCheck adapter) keeps the refusal — calling the
   * closure positionally there would bind a plain argument to the rest
   * slot. */
  closSigFor(
    t: IrType & { kind: "func" },
    loc: SrcLoc | undefined,
    optIn = false,
    jsvalRest = false,
  ): { clos: number; fn: number } | null {
    if (t.rest === true && t.restAbi === "jsval") {
      if (!jsvalRest) {
        this.refuse("type:func-rest-jsval", loc);
        return null;
      }
      const jparams: ValType[] = [];
      for (const p of t.params) {
        const v = this.mapType(p, loc);
        if (v === null) return null;
        jparams.push(v);
      }
      let jresults: ValType[] = [];
      if (t.ret.kind !== "void") {
        const r = this.mapType(t.ret, loc);
        if (r === null) return null;
        jresults = [r];
      }
      return this.closPairFor(jparams, jresults);
    }
    if (t.rest === true && !optIn) {
      this.refuse("type:func-rest", loc);
      return null;
    }
    const params: ValType[] = [];
    for (const p of t.params) {
      const v = this.mapType(p, loc);
      if (v === null) return null;
      params.push(v);
    }
    if (t.rest === true) params.push(this.restTrailingValType());
    let results: ValType[] = [];
    if (t.ret.kind !== "void") {
      const r = this.mapType(t.ret, loc);
      if (r === null) return null;
      results = [r];
    }
    return this.closPairFor(params, results);
  }

  /** The pair for a declared FUNCTION's own signature (soft — pass 1). */
  fnClosPair(fn: WFunction): { clos: number; fn: number } {
    const params = fn.params.map((p) => this.mapTypeSoft(p.type));
    const results = fn.returnType.kind === "void" ? [] : [this.mapTypeSoft(fn.returnType)];
    return this.closPairFor(params, results);
  }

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

  /** One-field mutable box per captured-value representation; ref-typed
   * payloads store nullable (the TDZ-empty state). */
  boxTypeFor(v: ValType): number {
    const storage: ValType = v.kind === "ref" ? { ...v, nullable: true } : v;
    return this.mb.structType([{ storage, mutable: true }]);
  }

  boxRefFor(v: ValType): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.boxTypeFor(v) };
  }

  /** The IR's TDZ contract: the NULL slot IS the sentinel — so a TDZ box
   * over a NON-ref payload rides one extra indirection (a one-field inner
   * struct, the C runtime's pointer-slot shape for tdz scalars). Null
   * when the payload is already a ref (its own nullability serves). */
  tdzInnerFor(v: ValType): number | null {
    return v.kind === "ref" ? null : this.mb.structType([{ storage: v, mutable: false }]);
  }

  /** The box type for a LOCAL — tdz-aware where the plain valtype box is
   * not. Every box site must go through this (a plain boxTypeFor on a
   * tdz scalar would make the read's null test type-invalid). */
  boxTypeForLocal(local: IrLocal): number {
    const soft = this.mapTypeSoft(local.type);
    if (local.tdz !== true) return this.boxTypeFor(soft);
    const inner = this.tdzInnerFor(soft);
    return inner === null
      ? this.boxTypeFor(soft)
      : this.boxTypeFor({ kind: "ref", nullable: true, typeIndex: inner });
  }

  boxRefForLocal(local: IrLocal): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.boxTypeForLocal(local) };
  }

  /** The env struct for a function with captures: code + one box ref per
   * capture, a subtype of the signature's closure struct. */
  envTypeFor(fn: WFunction): number {
    const pair = this.fnClosPair(fn);
    return this.mb.subStructType(
      `env:${fn.name}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        ...(fn.captures ?? []).map((c) => {
          // Capture entries inherit tdz from their LOCAL twin (the IR
          // lists every capture in locals too) — a tdz scalar's box type
          // differs, and env fields must agree with the local slots.
          const local = fn.locals.find((l) => l.id === c.localId);
          const storage =
            local !== undefined ? this.boxRefForLocal(local) : this.boxRefFor(this.mapTypeSoft(c.type));
          return { storage, mutable: false };
        }),
      ],
      pair.clos,
    );
  }

  /* ── the resumable lowering's runtime ───────────────────────────────────
   *
   * One promise struct, one waiter queue, one rejection ledger
   * (promises.ts) — plus the empty OPEN struct every frame shape subtypes,
   * which is what gives every `%<fn>.resume` the same wasm signature and
   * so lets the queue be typed at all. Both are interned on first use, so
   * a module with no promise surface emits neither. */

  frameBaseField: number | null = null;

  frameBaseType(): number {
    this.frameBaseField ??= this.mb.openStructType("%frameBase", []);
    return this.frameBaseField;
  }

  promsField: PromiseBuilder | null = null;

  get proms(): PromiseBuilder {
    this.promsField ??= new PromiseBuilder(this.mb, this.strType, {
      frameBase: () => this.frameBaseType(),
      resumeClos: () => this.resumeClosPair(),
      tags: { f64: EXC_F64, bool: EXC_BOOL, str: EXC_STR, obj: EXC_OBJ },
      errInterval: (c) => this.emitErrIntervalTest(c),
      anyRef: ANY_REF,
      errT: () => this.exc().errT,
      f64ToStr: () => this.f64ToStrHelper(),
      errToStr: () => this.errToStrHelper(),
      out: () => this.ensureHelpers(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      exitDrainFatal: (c) => {
        // library mode: the failure text starts on a clean scratch arena
        if (this.lib !== null) this.libResetScratch(c);
        if (!this.needsExitDrain) return;
        c.i32Const(1);
        c.call(this.proc.exitDrainHelper());
      },
      dispatchOrReport: (c, p, k, fallback) => {
        if (!this.needsUnhandledRejectionDispatch) {
          fallback();
          return;
        }
        this.proc.emitHasUnhandledRejectionListeners(c);
        c.ifVoid();
        // A listener takes over: mark observed (Node's own contract — a
        // rejection is answered for ONCE, whichever channel answers it),
        // box (reason, promise) as dyn, dispatch, and do NOT trap.
        c.localGet(p);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_OBSERVED);
        // RULING P1-R3: this IS the "reported unhandled" moment for a
        // module with a listener registered (the ONLY path that doesn't
        // trap, so the only one where a LATER handler could ever attach)
        // — mark it so promises.ts's subscribe/subscribeHandled can fire
        // rejectionHandled if one attaches later.
        c.localGet(p);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_REPORTED_UNHANDLED);
        this.boxPromiseReasonToDyn(c, p, k);
        // Board #140 (INC-26 B1): S076 RETIRED — box the ACTUAL promise
        // `p` as a DK.PROMISE-kind dyn value (dyn.ts's strictEq already
        // compares DK.PROMISE by DYN_REF — the SAME comparison FUNC-kind
        // dyn values get for their boxed closure; this arm existed,
        // unreached from here, before this fix), never a fresh generic
        // object — two fires of the SAME promise now box to two DIFFERENT
        // $dyn wrappers (boxing is not interned) around the SAME
        // underlying ref, exactly like FUNC's own boundary-artifact
        // shape, so strictEq/Map/WeakMap/Set all see the same identity
        // Node does. The construction is the SAME sequence
        // %w.async's own `Promise.resolve()` dyn-boxing uses
        // (emitter.ts, jsOp:callMethod's "then" receiver path).
        c.i32Const(DK.PROMISE);
        c.f64Const(0);
        c.localGet(p);
        c.structNew(this.dyn.dynT());
        c.call(this.proc.dispatchUnhandledRejection());
        c.else_();
        fallback();
        c.end();
      },
      // RULING P1-R5: called from `drainPendingHandled` (promises.ts),
      // once per queued promise, AFTER the turn's microtask/nextTick
      // drain and BEFORE the unhandled report — Node's own checkpoint-
      // relative rule (measured; supersedes P1-R3's inline-at-attach
      // shape — a register entry was drafted for that shape and then
      // retired, since this is IMPLEMENTED, not a divergence). The
      // read-and-clear of
      // `PROM_REPORTED_UNHANDLED` and the FIFO enqueue both now live in
      // promises.ts itself (pure `promT` field work, no DI needed). A
      // no-op unless `needsRejectionHandledDispatch` (the static prescan).
      fireRejectionHandled: (c, promiseLocal) => {
        if (!this.needsRejectionHandledDispatch) return;
        // Board #140 (INC-26 B1): S076 RETIRED — same DK.PROMISE boxing
        // as dispatchOrReport's own "promise" argument above (dyn.ts's
        // strictEq already compares DK.PROMISE by DYN_REF). `promiseLocal`
        // is promises.ts's own CUR-node-field-0 extraction, passed in.
        c.i32Const(DK.PROMISE);
        c.f64Const(0);
        c.localGet(promiseLocal);
        c.structNew(this.dyn.dynT());
        c.call(this.proc.dispatchRejectionHandled());
      },
      needsRejectionHandled: () => this.needsRejectionHandledDispatch,
      needsListenerLoopTerm: () => this.needsListenerLoopTerm,
      alsCtx: () => (this.alsLive ? this.dc.alsCurGlobal() : null),
    });
    return this.promsField;
  }

  /** The signature EVERY resume has: (frame base) → void. The waiter
   * queue's call_ref goes through this pair, and so does every `closure`
   * node over a resume (the lowering types them the same way). */
  resumeClosPair(): { clos: number; fn: number } {
    return this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.frameBaseType() }], []);
  }

  gensField: GeneratorBuilder | null = null;

  get gens(): GeneratorBuilder {
    this.gensField ??= new GeneratorBuilder(this.mb, {
      frameBase: () => this.frameBaseType(),
      resumeClos: () => this.resumeClosPair(),
      dynRef: () => this.dyn.dynRef(),
      unionBaseRef: () => this.unions.baseRef(),
      mapTypeSoft: (t) => this.mapTypeSoft(t),
      unionArms: (id) => this.unionDef(id).arms,
    });
    return this.gensField;
  }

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

  engine(): NonNullable<typeof this.engineLink> {
    if (this.engineLink === null) throw new Error("emitter bug: an island op in a module that does not carry the engine");
    return this.engineLink;
  }

  /* ── the timer runtime and the loop the host pumps (timers.ts) ────────
   * Interned by the first `timers.*` libCall, so a module with no timer
   * surface emits neither the runtime nor the `_tick` export — and stays
   * byte-identical to what it compiled to before this existed. */

  timersField: TimerBuilder | null = null;

  get timers(): TimerBuilder {
    this.timersField ??= new TimerBuilder(this.mb, {
      voidClos: () => this.closPairFor([], []),
      now: () => {
        if (this.nowFunc === null) {
          // The constructor's prescan and the walk disagreed, which can
          // only mean the scan stopped seeing an IR shape it must see.
          throw new Error("emitter bug: a timer was armed but tsinter.now was never imported");
        }
        return this.nowFunc;
      },
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      // INC-26 P1 (design §4.3(b)): a no-op unless `needsExitDrain` (the
      // static prescan) is true for this module — never `this.proc`'s own
      // lazily-built state, which `tick()`'s construction point happens
      // to make safe to read but which the OTHER three gate sites do not.
      // P1-R2: emitImplicitDrainAndCheck also covers the throwing-listener
      // report (its own needsExitDrain check makes this one redundant but
      // harmless).
      drainAtQuiescence: (c) => this.emitImplicitDrainAndCheck(c),
      // INC-28 U2: an event module's poll phase and its third liveness
      // term (read only when `_loop` is built).
      // INC-29 U1: a net module's poll phase, liveness and closing phase
      // are net.ts's instead (a module with both surfaces refuses).
      ...(this.netModule
        ? {
            poll: (c: Code) => c.call(this.net.pollHelper()),
            netAlive: (c: Code) => c.call(this.net.aliveHelper()),
            closing: (c: Code) => c.call(this.net.closingHelper()),
            closingPending: (c: Code) => c.call(this.net.closingPendingHelper()),
            pending: (c: Code) => c.call(this.net.pendingHelper()),
            pendingQueued: (c: Code) => c.call(this.net.pendingQueuedHelper()),
          }
        : this.cpEventModule
          ? {
              poll: (c: Code) => c.call(this.cpa.pollHelper()),
              childRefLive: () => this.cpa.refLiveGlobal(),
            }
          : this.fetchEvents
            ? {
                // #227: a fetch module's poll phase and liveness (fetch.ts):
                // a request in flight holds the loop.
                poll: (c: Code) => c.call(this.fetch.pollHelper()),
                childRefLive: () => this.fetch.liveGlobal(),
              }
            : {
                // Units G1-G3: neither children nor net handles — the host-
                // event builder's own poll phase and liveness.
                poll: (c: Code) => c.call(this.hev.pollHelper()),
                netAlive: (c: Code) => this.hev.emitAlive(c),
              }),
      // Units G1-G3: a host-event surface beside children, net handles or
      // fetch requests holds the loop too (OR'd into their liveness).
      ...(this.hevModule && (this.netModule || this.cpEventModule || this.fetchEvents)
        ? { extraAlive: (c: Code) => this.hev.emitAlive(c) }
        : {}),
    });
    return this.timersField;
  }

  /* ── the process.nextTick queue (nexttick.ts) ─────────────────────────
   * Interned by the first `process.nextTick` libCall (or, in stage B, the
   * first internal raw-marker producer), so a module that never calls it
   * emits neither the queue nor any extra checkpoint machinery — stays
   * byte-identical to what it compiled to before this existed. */

  /** SEMANTICS.md S155: a console the program puts on globalThis
   * (console-swap.ts). */
  consoleSwapField: ConsoleSwap | null = null;

  get consoleSwap(): ConsoleSwap {
    this.consoleSwapField ??= new ConsoleSwap({
      dyn: this.dyn,
      mb: this.mb,
      code: () => this.fn.code,
      walkExpr: (e) => this.walkExpr(e as WExpr),
      openIf: () => this.openIf(),
      close: () => this.close(),
      emitPendingCheck: () => this.emitPendingCheck(),
      emitFenceFatal: (c, push) => this.emitFenceFatal(c, push, null),
      emitFenceFatalLit: (m) => this.emitFenceFatalLit(m),
      emitSetCellErrorLit: (cls, name, m) => this.emitSetCellErrorLit(cls, name, m, null),
      pushStrLitInto: (c, v) => this.pushStrLitInto(c, v),
      thunk: (name, locals, body) => this.omThunk(name, locals, body),
      boxThunk: (c, th) => this.dyn.boxFn(c, (x) => { x.structNew(this.fnEvalClosMarkerType()); }, (y) => y.refFunc(th), -9, (y) => y.refNull(this.strType), 1, undefined, (y) => y.i32Const(2)),
      acquireScratch: (t) => this.acquireScratch(t),
      releaseScratch: (t, i) => this.releaseScratch(t, i),
      library: this.lib !== null,
      refuse: (kind, loc) => this.refuse(kind, loc),
    });
    return this.consoleSwapField;
  }

  nextTickField: NextTickBuilder | null = null;

  get nextTick(): NextTickBuilder {
    this.nextTickField ??= new NextTickBuilder(this.mb, {
      voidClos: () => this.closPairFor([], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
    });
    return this.nextTickField;
  }

  /* ── the EventEmitter registry (events.ts) ────────────────────────────
   * Interned by the first emitter-rooted class/libCall — a module that
   * never touches node:events pays nothing. See events.ts's own header
   * for the ABI decision this reuses (dyn.ts's thunkSig/dynFnThunk). */

  eventsField: EventsBuilder | null = null;

  get events(): EventsBuilder {
    this.eventsField ??= new EventsBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      thunkSig: () => this.dyn.thunkSig(),
      dynArrRef: () => this.dyn.arrRef(),
      rootRef: () => this.classes.ref(this.classes.info(RUNTIME_EMITTER_CLASS, undefined, false)!),
      rootStruct: () => this.classes.info(RUNTIME_EMITTER_CLASS, undefined, false)!.struct,
      excKind: () => this.exc().kindG,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecPushOne: () => this.vecs.pushOne(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      f64ToStr: () => this.f64ToStrHelper(),
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwCoded: (c, className, name, pushMessage, code) => this.emitSetCellError(c, className, name, pushMessage, code),
      boxStr: (c, pushValue) => this.dyn.boxStr(c, pushValue),
      dynArrBufType: () => this.dynArgsBufType(),
      dynArrStructType: () => this.dynArrStructType(),
      reportUncaught: (c, className, name, pushMessage) => {
        this.emitSetCellError(c, className, name, pushMessage, null);
        c.call(this.reportUncaughtHelper());
      },
      listenerUnwrap: () => this.universalUnwrapFn(),
      dynRef: () => this.dyn.dynRef(),
      thisPush: () => this.dyn.thisPush(),
      thisPop: () => this.dyn.thisPop(),
      callFn: () => this.dyn.callFn(),
    });
    return this.eventsField;
  }

  /* ── the Readable stream state machine (stream.ts) ────────────────────
   * Interned by the first %Readable-rooted class/libCall — a module that
   * never touches node:stream pays nothing. See stream.ts's own header
   * for the scheduling model (nexttick.ts's raw-marker seam) and the
   * emitData ABI decision (events.ts's general dispatch, no new
   * machinery). */

  streamField: StreamBuilder | null = null;

  get stream(): StreamBuilder {
    this.streamField ??= new StreamBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      rootRef: () => this.classes.ref(this.classes.info("%Readable", undefined, false)!),
      rootStruct: () => this.classes.info("%Readable", undefined, false)!.struct,
      bytesRef: () => this.bytesB.bytesRef(),
      strRef: () => this.strRef,
      bytesLength: () => this.bytesB.length(),
      bytesSlice: () => this.bytesB.sliceHelper("u8"),
      bytesFromStrUtf8: () => this.bytesB.fromStrHelper("utf8"),
      bytesNewLen: () => this.bytesB.newLen("u8"),
      bytesBufType: () => this.bytesB.bufType(),
      bytesStructType: () => this.bytesB.bytesType(),
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      excKind: () => this.exc().kindG,
      dynArrRef: () => this.dyn.arrRef(),
      dynArrBufType: () => this.dynArgsBufType(),
      dynArrStructType: () => this.dynArrStructType(),
      dynArrOwn: (c, v, i, why) => this.dyn.arrOwn(c, v, i, why),
      boxBytes: (c, pushPayload) => this.dyn.boxBytes(c, pushPayload),
      pushBytesPayload: (c, pushBytes) => this.dyn.pushNewBytesPayload(c, pushBytes, (cc) => cc.i32Const(1)),
      emitDispatch: () => this.events.emitDispatch(),
      countOf: () => this.events.countOf(),
      hasErrorListeners: () => this.events.hasErrorListeners(),
      errDispatch: () => this.events.errDispatch(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      buildErrorLit: (c, className, name, pushMessage, codeLit) => {
        // The construction half of emitSetCellError, WITHOUT the cell
        // commit — leaves a fresh error VALUE on the stack (stream.ts's
        // own errors, e.g. ERR_STREAM_PUSH_AFTER_EOF, which route through
        // destroy rather than throwing at the push() call site).
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        if (codeLit !== null) this.pushStrLitInto(c, codeLit);
        else c.refNull(this.strType);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      setUncaughtError: (c, pushErr) => {
        // Commits an already-DYNAMICALLY-typed error reference to the
        // exception cell as an uncaught throw — emitDynamicPre's shape,
        // hand-inlined (that method reads `this.fn.code` implicitly and
        // cannot be reused from a standalone helper's own Code buffer).
        // NO SCRATCH LOCAL: this dep is called from stream.ts's own
        // hand-built functions (opError), which have their OWN Code
        // buffer and local numbering — `acquireScratch` allocates against
        // whatever `this.fn` happens to be at MODULE-BUILD time, an
        // unrelated function, which is exactly the "invalid local index"
        // bug this fixes. `pushErr` is always a cheap, side-effect-free
        // field read at every call site (stream.ts's own contract), so
        // evaluating it twice is both safe and avoids the local entirely.
        const exc = this.exc();
        const errInfo = this.classInfo("%Error", undefined);
        if (errInfo === null) throw new Error("wasm emitter bug: %Error has no shape for stream.setUncaughtError");
        pushErr(c);
        c.structGet(errInfo.struct, CLASS_VT);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        pushErr(c);
        c.globalSet(exc.refG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      tryCatchAsError: (c) => {
        // D2: `callRead`'s try/catch equivalent — no scratch locals (the
        // SAME gotcha `setUncaughtError` documents above: this runs
        // inside stream.ts's own hand-built functions, whose local
        // numbering is unrelated to `this.fn` at module-build time).
        // Every intermediate value stays on the wasm operand stack; the
        // cell-clearing globalSets below are self-contained (their own
        // push+store pairs) and never disturb whatever's already
        // sitting on the stack beneath them.
        const exc = this.exc();
        const errRefType: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
        c.globalGet(exc.kindG);
        c.i32Const(EXC_OBJ);
        c.i32Eq();
        c.ifResult(I32);
        c.globalGet(exc.preG);
        this.emitErrIntervalTest(c);
        c.else_();
        c.i32Const(0);
        c.end();
        c.ifResult(errRefType);
        c.globalGet(exc.refG);
        c.refCast(exc.errT);
        this.emitCellClearInto(c);
        c.else_();
        c.refNull(exc.errT);
        c.end();
      },
      enqueueRaw: () => this.nextTick.enqueueRaw(),
      rawFnType: () => this.nextTick.rawFnType(),
      dynRef: () => this.dyn.dynRef(),
      toStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      fromStrByEnc: (encTag) => this.bytesB.fromStrHelper(ENC_NAMES[encTag]!),
      boxStr: (c, pushValue) => this.dyn.boxStr(c, pushValue),
      undefinedDynGlobal: () => this.dyn.undefinedGlobal(),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      excTag: { f64: EXC_F64, bool: EXC_BOOL, str: EXC_STR, ref: EXC_REF, obj: EXC_OBJ },
      errPreOf: (c, pushErr) => {
        // The SAME generic vtable read setUncaughtError's inline body
        // above uses — any Error-hierarchy struct (which is all RS_ERROR
        // can ever hold) shares %Error's CLASS_VT/CI_PRE field layout
        // prefix, so reading through %Error's own struct type index is
        // valid for every dynamic subclass too.
        const errInfo = this.classInfo("%Error", undefined);
        if (errInfo === null) throw new Error("wasm emitter bug: %Error has no shape for stream.errPreOf");
        pushErr(c);
        c.structGet(errInfo.struct, CLASS_VT);
        c.structGet(this.classes.ci(), CI_PRE);
      },
      jsonParse: () => this.json.parse(),
      vecStruct: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.struct,
      vecBufType: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.bufType,
      vecElemVal: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.elemVal,
      voidClos: () => this.closPairFor([], []),
      entryAppend: () => this.events.entryAppend(),
      removeLast: () => this.events.removeLast(),
      dynT: () => this.dyn.dynT(),
      strType: () => this.strType,
      bytesPayloadBytes: (c, pushDyn) => this.dyn.bytesPayloadBytes(c, pushDyn),
      thunkSig: () => this.dyn.thunkSig(),
      reportUncaught: () => this.reportUncaughtHelper(),
      callFn: () => this.dyn.callFn(),
      fromError: () => this.dyn.fromError(),
      toError: () => this.dyn.toError(),
      errThunkSig: () => this.events.errThunkSig(),
      errEntryAppend: () => this.events.errEntryAppend(),
    });
    return this.streamField;
  }

  errThunkFns = new Map<string, number>();

  readThunkFns = new Map<string, number>();

  readonly doneClosFns = new Map<string, { struct: number; fn: number } | null>();

  readonly dynDoneClosFns = new Map<string, { env: number; fn: number } | null>();

  readonly writeThunkFns = new Map<string, number>();
  readonly finalThunkFns = new Map<string, number>();

  readonly destroyThunkFns = new Map<string, number>();

  readonly finThunkFns = new Map<string, number>();

  /** Node's getHighWaterMark TypeError over the rendering `pushRecv`
   * leaves (GH #86 review): fills the cell; the caller checks it. */
  emitHwmInvalid(code: Code, pushRecv: (c: Code) => void): void {
    this.emitSetCellError(code, "%TypeError", "TypeError", (cc) => {
      this.pushStrLitInto(cc, "The property 'options.highWaterMark' is invalid. Received ");
      pushRecv(cc);
      cc.call(this.concatHelper());
    }, "ERR_INVALID_ARG_VALUE");
  }

  /** Node's ERR_UNKNOWN_ENCODING TypeError naming the string `pushName`
   * leaves; fills the cell. */
  emitUnknownEncoding(code: Code, pushName: (c: Code) => void): void {
    this.emitSetCellError(code, "%TypeError", "TypeError", (cc) => {
      this.pushStrLitInto(cc, "Unknown encoding: ");
      pushName(cc);
      cc.call(this.concatHelper());
    }, "ERR_UNKNOWN_ENCODING");
  }

  plainQuotableFunc: number | null = null;

  /** %w.str.plainQuotable(s) → i32: every unit printable ASCII and none
   * of `'` and `\` — util.inspect renders such a string as `'s'`. */
  plainQuotableHelper(): number {
    if (this.plainQuotableFunc !== null) return this.plainQuotableFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [I32]), "%w.str.plainQuotable");
    this.plainQuotableFunc = idx;
    const c = new Code();
    const I = 1;
    const U = 2;
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(0);
    c.arrayLen();
    c.i32GeU();
    c.brIf(1);
    c.localGet(0);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.localTee(U);
    c.i32Const(0x20);
    c.i32LtU();
    c.localGet(U);
    c.i32Const(0x7e);
    c.i32GtU();
    c.i32Or();
    c.localGet(U);
    c.i32Const(0x27);
    c.i32Eq();
    c.i32Or();
    c.localGet(U);
    c.i32Const(0x5c);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(1);
    this.mb.setBody(idx, [I32, I32], c.bytes());
    return idx;
  }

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

  get unionClasses(): UnionClasses {
    this.unionClassesField ??= new UnionClasses(this.mb, this.classUnions, () => this.classes.ci(), {
      unions: () => this.unions,
      classInfo: (name) => this.classes.info(name, undefined, true),
      softType: (t) => this.mapTypeSoft(t),
    });
    return this.unionClassesField;
  }

  /** (tag, payload) on the stack to the union's box: the arm struct, under
   * the most derived class arm the payload belongs to (union-classes.ts). */
  emitArmBox(c: Code, key: string, arms: readonly IrType[], tag: number, struct: number): void {
    c.structNew(struct);
    const refine = this.unionClasses.refine(key, arms, tag);
    if (refine !== null) c.call(refine);
  }

  get unions(): UnionBuilder {
    this.unionsField ??= new UnionBuilder(this.mb, {
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      bytesToStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      strRef: () => this.strRef,
      lit: (c, s) => this.pushStrLitInto(c, s),
      bigTruthy: () => this.big.truthy(),
      bigEq: () => this.big.eq(),
      bigToStr: () => this.big.toStr10(),
    });
    return this.unionsField;
  }

  /* ── the checked-dynamic surface (dyn.ts) ───────────────────────────────
   * One `$dyn` struct with an explicit kind tag, four interned constant
   * boxes, and the dispatch helpers the C runtime spells as scr_dyn_*.
   * Interned by first use, so a module with no `unknown` in it emits
   * neither the type nor a single helper. */

  dynField: DynBuilder | null = null;

  get dyn(): DynBuilder {
    this.dynField ??= new DynBuilder(this.mb, {
      idSlot: this.idKeys,
      ...(this.symModule
        ? {
            sym: {
              symType: () => this.syms.structType(),
              toStr: () => this.syms.toStringHelper(),
              descField: () => this.syms.descField(),
              keyStr: () => this.syms.keyStr(),
              fromKey: () => this.syms.fromKey(),
              isGenuineKey: () => this.syms.isGenuineKey(),
            },
          }
        : {}),
      ...(this.bigModule
        ? {
            big: {
              bigType: () => this.big.bigType,
              truthy: () => this.big.truthy(),
              eq: () => this.big.eq(),
              toStr10: () => this.big.toStr10(),
              toStrRadix: () => this.big.toStrRadix(),
              hash: () => this.big.hash(),
            },
          }
        : {}),
      // INC-29 U1: a net module boxes its Sockets and Servers as HANDLEs.
      // A module holding process.stdout/stderr as values boxes those as
      // HANDLEs too (PS_TAG_*), composed in front of the family's surface.
      ...this.composeProcStreamHandle(this.netModule
        ? {
            handle: this.httpModule
              ? {
                  // INC-29 U2: http's handles (tags 3..6) beside net's.
                  keyGet: () => this.httpTopKeyGetFn(),
                  invoke: (m: string) => this.httpTopInvokeFn(m),
                  keySet: () => this.httpTopKeySetFn(),
                  classNames: [
                    [3, "IncomingMessage"],
                    [4, "ServerResponse"],
                    [5, "ClientRequest"],
                    [6, "Agent"],
                  ] as const,
                }
              : { keyGet: () => this.netHandleKeyGetFn(), invoke: (m: string) => this.netHandleInvokeFn(m) },
            bytesMethods: { bufType: () => this.bytesB.bufType() },
          }
        : this.fetchModule
          ? {
              // #227: a fetch module boxes its Responses, Headers,
              // AbortSignals and ArrayBuffers as HANDLEs (tags 7..10).
              handle: {
                keyGet: () => this.fetch.keyGetFn(),
                invoke: (m: string) => this.fetch.invokeFn(m),
                classNames: FETCH_CLASS_NAMES,
                noun: "fetch value",
                toStringTags: true,
              },
            }
          : {}),
      strRef: () => this.strRef,
      strType: () => this.strType,
      strEq: () => this.strEqHelper(),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwTypeError: (c, pushMessage) =>
        this.emitSetCellError(c, "%TypeError", "TypeError", pushMessage, null),
      arrVec: () => this.dynVecInfo(),
      arrPush: () => this.vecs.pushOne(this.dynVecInfo()),
      arrNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      arraySort: () => this.arraySort,
      strCpAt: () => this.strs.cpAt(),
      errT: () => this.exc().errT,
      errName: () => ERR_NAME,
      errMessage: () => ERR_MESSAGE,
      errCode: () => ERR_CODE,
      errBox: () => ERR_BOX,
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      errStopTest: (c, pushErr) => this.emitErrStopTest(c, pushErr),
      ...(this.mod.errViews !== undefined ? { errView: (c: Code, op: "kind" | "get" | "set" | "keys", pushArgs: (c: Code) => void) => this.errViewCall(c, op, pushArgs) } : {}),
      ...(this.errNamePres().length > 0 ? { errNameTest: (c: Code, pushErr: (c: Code) => void) => this.emitErrStopTest(c, pushErr, true) } : {}),
      ...(this.domexLive ? { errIsDomex: (c: Code, pushErr: (c: Code) => void) => this.emitIsDomexOf(c, pushErr) } : {}),
      ...(this.errProtoNames().size > 0 ? { errProtoDeclares: () => this.errProtoDeclares() } : {}),
      ...(this.classes.meta("%Error") !== undefined ? { errExactKind: () => this.errExactKind() } : {}),
      ...(this.undefSlots ? { holesMade: () => this.holesMadeGlobal() } : {}),
      excKind: () => this.exc().kindG,
      strCmpU16: () => this.strCmpHelper(true),
      strSlice: () => this.strs.slice(),
      strIndexOf: () => this.strs.indexOf(),
      strMatchAt: () => this.strs.matchAt(),
      jsonQuoteStr: () => this.json.quoteStr(),
      toPrecision: () => this.json.toPrecision(),
      toFixed: () => this.json.toFixed(),
      toRadix: () => this.toRadixHelper(),
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesTypeU8: () => this.bytesB.bytesType(),
      bytesEquals: () => this.bytesB.equalsHelper("u8"),
      bytesLen: () => this.bytesB.length(),
      bytesGet: () => this.bytesB.get("u8"),
      bytesSet: () => this.bytesB.setElem("u8"),
      bytesToStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      jsToNumber: () => this.jsToNumberHelper(),
      sameValueF64: () => this.sameValueF64Helper(),
      deqEnter: () => this.deqEnterHelper(),
      deqLeave: () => this.deqLeaveHelper(),
      ...(!this.domexLive && this.fhLive
        ? { fromErrorExtra: (c: Code, errLocal: number, objLocal: number): void => this.emitSysErrPut(c, errLocal, objLocal) }
        : {}),
      ...(this.domexLive
        ? {
            fromErrorExtra: (c: Code, errLocal: number, objLocal: number): void => {
              // A DOMException's `code` crosses as its derived legacy
              // NUMBER and its `cause` crosses as itself (board #187).
              this.emitIsDomexInto(c, errLocal);
              c.ifVoid();
              c.localGet(objLocal);
              this.pushStrLitInto(c, "code");
              this.dynField!.boxNum(c, (x) => {
                x.localGet(errLocal);
                x.structGet(this.exc().errT, ERR_NAME);
                x.call(this.domexCodeHelper());
              });
              c.call(this.dynField!.objPut());
              this.emitDomexHasCauseInto(c, errLocal);
              c.ifVoid();
              c.localGet(objLocal);
              this.pushStrLitInto(c, "cause");
              this.emitDomexCauseInto(c, errLocal);
              c.call(this.dynField!.objPut());
              c.end();
              c.end();
              // #227: "fetch failed" and its kin carry the host's cause
              // (class:fetchCause), which crosses as itself.
              if (this.fhLive) this.emitSysErrPut(c, errLocal, objLocal);
              if (this.fetchModule) {
                const causeT = this.fetchCauseT();
                c.localGet(errLocal);
                c.refTest(causeT);
                c.ifVoid();
                c.localGet(objLocal);
                this.pushStrLitInto(c, "cause");
                c.localGet(errLocal);
                c.refCast(causeT);
                c.structGet(causeT, FETCH_CAUSE + this.errIdhN);
                c.call(this.dynField!.fromError());
                c.call(this.dynField!.objPut());
                c.end();
              }
            },
            // Object.assign's member put onto a DOMException view: the
            // same named refusal as the dyn member write (board #198).
            domexPut: {
              isDomex: (c: Code, dynLocal: number, errLocal: number): void => {
                c.localGet(dynLocal);
                c.call(this.dynField!.toError());
                c.localTee(errLocal);
                c.refIsNull();
                c.ifResult(I32);
                c.i32Const(0);
                c.else_();
                this.emitIsDomexInto(c, errLocal);
                c.end();
              },
              refuseKey: (c: Code, keyLocal: number): void => this.emitDomexMemberRefusalInto(c, keyLocal),
            },
          }
        : {}),
      ...(this.builtinObjLive ? { builtinObjs: true as const } : {}),
      ...(this.builtinObjLive
        ? {
            builtinTables: {
              mapT: (): number => this.builtinTableInfo(false).struct,
              setT: (): number => this.builtinTableInfo(true).struct,
              mapFn: (op: "new" | "size" | "get" | "set" | "has" | "delete" | "clear" | "iterCount" | "iterLive" | "iterKey" | "iterValue" | "iterEnter" | "iterExit"): number => {
                const i = this.builtinTableInfo(false);
                return op === "new" ? this.maps.new_(i) : op === "delete" ? this.maps.deleteM(i) : this.maps[op](i);
              },
              setFn: (op: "new" | "set" | "has" | "delete" | "size"): number => {
                const i = this.builtinTableInfo(true);
                return op === "new" ? this.maps.new_(i) : op === "delete" ? this.maps.deleteM(i) : this.maps[op](i);
              },
            },
          }
        : {}),
      ...(this.viewsLive ? { views: true as const } : {}),
      ...(this.nullProtoLive
        ? {
            nullProtoToStr: (c: Code): void => {
              this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, NULL_PROTO_TOSTR_REFUSAL), null);
            },
          }
        : {}),
      ...(this.accessorsLive
        ? {
            accessors: {
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, ACCESSOR_READ_REFUSAL), null);
              },
            },
          }
        : {}),
      ...(this.objCreateLive
        ? {
            protoLink: {
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, PROTO_LINK_REFUSAL), null);
              },
            },
          }
        : {}),
      ...(this.tplLive ? { tpl: true as const } : {}),
      ...(this.objModelLive ? { objModel: true as const } : {}),
      ...(this.bytesB.levelField() !== null ? { bytesLevel: this.bytesB.levelField()! } : {}),
      ...(this.regexIslandLive
        ? { regex: { reType: () => this.regex.regexType, test: () => this.dynRegexTestHelper() } }
        : {}),
      ...(this.typedDynLive
        ? {
            typed: {
              get: (elem: "u32" | "i32" | "f32" | "f64") => this.bytesB.get(elem),
              set: (elem: "u32" | "i32" | "f32" | "f64") => this.bytesB.setElem(elem),
              refuse: (c: Code, what: string): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, what), null);
              },
            },
          }
        : {}),
      ...(this.bytesCtorLive
        ? {
            bytesCtor: {
              newLen: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.newLen(elem),
              get: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.get(elem),
              set: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.setElem(elem),
            },
          }
        : {}),
      ...(this.urlDynLive
        ? {
            url: {
              urlType: () => this.urlEngine.urlType(),
              getters: [
                ["href", () => this.urlEngine.hrefFn()],
                ["protocol", () => this.urlEngine.protocolFn()],
                ["host", () => this.urlEngine.hostFn()],
                ["hostname", () => this.urlEngine.hostnameFn()],
                ["pathname", () => this.urlEngine.pathnameFn()],
                ["search", () => this.urlEngine.searchFn()],
              ] as const,
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "deep equality over a URL held in a dynamic value is not supported yet"), null);
              },
            },
          }
        : {}),
    });
    if (this.globalBoxLive) {
      this.dynField.globalBoxLive = true;
      this.dynField.consoleDefine = () => this.consoleSwap.defineFn();
    }
    // GH #238: the Error-family prototype objects (identity only)
    if (this.objModelLive) this.dynField.errProtoLive = true;
    // the object store's reserved-key check (dyn.storeKeyGuard)
    if (this.reservedKeysLive) this.dynField.storeGuardLive = true;
    return this.dynField;
  }

  /* ── JSON.parse (json.ts) ──────────────────────────────────────────────
   * A recursive-descent parser over the tier's UTF-16 string, emitted
   * once per module that calls `JSON.parse` and interned by first use. */

  jsonField: JsonBuilder | null = null;

  get json(): JsonBuilder {
    this.jsonField ??= new JsonBuilder(this.mb, {
      ...(this.bigModule ? { bigLive: true } : {}),
      strEq: () => this.strEqHelper(),
      strRef: () => this.strRef,
      strType: () => this.strType,
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      excKind: () => this.exc().kindG,
      clearExc: (c) => this.emitCellClearInto(c),
      newDynVec: (c) => {
        c.f64Const(0);
        c.call(this.vecs.newLen(this.dynVecInfo()));
      },
      dyn: () => this.dyn,
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesGet: () => this.bytesB.get("u8"),
    });
    return this.jsonField;
  }

  /* ── util.inspect (inspect.ts) ─────────────────────────────────────────
   * The append buffer, the UTF-16 measures, the quoting ladder and the
   * leaf renderings; the frontend's synthesized per-type traversals
   * (lower-inspect.ts) drive them through `insp.*` libCalls. Interned by
   * first use, so a module that never inspects anything is byte-identical
   * to what it compiled to before. */

  inspField: InspectBuilder | null = null;

  get insp(): InspectBuilder {
    this.inspField ??= new InspectBuilder(this.mb, {
      ...(this.undefSlots ? { holesMade: () => this.holesMadeGlobal() } : {}),
      ...(this.bigModule ? { big: { bigType: () => this.big.bigType, inspect: () => this.big.inspect() } } : {}),
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      f64ToStr: () => this.f64ToStrHelper(),
      errT: () => this.exc().errT,
      errName: () => ERR_NAME,
      errMessage: () => ERR_MESSAGE,
      errCode: () => ERR_CODE,
      errHead: () => this.errTypedHeadHelper(),
      errCtor: () => this.errTypedCtorHelper(),
      ...(this.fhLive ? { syscall: (c: Code, errLocal: number) => this.emitSysErrSyscallInto(c, errLocal) } : {}),
      dyn: () => this.dyn,
      inspF64: () => this.inspF64Helper(),
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      excKind: () => this.exc().kindG,
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesLen: () => this.bytesB.length(),
      bytesGet: () => this.bytesB.get("u8"),
      strCmpU16: () => this.strCmpHelper(true),
      strTrimEnd: () => this.strs.trim("end"),
      namedTrap: (c, message) => {
        // S058's cycle trap (increment 23 P2b): reuse S007's own
        // "print the reason, then trap" reporter directly on a fresh
        // EXC_STR cell — never returns, uncatchable (nothing checks or
        // rethrows; this call sits deep inside cfValue's own recursion
        // and simply ends the program right here).
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      ...(this.inspHiddenLive ? { showHidden: true as const } : {}),
      ...(this.domexLive
        ? {
            domex: {
              isDomex: (c: Code, slot: number) => this.emitIsDomexInto(c, slot),
              hasCause: (c: Code, slot: number) => this.emitDomexHasCauseInto(c, slot),
              cause: (c: Code, slot: number) => this.emitDomexCauseInto(c, slot),
              head: () => this.domexInspHeadHelper(),
              pending: (c: Code) => c.call(this.reportUncaughtHelper()),
            },
          }
        : {}),
      ...(this.dynValuesLive && this.classes.meta("%Error") !== undefined
        ? {
            errDyn: {
              head: () => this.errInspectHeadHelper(),
              ctorName: () => this.errDynCtorNameHelper(),
              vt: (c: Code) => c.globalGet(this.classes.vtGlobal("%Error")),
              strEq: () => this.strEqHelper(),
              concat: () => this.concatHelper(),
            },
          }
        : {}),
    });
    return this.inspField;
  }

  urlField: UrlBuilder | null = null;

  /** increment 23 P3, rider 2's own builder (a fresh file, per the lead's
   * ruling: the force-emit testability paid for itself twice already this
   * increment). */
  get url(): UrlBuilder {
    this.urlField ??= new UrlBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      // NO `emitUnwind()` here (the SAME gotcha stream.ts's own
      // `setUncaughtError` documents): url.ts's own functions are
      // hand-built via `mb.declareFunc`/`mb.setBody`, never walked as an
      // IrFunction, so `this.fn` is whatever UNRELATED function happens
      // to be "current" at module-build time — `emitUnwind`'s own
      // placeholder-push reads `this.fn.fn.returnType`, the wrong type
      // entirely. `emitSetCellError` alone has no such dependency (pure
      // globals + the passed `c`); url.ts pushes its OWN return-type-
      // correct placeholder and `return_`s itself, right where it is
      // already about to for every other may-throw site in that file.
      setCellError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
    });
    return this.urlField;
  }

  urlEngineField: UrlEngine | null = null;
  idnaField: IdnaBuilder | null = null;

  /** INC-29 U3: the WHATWG URL engine (url-whatwg.ts, Node's ada) and
   * its domain-to-ASCII (url-idna.ts). */
  get urlEngine(): UrlEngine {
    this.urlEngineField ??= new UrlEngine(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      excKind: () => this.exc().kindG,
      decodeUriComponent: () => this.uri.decodeUriComponentHelper(),
      resolve1: () => this.urlResolve1Fn(),
      strVec: () => this.strVecInfo(),
      strVecVec: () => this.vecInfoFor(arrayOf(arrayOf(STRING)) as IrType & { kind: "array" }, undefined)!,
      idnaToAscii: () => this.idna.toAsciiFn(),
    });
    return this.urlEngineField;
  }

  qsField: QsBuilder | null = null;

  /** node:querystring (querystring.ts, Node's lib/querystring.js). */
  get qs(): QsBuilder {
    this.qsField ??= new QsBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      url: () => this.urlEngine,
      lit: (c, s) => this.pushStrLitInto(c, s),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      excKind: () => this.exc().kindG,
      f64ToStr: () => this.f64ToStrHelper(),
      dyn: () => this.dyn,
    });
    return this.qsField;
  }

  get idna(): IdnaBuilder {
    this.idnaField ??= new IdnaBuilder(this.mb, () => this.urlEngine.B8);
    return this.idnaField;
  }

  dynCoerceIdx: number | null = null;

  dynToNumberIdx: number | null = null;

  dynToPrimNumIdx: number | null = null;

  urlResolve1Idx: number | null = null;

  uriField: UriBuilder | null = null;

  /** INC-25 pass P5's own builder (uri.ts) — the "str.*" URI-codec/
   * base64 family, a structurally new subsystem (CP1 §8), distinct from
   * url.ts's file-URL parser above despite both throwing the tier's
   * "no URIError class, throw by literal name" shape. */
  get uri(): UriBuilder {
    this.uriField ??= new UriBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwError: (c, className, name, pushMessage) => this.emitSetCellError(c, className, name, pushMessage, null),
      hexVal: () => this.url.hexValHelper(),
      dynRef: () => this.dyn.dynRef(),
      dynToStr: () => this.dyn.toStr(),
    });
    return this.uriField;
  }

  dateField: DateBuilder | null = null;

  /** INC-25 pass P6's own builder (date.ts) — `date.toISOString` /
   * `date.parseGetTime` / `date.utc`'s shared civil-calendar arithmetic
   * and the parser's own two grammars. `intl.numFormatEnUs` and
   * `perf.now` are NOT here — they follow `toExponentialHelper`'s own
   * precedent (private emitter.ts methods, sharing numfmt.ts's d2d /
   * ensureRyuTables, and a 3-instruction inline for perf.now — CP1 §(j)). */
  get date(): DateBuilder {
    this.dateField ??= new DateBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      tzCall: () => this.tzCallFunc,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
    });
    return this.dateField;
  }

  procField: ProcessBuilder | null = null;

  /** INC-26 pass P1's own builder (process.ts) — the argv/env snapshot,
   * the 'exit' listener list and its drain. Structurally new (its own
   * `cached()` memo, its own `%w.proc.*` prefix), sharing the module's
   * existing string-vec machinery (arrayOf(STRING)'s VecInfo) rather than
   * inventing a second array representation. */
  /** SEMANTICS.md S118: the host OS's signal and errno numbers, by name
   * (ostables.ts). */
  osField: OsTablesBuilder | null = null;
  get os(): OsTablesBuilder {
    this.osField ??= new OsTablesBuilder(this.mb, {
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      hostNumFunc: () => this.hostNumFuncOrThrow(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
    });
    return this.osField;
  }

  get proc(): ProcessBuilder {
    this.procField ??= new ProcessBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      strEq: () => this.strEqHelper(),
      hostStrFunc: () => this.hostStrFuncOrThrow(),
      hostNumFunc: () => this.hostNumFuncOrThrow(),
      exitFunc: () => this.exitFuncOrThrow(),
      killFunc: () => this.killFuncOrThrow(),
      chdirFunc: () => this.chdirFuncOrThrow(),
      umaskFunc: () => this.umaskFuncOrThrow(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      osSignalByName: () => this.os.signalByNameHelper(),
      osSignalNum: (c, name) => this.os.emitSignalNum(c, name),
      enqueueRaw: () => this.nextTick.enqueueRaw(),
      rawFnType: () => this.nextTick.rawFnType(),
      defaultReportHelper: () => this.defaultWarningReportHelper(),
      toInt32: () => this.toInt32Helper(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      stringVecInfo: () => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecGet: () => this.vecs.getFlat(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSet: () => this.vecs.set(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecPushOne: () =>
        this.vecs.pushOne(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSplice: () =>
        this.vecs.splice(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      closPairFor: (params, results) => this.closPairFor(params, results),
      dynRef: () => this.dyn.dynRef(),
      dynPathT: () => this.dyn.pathT(),
      dynStrictEq: () => this.dyn.strictEq(),
      rejCheckHelper: () => {
        const t: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const idx = this.dynCheckHelper(t, undefined);
        if (idx === null) throw new Error("emitter bug: (dyn,dyn)=>void has no dynCheck representation");
        return idx;
      },
      // RULING P1-R3: the (dyn)=>void checker rejectionHandled's listener
      // needs — rejCheckHelper's own shape, one parameter narrower.
      rejHandledCheckHelper: () => {
        const t: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const idx = this.dynCheckHelper(t, undefined);
        if (idx === null) throw new Error("emitter bug: (dyn)=>void has no dynCheck representation");
        return idx;
      },
      excCell: () => {
        const exc = this.exc();
        return { kindG: exc.kindG, f64G: exc.f64G, refG: exc.refG, preG: exc.preG, refType: ANY_REF };
      },
    });
    return this.procField;
  }

  pathField: PathBuilder | null = null;

  /** INC-26 pass P2's own builder (path.ts) — scr_path.c's posix/win32
   * families, transcribed. Structurally new (its own `cached()` memo,
   * its own `%w.path.*` prefix). `readHostStr` reuses process.ts's
   * existing accessor for the ONE cwd read `resolve`/`win32Resolve`
   * need (D2 ERRATUM 1 — path.ts owns the once-per-instantiation
   * memo, process.ts itself has no cwd cache); the string-vec deps are
   * the SAME `arrayOf(STRING)` VecInfo process.ts's argv already uses. */
  get path(): PathBuilder {
    this.pathField ??= new PathBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      readHostStr: () => this.proc.readHostStr(),
      strEq: () => this.strEqHelper(),
      emitIsWin32: (c) => this.os.emitPlatformIs(c, PLATFORM_ID_WIN32),
      stringVecInfo: () => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecGet: () => this.vecs.getFlat(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecSet: () => this.vecs.set(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
    });
    return this.pathField;
  }

  fsField: FsBuilder | null = null;

  /** INC-26 pass P4's own builder (fs.ts) — the fs core: 13 fs.* keys
   * behind ONE `fsCall` effect-dispatcher import, its own errno table
   * (the THIRD, sharing no number space with kill's or chdir's), the
   * two-slot staging, the length-op retry contract. `throwCoded` wires
   * `emitSetCellErrorCoded` (this pass's minimal sibling of
   * `emitSetCellError` — CP1 delta (a)); `fsCallFunc` takes the op number
   * ONLY so the "never imported" message can name it. */
  get fs(): FsBuilder {
    this.fsField ??= new FsBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      fsCallFunc: (op) => this.fsCallFuncOrThrow(op),
      watchCallFunc: () => {
        if (this.watchCallFunc === null) throw new Error("emitter bug: fs.watch was reached but tsinter.watchCall was never imported");
        return this.watchCallFunc;
      },
      checkNul: () => this.cp.checkNulHelper(),
      hasNul: () => this.cp.hasNulHelper(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      throwSysErr: (c, message, code, syscall) => this.emitSetCellSysErr(c, message, code, syscall),
      // INC-26 P5 (readFileSyncBytes/writeFileSyncBytes) — the SAME
      // bytes-array surface StreamBuilder's own deps already inject
      // (this.bytesB, typedarrays.ts's BytesBuilder), for the FIRST byte
      // payload in slot B (CP1 delta 29286fa4, P4's own R-3 axis finally
      // exercised with an odd byte length).
      bytesRef: () => this.bytesB.bytesRef(),
      bytesType: () => this.bytesB.bytesType(),
      bytesNewLen: () => this.bytesB.newLen("u8"),
      bytesSetElem: () => this.bytesB.setElem("u8"),
      bytesGetElem: () => this.bytesB.get("u8"),
      bytesLength: () => this.bytesB.length(),
    });
    return this.fsField;
  }

  fslField: FsLaddersBuilder | null = null;

  /** INC-26 pass P6's own builder (fs-ladders.ts) — the fs argument-
   * validation ladders: PathBuilder's shape (its own `cached()` memo,
   * its own `%w.fsl.*` prefix). All twelve keys are built: fs.
   * toUnixTimestamp, fs.existsChk, fs.mkdtempChk, fs.mkdtempSyncChk,
   * fs.readFileChk, fs.opendirChk, fs.watchFileChk, fs.streamOptsChk,
   * fs.readChk, fs.lchmodChk, fs.lchmodSyncChk, fsp.lchmodChk (the last
   * built inline in this file's own dispatch, not through this getter —
   * see the "fsp.lchmodChk" case's own comment for why). */
  get fsl(): FsLaddersBuilder {
    this.fslField ??= new FsLaddersBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strType: () => this.strType,
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      arrRef: () => this.dyn.arrRef(),
      strToNum: () => this.strToNumHelper(),
      wallClockFunc: () => this.wallClockFuncOrThrow(),
      specificType: () => this.dyn.specificType(),
      concat: () => this.concatHelper(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      setCellError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit),
      boxBool: (c, pushValue) => this.dyn.boxBool(c, pushValue),
      undefinedGlobal: () => this.dyn.undefinedGlobal(),
      callFn: () => this.dyn.callFn(),
      arrPush: () => this.dyn.arrPush(),
      dynArrNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      existsSyncHelper: () => this.fs.existsSyncHelper(),
      setTimeout: () => this.timers.setTimeout(),
      voidClosPair: () => this.closPairFor([], []),
      // board #155 (rev-29's CP1 review N-1): the SAME "print the reason,
      // then trap" primitive inspect.ts's own `namedTrap` dep uses for
      // S058 (assembler/errors/uncaught.ts's reportUncaughtHelper on a fresh EXC_STR cell).
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      objT: () => this.dyn.objT(),
      objRef: () => this.dyn.objRef(),
      objGet: () => this.dyn.objGet(),
      entriesArrayType: () => this.dyn.entriesArrayType(),
      entryT: () => this.dyn.entryT(),
      entryRef: () => this.dyn.entryRef(),
      guardCell: (c: Code) => this.dyn.guardCell(c),
      strEq: () => this.strEqHelper(),
      isEncoding: () => this.bytesB.isEncodingHelper(),
      numReceived: () => this.bytesB.numReceivedHelper(),
      jsToNumber: () => this.jsToNumberHelper(),
      toInt32: () => this.toInt32Helper(),
      notFn: () => this.dyn.notFn(),
      mkdtempSyncHelper: () => this.fs.mkdtempSyncHelper(),
      bytesLength: () => this.bytesB.length(),
      bytesPayloadT: () => this.dyn.bytesPayloadT(),
    });
    return this.fslField;
  }

  /** Print `message` as the uncaught report and stop (the builders'
   * `namedTrap`). */
  emitNamedTrap(c: Code, message: string): void {
    const exc = this.exc();
    this.pushStrLitInto(c, message);
    c.globalSet(exc.refG);
    c.i32Const(EXC_STR);
    c.globalSet(exc.kindG);
    c.call(this.reportUncaughtHelper());
  }

  /** SEMANTICS.md S118: a surface whose Node behaviour on OS `id` the tier
   * does not model yet stops there by name, never silently differs. */
  emitUnsupportedOn(c: Code, id: number, what: string): void {
    this.os.emitUnsupportedOn(c, id, what, (cc, m) => this.emitNamedTrap(cc, m));
  }

  /** process.env.NAME = v / delete process.env.NAME in a module that reads
   * local time (SEMANTICS.md S113): the write, then — when NAME is "TZ" —
   * tzCall ZONE with the new value (len -1 for a delete), because Node
   * re-reads its zone when TZ is assigned or deleted. */
  emitEnvWriteWithZone(code: Code, keyExpr: IrExpr, valueExpr: IrExpr | null): void {
    const KEY = this.acquireScratch(this.strRef);
    const VALUE = this.acquireScratch(this.strRef);
    this.walkExpr(keyExpr);
    code.localSet(KEY);
    if (valueExpr !== null) {
      this.walkExpr(valueExpr);
      code.localSet(VALUE);
      code.localGet(KEY);
      code.localGet(VALUE);
      code.call(this.proc.envSet());
    } else {
      code.localGet(KEY);
      code.call(this.proc.envUnset());
    }
    code.localGet(KEY);
    this.pushStrLitInto(code, "TZ");
    code.call(this.strEqHelper());
    code.ifVoid();
    if (valueExpr !== null) {
      const LEN = this.acquireScratch(I32);
      code.localGet(VALUE);
      code.call(this.stageStrUtf16Helper());
      code.localSet(LEN);
      code.i32Const(TZ_OP_ZONE);
      code.f64Const(0);
      code.globalGet(this.cursorGlobal); // the staged value (chdir's shape)
      code.localGet(LEN);
      this.releaseScratch(I32, LEN);
    } else {
      code.i32Const(TZ_OP_ZONE);
      code.f64Const(0);
      code.i32Const(0);
      code.i32Const(-1);
    }
    code.call(this.tzCallFunc!);
    // ZONE answers 0; anything else is the host's failure (abi.ts).
    code.f64Const(0);
    code.f64Ne();
    code.ifVoid();
    this.date.emitTzHostFailure(code);
    code.end();
    code.end();
    this.releaseScratch(this.strRef, VALUE);
    this.releaseScratch(this.strRef, KEY);
  }

  cpField: ChildProcBuilder | null = null;

  /** INC-28 U1's own builder (childproc.ts) — child_process's synchronous
   * surface behind ONE `cpCall` import: the request and result records,
   * the run helper, the family wrappers and type:spawnRes. */
  get cp(): ChildProcBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.cpField ??= new ChildProcBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      cpCallFunc: () => this.cpCallFuncOrThrow(),
      writeFunc: () => this.writeFunc,
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      osErrnoName: () => this.os.errnoNameHelper(),
      osSignalName: () => this.os.signalNameHelper(),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      stringVecRef: () => this.vecs.vecRef(strVec()),
      stringVecLen: (c) => c.structGet(strVec().struct, LEN),
      stringVecGet: () => this.vecs.getFlat(strVec()),
      bytesRef: () => this.bytesB.bytesRef(),
      bytesFromStrUtf8: () => this.bytesB.fromStrHelper("utf8"),
      bytesLength: () => this.bytesB.length(),
      bytesGetElem: () => this.bytesB.get("u8"),
      bytesNewLen: () => this.bytesB.newLen("u8"),
      bytesSetElem: () => this.bytesB.setElem("u8"),
      bytesToStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      newErrorCoded: (c, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(c, "Error");
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      inspectStr: () => this.insp.str(),
      killSignalByName: () => this.proc.killSignalByNameHelper(),
      envPairs: () => this.proc.envPairs(),
    });
    return this.cpField;
  }

  /** INC-28 U3: node:string_decoder's three pure functions (strdec.ts). */
  strdecField: StrdecBuilder | null = null;

  get strdec(): StrdecBuilder {
    this.strdecField ??= new StrdecBuilder(this.mb, {
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      toStr: (enc) => this.bytesB.toStrHelper(enc),
    });
    return this.strdecField;
  }

  /* ── INC-29 U1 — node:net (net.ts; abi.ts netCall, evPoll source 2) ── */

  netField: NetBuilder | null = null;

  /** The net builder (net.ts): net.Server and net.Socket. */
  get net(): NetBuilder {
    this.netField ??= new NetBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      netCallFunc: () => this.netCallFuncOrThrow(),
      evPollFunc: () => this.evPollFuncOrThrow(),
      // Units G1-G3: the host-event sources, dispatched from the poll phase.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      codeName: () => this.cp.codeNameHelper(),
      osErrnoNum: (c, name) => this.os.emitErrnoNum(c, name),
      osErrnoMessage: () => this.os.errnoMessageHelper(),
      defaultHwm: () => this.os.defaultHwmHelper(),
      stageRun: () => this.cp.stageRunHelper(),
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      throwStack: (c) => {
        const exc = this.exc();
        const tmp = this.netThrowTmpGlobal();
        c.globalSet(tmp);
        c.globalGet(tmp);
        c.globalSet(exc.refG);
        c.globalGet(tmp);
        c.structGet(exc.errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8"),
      numReceived: () => this.bytesB.numReceivedHelper(),
      inspectStr: () => this.insp.str(),
      dynRef: () => this.dyn.dynRef(),
      attemptCheck: () => this.emitNetAttemptCheckFn(),
      // INC-29 U2: an http module's sockets and servers carry http.ts's
      // fields and behaviours.
      ...(this.httpModule
        ? {
            http: {
              consumedRead: () => this.http.consumedReadFn(),
              preClose: () => this.http.preCloseFn(),
              setTimeoutHandle: () => this.timers.setTimeoutHandle(),
              clearTimer: () => this.timers.clear(),
              refreshTimer: () => this.timers.refresh(),
              unrefTimer: () => this.timers.refOp(false),
            },
          }
        : {}),
      // INC-29 U4: a TLS module's sockets carry their TLS state (tls.ts),
      // a dgram module's handle table its UDP sockets (dgram.ts).
      ...(this.tlsModule ? { tls: { event: () => this.tls.eventFn(), hold: () => this.tls.holdFn() } } : {}),
      ...(this.dgramModule
        ? { dgram: { type: () => this.dgram.udpT(), event: () => this.dgram.eventFn(), alive: () => this.dgram.aliveFn() } }
        : {}),
    });
    return this.netField;
  }

  tlsField: TlsBuilder | null = null;

  /** INC-29 U4: the TLS builder (tls.ts). */
  get tls(): TlsBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.tlsField ??= new TlsBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      strEq: () => this.strEqHelper(),
      tlsCallFunc: () => {
        if (this.tlsCallFunc === null) throw new Error("emitter bug: a TLS key was reached but tsinter.tlsCall was never imported");
        return this.tlsCallFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(this.exc().errT);
      },
      throwStack: (c) => this.emitThrowStackTop(c),
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8"),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
      numReceived: () => this.bytesB.numReceivedHelper(),
      inspectStr: () => this.insp.str(),
      inspectDyn: () => this.insp.dyn(),
      formatJ: () => this.json.formatJ(),
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      objT: () => this.dyn.objT(),
      objGet: () => this.dyn.objGet(),
      truthy: () => this.dyn.truthy(),
      specificType: () => this.dyn.specificType(),
      dynBytes: () => this.tlsDynBytesFn(),
      dynArr: () => dynArrX(this.dyn),
      strVec: () => {
        const v = strVec();
        return { struct: v.struct, bufType: v.bufType };
      },
      caSet: this.caSetModule,
      x509: () => this.x509,
    });
    return this.tlsField;
  }

  x509Field: X509Builder | null = null;

  /** The module's one X509Builder (tls.ts and crypto.ts share it). */
  get x509(): X509Builder {
    this.x509Field ??= new X509Builder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
    });
    return this.x509Field;
  }

  cryptoField: CryptoBuilder | null = null;

  /** node:crypto's builder (crypto.ts). */
  get crypto(): CryptoBuilder {
    this.cryptoField ??= new CryptoBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      x509: () => this.x509,
      toStr: (enc) => this.bytesB.toStrHelper(enc),
      randomFunc: () => {
        if (this.randomFunc === null) throw new Error("emitter bug: a crypto random key was reached but tsinter.random was never imported");
        return this.randomFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
    });
    return this.cryptoField;
  }

  zlibField: ZlibBuilder | null = null;

  /** zlib.deflateSync / zlib.inflateSync's builder (zlib.ts). */
  get zlib(): ZlibBuilder {
    this.zlibField ??= new ZlibBuilder(this.mb, {
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
    });
    return this.zlibField;
  }

  dgramField: DgramBuilder | null = null;

  /** INC-29 U4: the dgram builder (dgram.ts). */
  get dgram(): DgramBuilder {
    this.dgramField ??= new DgramBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      netCallFunc: () => this.netCallFuncOrThrow(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      msgClos: () => this.closPairFor([this.bytesB.bytesRef(), this.strVal, this.strVal, F64, F64], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(this.exc().errT);
      },
      throwStack: (c) => this.emitThrowStackTop(c),
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8"),
      strToNumber: () => this.strToNumHelper(),
      specificType: () => this.dyn.specificType(),
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      dynBytes: () => this.tlsDynBytesFn(),
      dynArr: () => dynArrX(this.dyn),
    });
    return this.dgramField;
  }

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

  /** The http builder (http.ts). */
  get http(): HttpBuilder {
    const errRef = (): ValType => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT });
    this.httpField ??= new HttpBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      strEq: () => this.strEqHelper(),
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([errRef()], []),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      reqResClos: () => this.closPairFor([this.http.incRef(), this.http.resRef()], []),
      incClos: () => this.closPairFor([this.http.incRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      checkpoint: (c) => this.emitCheckpoint(c),
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      throwStack: (c) => {
        const exc = this.exc();
        const tmp = this.netThrowTmpGlobal();
        c.globalSet(tmp);
        c.globalGet(tmp);
        c.globalSet(exc.refG);
        c.globalGet(tmp);
        c.structGet(exc.errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      strToBytes: (enc) => this.bytesB.fromStrHelper(enc),
      setTimeoutHandle: () => this.timers.setTimeoutHandle(),
      setInterval: () => this.timers.setInterval(),
      clearTimer: () => this.timers.clear(),
      unrefTimer: () => this.timers.refOp(false),
      now: () => this.nowFuncOrThrow(),
      wallClock: () => this.wallClockFuncOrThrow(),
      inspectStr: () => this.insp.str(),
      inspectStrArr: () => this.httpInspectStrArrFn(),
      numReceived: () => this.bytesB.numReceivedHelper(),
      registerLate: (build) => this.lateBuilds.push(build),
      strToNumber: () => this.strToNumHelper(),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
      toLowerCase: () => this.casing.toLowerCase(),
      // INC-29 U4: https's client dials through tls.connect (tls.ts).
      ...(this.tlsModule ? { tls: { agentConnect: () => this.tls.agentConnectFn(), tlsoT: () => this.tls.tlsoT() } } : {}),
    });
    return this.httpField;
  }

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

  /** Units G1-G3's builder (hostev.ts): process signal listeners and the
   * host-event sources' shared dispatcher. */
  get hev(): HostEvBuilder {
    this.hevField ??= new HostEvBuilder(this.mb, {
      evPollFunc: () => this.evPollFuncOrThrow(),
      sigCallFunc: () => {
        if (this.sigCallFunc === null) throw new Error("emitter bug: a signal listener was reached but tsinter.sigCall was never imported");
        return this.sigCallFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      signals: this.hevSignals,
      watch: this.hevWatch,
      watchCallFunc: () => {
        if (this.watchCallFunc === null) throw new Error("emitter bug: fs.watch was reached but tsinter.watchCall was never imported");
        return this.watchCallFunc;
      },
      watchStart: () => this.fs.watchStartHelper(),
      watchError: () => this.fs.watchErrorHelper(),
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      strClos: () => this.closPairFor([this.strVal], []),
      stdin: this.hevStdin,
      stdinCallFunc: () => {
        if (this.stdinCallFunc === null) throw new Error("emitter bug: process.stdin was reached but tsinter.stdinCall was never imported");
        return this.stdinCallFunc;
      },
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      excObjKind: EXC_OBJ,
      writeStdout: (c) => {
        const h = this.ensureHelpers();
        c.call(h.stage);
        c.i32Const(FD_STDOUT);
        c.call(h.flush);
      },
      strdecWrite: () => this.strdec.writeHelper(),
      strdecNext: () => this.strdec.nextHelper(),
      concat: () => this.concatHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      nowFunc: () => {
        if (this.nowFunc === null) throw new Error("emitter bug: a host-event module without tsinter.now");
        return this.nowFunc;
      },
    });
    return this.hevField;
  }

  /** INC-28 U2's builder (childasync.ts) — spawn's asynchronous surface:
   * the ChildProcess value, the SPAWN request, the poll phase. */
  get cpa(): ChildAsyncBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.cpaField ??= new ChildAsyncBuilder(this.mb, {
      strRef: () => this.strRef,
      cpCallFunc: () => this.cpCallFuncOrThrow(),
      evPollFunc: () => this.evPollFuncOrThrow(),
      // Units G1-G3: the host-event sources, dispatched from the poll phase.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
      writeFunc: () => this.writeFunc,
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      stringVecRef: () => this.vecs.vecRef(strVec()),
      stringVecLen: (c) => c.structGet(strVec().struct, LEN),
      stringVecGet: () => this.vecs.getFlat(strVec()),
      envPairs: () => this.proc.envPairs(),
      stageRun: () => this.cp.stageRunHelper(),
      checkFile: () => this.cp.checkFileHelper(),
      checkArgs: () => this.cp.checkArgsHelper(),
      checkCwdEnv: () => this.cp.checkCwdEnvHelper(),
      codeName: () => this.cp.codeNameHelper(),
      signalName: () => this.cp.signalNameHelper(),
      osErrnoNum: (c, name) => this.os.emitErrnoNum(c, name),
      concat: () => this.concatHelper(),
      throwCoded: (c, className, name, pushMessage, pushCode) => this.emitSetCellErrorCoded(c, className, name, pushMessage, pushCode),
      newErrorCoded: (c, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(c, "Error");
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      voidClos: () => this.closPairFor([], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      exitClos: () => this.closPairFor([I32, F64, I32], []),
      errorClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      pipes: this.pipeModule,
      bytesType: () => this.bytesB.bytesType(),
      bufType: () => this.bytesB.bufType(),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      toUpperCase: () => this.casing.toUpperCase(),
      killSignalByName: () => this.proc.killSignalByNameHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
    });
    return this.cpaField;
  }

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

  /** The ARR payload's vector info — the SAME interning a static
   * `dyn[]` would get (`vecKeyFor` answers "dyn" for a dyn element), so
   * the two can never become distinct types by accident. */
  dynVecInfo(): VecInfo {
    const elem = this.dyn.dynRef();
    return this.vecs.info("dyn", elem, elem, "ref");
  }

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

  unionDef(unionId: string): IrUnionDef {
    const def = this.unionsById.get(unionId);
    if (def === undefined) throw new Error(`unknown union ${unionId}`);
    return def;
  }

  /** The payload subtype for one (union, arm) — null (refusal recorded)
   * when the ARM's representation is out of tier. */
  unionArmStruct(unionId: string, tag: number, loc: SrcLoc | undefined): number | null {
    const def = this.unionDef(unionId);
    const arm = def.arms[tag];
    if (arm === undefined) throw new Error(`union ${unionId} has no arm ${tag}`);
    const val = this.mapType(arm, loc);
    if (val === null) return null;
    return this.unions.armStruct(unionId, tag, val);
  }

  /** Resolves every arm for one dispatch helper, gating exactly the arms
   * whose PAYLOAD that helper reads: truthiness reads scalar/string
   * payloads only (object arms are just true — a class-armed union still
   * truth-tests in-tier), equality reads every non-unit payload (ref-arm
   * identity), ToString is frontend-fenced to unit/string/f64/bool arms
   * (bytes, which the C runtime formats, refuses with its own tag). */
  unionArmReps(unionId: string, need: "truthy" | "eq" | "toStr", loc: SrcLoc | undefined): UnionArmRep[] | null {
    const def = this.unionDef(unionId);
    const reps: UnionArmRep[] = [];
    for (let i = 0; i < def.arms.length; i++) {
      const arm = def.arms[i]!;
      if (arm.kind === "undefinedT" || arm.kind === "nullT") {
        reps.push({ kind: arm.kind === "undefinedT" ? "undefined" : "null", struct: null });
        continue;
      }
      if (arm.kind === "f64" || arm.kind === "bool" || arm.kind === "string") {
        // Scalar/string arms always map; the struct is never null here.
        reps.push({ kind: arm.kind, struct: this.unionArmStruct(unionId, i, loc) });
        continue;
      }
      // A bigint arm is a value, not an object: truthiness, equality and
      // ToString all read it (bigint.ts).
      if (arm.kind === "bigint") {
        reps.push({ kind: "bigint", struct: this.unionArmStruct(unionId, i, loc) });
        continue;
      }
      if (need === "toStr") {
        // The frontend fences union ToString to unit/string/f64/bool
        // arms plus bytes (lowerUnionToStringCall's own `elem === "u8"`
        // gate, so a non-u8 arm reaching here would itself be a frontend
        // fence breach — never observed, defended below). A bytes arm's
        // rendering is the SAME utf8-decode `scr_bytes_to_str` gives every
        // other backend UNCONDITIONALLY (no isBuffer distinction exists
        // at this layer — see unions.ts's toStr doc): this tier's union
        // ToString has never carried a Buffer-vs-plain-Uint8Array flag,
        // on any backend, so wasm simply matches C/LLVM's existing,
        // already-oracle-checked stance rather than inventing a new one.
        if (arm.kind === "bytes") {
          if (arm.elem !== "u8") {
            throw new Error(`ToString over a union bytes<${arm.elem}> arm (frontend fence breached)`);
          }
          reps.push({ kind: "bytes", struct: this.unionArmStruct(unionId, i, loc) });
          continue;
        }
        // Class arms MAP now, so a breach here would build a helper with
        // no rendering for the arm instead of failing the fence. Object
        // rendering is the inspect surface's work; refuse by name.
        if (arm.kind === "object") {
          this.refuse("union:toStr:object", loc);
          return null;
        }
        throw new Error(`ToString over a union ${arm.kind} arm (frontend fence breached)`);
      }
      if (need === "truthy") {
        // Every object arm is truthy without a payload read — except
        // jsval, whose truthiness asks the engine.
        if (arm.kind === "jsval") {
          this.refuse("type:jsval", loc);
          return null;
        }
        reps.push({ kind: "ref", struct: null });
        continue;
      }
      // eq: ref-arm pointer identity needs the payload representation.
      const struct = this.unionArmStruct(unionId, i, loc);
      if (struct === null) return null;
      reps.push({ kind: "ref", struct });
    }
    return reps;
  }

  unionTruthyHelper(unionId: string, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "truthy", loc);
    return reps === null ? null : this.unions.truthy(unionId, reps);
  }

  unionEqHelper(unionId: string, sameValue: boolean, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "eq", loc);
    return reps === null ? null : this.unions.eq(unionId, reps, sameValue);
  }

  unionToStrHelper(unionId: string, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "toStr", loc);
    return reps === null ? null : this.unions.toStr(unionId, reps);
  }

  /** The tag of `t` among a union's canonical arms (typeEquals — ids for
   * records/unions, structure for the rest), or -1. */
  unionArmTag(unionId: string, t: IrType): number {
    return this.unionDef(unionId).arms.findIndex((a) => typeEquals(a, t));
  }

  /** The undefined arm's tag — the optional-chain short-circuit value and
   * the pop/shift empty answer both need it. */
  undefinedArmTag(unionId: string): number {
    return this.unionDef(unionId).arms.findIndex((a) => a.kind === "undefinedT");
  }

  /* ── classes ────────────────────────────────────────────────────────────
   * One wasm struct per emitted class, subtyped along the source
   * hierarchy, with preorder intervals carried as data (classes.ts is the
   * design doc). Built lazily like every other family here — a module
   * that never touches a user class pays nothing, and the builder's
   * constructor runs the shared class-graph numbering. */

  classesField: ClassBuilder | null = null;

  get classes(): ClassBuilder {
    // The graph is numbered over the WHOLE module, never the reachable
    // subset: intervals must agree with the native lanes', and this
    // builder is first touched during pass 1 (a class-typed parameter),
    // when the reachable declaration table is still filling.
    this.classesField ??= new ClassBuilder(
      this.mb,
      asIrModule(this.mod),
      new Map(this.mod.functions.map((f) => [f.name, f])) as unknown as Map<string, IrFunction>,
      {
        softType: (t) => this.mapTypeSoft(t),
        idSlot: this.idKeys,
        levelRoots: this.integrityLive.roots,
        refuse: (kind, loc) => this.refuse(kind, loc),
        slotFnType: (slot) => this.vtSlotPair(slot).fn,
        slotEntry: (slot, impl) => this.vtSlotEntry(slot, impl),
        errStruct: () => {
          const exc = this.exc();
          return { struct: exc.errT, fields: exc.errFields };
        },
        emitterRegRef: () => this.events.regRef(),
        streamStateRef: () => this.stream.stateRef(),
      },
    );
    return this.classesField;
  }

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

  /** A classval's wasm shape: the (closure, thunk) pair its construct
   * call goes through, the classobj struct, and the ABI key both are
   * interned under. Null (refusal recorded) when the class has no
   * representation. */
  classValInfo(
    className: string,
    loc: SrcLoc | undefined,
    soft: boolean,
  ): { info: ClassInfo; objT: number; thunk: { clos: number; fn: number } } | null {
    const info = this.classes.info(className, loc, soft);
    if (info === null) return null;
    const ctorName = `%${className}.constructor`;
    const ctorFn = this.funcByName.get(ctorName) ?? this.mod.functions.find((f) => f.name === ctorName);
    if (ctorFn === undefined) {
      if (!soft) this.refuse("classval:no-ctor", loc);
      return null;
    }
    // The thunk's RESULT is the hierarchy root's struct, not the class's:
    // the classobj type is shared by every class a classval can hold, so
    // its thunk field has one type, and the root is the type they all
    // agree on. newValue casts back down to its own static class.
    const rootInfo = this.classes.info(info.meta.root.def.name, loc, soft);
    if (rootInfo === null) return null;
    const params = ctorFn.params.slice(1).map((p) => this.mapTypeSoft(p.type));
    const thunk = this.closPairFor(params, [this.classes.ref(rootInfo)]);
    const abiKey = params.map(valKey).join(",");
    const objT = this.classes.classObjType(info.meta, abiKey, thunk.fn, this.strRef);
    return { info, objT, thunk };
  }

  /** `%w.ctor.<C>` — allocate, run the constructor, hand the instance
   * back. The construct half of `new` behind the thunk ABI, so a class
   * VALUE builds exactly what `new C(...)` builds. No pending check: the
   * newValue site owns that, and an unwinding constructor simply leaves
   * the instance for the caller's check to discard. */
  ctorThunk(className: string, info: ClassInfo, thunk: { clos: number; fn: number }): number {
    const cached = this.ctorThunks.get(className);
    if (cached !== undefined) return cached;
    const ctor = this.ctorOf(className);
    const idx = this.mb.declareFunc(thunk.fn, `%w.ctor.${className}`);
    this.ctorThunks.set(className, idx);
    const c = new Code();
    const argc = ctor.fn.params.length - 1; // params after `this`
    const self = 1 + argc; // one local past the declared parameters
    this.emitAlloc(c, className, info);
    c.localSet(self);
    c.refNull(this.fnClosPair(ctor.fn).clos);
    c.localGet(self);
    for (let i = 1; i <= argc; i++) c.localGet(i);
    c.call(ctor.index);
    c.localGet(self);
    this.mb.setBody(idx, [this.classes.ref(info)], c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  }

  /** Can constructing through a class value throw? The dynamic class is
   * any descendant of the static one, so the answer covers the whole
   * subtree — may-throw.ts's newValue arm takes the same wide cover. */
  newValueMayThrow(className: string): boolean {
    // The STATIC class's meta, not meta.root: a classval holds that class
    // or a descendant, so its own subtree is exactly the cover needed.
    const staticMeta = this.classes.meta(className);
    if (staticMeta === undefined) return true;
    const walk = (m: typeof staticMeta): boolean =>
      this.mayThrow.has(`%${m.def.name}.constructor`) || m.children.some(walk);
    return walk(staticMeta);
  }

  /** The class object global, filled on first evaluation. */
  emitClassObj(className: string, loc: SrcLoc | undefined): boolean {
    const cv = this.classValInfo(className, loc, false);
    if (cv === null) return false;
    const code = this.fn.code;
    const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
    let g = this.classObjGlobals.get(className);
    if (g === undefined) {
      g = this.mb.addGlobal(objRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(cv.objT);
      });
      this.classObjGlobals.set(className, g);
    }
    const thunkIdx = this.ctorThunk(className, cv.info, cv.thunk);
    const interval = this.classes.classObjInterval(cv.info.meta);
    const jsName = cv.info.meta.def.jsName ?? "";
    code.globalGet(g);
    code.refIsNull();
    this.openIf();
    code.i32Const(interval.pre);
    code.i32Const(interval.post);
    code.refFunc(thunkIdx);
    this.pushStrLit(jsName);
    code.structNew(cv.objT);
    code.globalSet(g);
    this.close();
    code.globalGet(g);
    return true;
  }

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

  /** A slot's (closure, func) type pair. The `this` parameter is the
   * DECLARER's — not `slot.fn`'s, which for an ABSTRACT declarer is some
   * concrete descendant's function and would spell a narrower receiver. */
  vtSlotPair(slot: LlVtSlot): { clos: number; fn: number } {
    const recv: IrType = { kind: "object", className: slot.declarer.def.name };
    const params = [
      this.mapTypeSoft(recv),
      ...slot.fn.params.slice(1).map((p) => this.mapTypeSoft(p.type)),
    ];
    const results = slot.fn.returnType.kind === "void" ? [] : [this.mapTypeSoft(slot.fn.returnType)];
    return this.closPairFor(params, results);
  }

  /** What `impl` stores in `slot`: the method function itself when its
   * own func type already IS the slot's (impl declares the slot), an
   * adapter otherwise. Null when the method has no reachable function —
   * see ClassBuilder.vtGlobal for why that slot is unreachable too. */
  vtSlotEntry(slot: LlVtSlot, impl: LlClassMeta): number | null {
    const name = `%${impl.def.name}.${slot.method}`;
    const fn = this.funcByName.get(name);
    const index = this.funcIndexByName.get(name);
    if (fn === undefined || index === undefined) return null;
    const slotPair = this.vtSlotPair(slot);
    if (this.fnClosPair(fn).fn === slotPair.fn) {
      this.mb.declareFuncRef(index);
      return index;
    }
    const key = `${name}@${slot.declarer.def.name}`;
    const cached = this.vtAdapters.get(key);
    if (cached !== undefined) return cached;
    const implInfo = this.classInfo(impl.def.name, fn.loc);
    if (implInfo === null) return null;
    // The adapter wears the SLOT's type, narrows `this`, and calls the
    // implementation directly. The incoming closure is dead either way —
    // a method is never a closure value, so a direct call's null closure
    // is what the callee expects (the `call` arm passes the same).
    const adapter = this.mb.declareFunc(slotPair.fn, `%w.vadapt.${impl.def.name}.${slot.method}`);
    this.vtAdapters.set(key, adapter);
    const c = new Code();
    c.refNull(this.fnClosPair(fn).clos);
    c.localGet(1);
    c.refCast(implInfo.struct);
    for (let i = 2; i <= fn.params.length; i++) c.localGet(i);
    c.call(index);
    this.mb.setBody(adapter, [], c.bytes());
    this.mb.declareFuncRef(adapter);
    return adapter;
  }

  /** A class's emitted shape, or null with the refusal recorded. The
   * builtin error classes never arrive: mapType answers errT for them
   * before anything here runs (classes.ts's header). */
  classInfo(className: string, loc: SrcLoc | undefined): ClassInfo | null {
    return this.classes.info(className, loc, false);
  }

  /** The class instance on the stack as `to`: the run-time class decides,
   * never the layout (a sibling with the same fields would pass a cast),
   * and an instance of another class stops by name (SEMANTICS.md S122).
   * The slot's undefined passes through (S119). */
  emitCheckedDowncast(from: ClassInfo, to: ClassInfo, toName: string, loc: SrcLoc | undefined, stop?: { code: string; message: string } | null): void {
    const code = this.fn.code;
    const t: ValType = { kind: "ref", nullable: true, typeIndex: from.struct };
    const v = this.acquireScratch(t);
    const pre = this.acquireScratch(I32);
    code.localTee(v);
    code.refIsNull();
    code.i32Eqz();
    this.openIf();
    code.localGet(v);
    emitInInterval(code, this.classes.ci(), from, to, pre);
    code.i32Eqz();
    this.openIf();
    const at = this.fenceSiteTag(loc);
    if (stop) this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${at}`);
    else {
      this.emitFenceFatal(
        code,
        (c) => this.pushStrLitInto(c, `a value narrowed or asserted to class '${toName}' is an instance of another class (a write the checker did not track, such as one inside a called function, replaced it, or the assertion was false — SEMANTICS.md S122)`),
        `SC1100${at}`,
      );
    }
    this.close();
    this.close();
    code.localGet(v);
    code.refCastNull(to.struct);
    this.releaseScratch(I32, pre);
    this.releaseScratch(t, v);
  }

  /** One field's struct slot, with the field's DECLARED type gated. That
   * gate is load-bearing: a field the tier cannot represent still OCCUPIES
   * a slot (the soft map's placeholder — classes.ts's header), and this
   * is the only thing between that placeholder and an emitted access. */
  classField(
    className: string,
    field: string,
    loc: SrcLoc | undefined,
  ): { info: ClassInfo; index: number; type: IrType } | null {
    const info = this.classInfo(className, loc);
    if (info === null) return null;
    const index = info.fieldIndex.get(field);
    const type = info.fieldType.get(field);
    if (index === undefined || type === undefined) {
      throw new Error(`wasm emitter bug: unknown field ${field} on class ${className}`);
    }
    if (this.mapType(type, loc) === null) return null;
    return { info, index, type };
  }

  /** One field's value inside `struct.new`: the zero of its
   * representation, EXCEPT a field whose union admits undefined, which
   * starts at the interned undefined arm. `undefined` is what JS reads
   * back from a field no constructor has assigned yet — and a base
   * constructor's virtual call really can observe a derived field that
   * early — while a null there would trap the first union helper to
   * touch it. (The native lanes seed the same slots in their allocator;
   * llvm/classes.ts's undefFieldInits.) */
  /** The allocation half of `new C(...)`, onto an explicit buffer: the
   * class's vtable global into `vt` on a hierarchy member, then one seed
   * per flattened field, then struct.new. Shared with the construct
   * THUNK, which is built outside any IR function and so cannot reach
   * `this.fn.code` — the two must allocate identically or a class built
   * through a class value would differ from one built with `new`. */
  emitAlloc(c: Code, className: string, info: ClassInfo): void {
    if (info.meta.hierarchy) c.globalGet(this.classes.vtGlobal(className));
    if (info.idh !== undefined) c.i32Const(0); // the identity-hash slot (object keys)
    if (info.level !== undefined) c.i32Const(0); // S156: the integrity level (extensible)
    if (this.classes.emitterRooted(className)) {
      // The ScrEmitter prefix past `vt` (nodes.ts:945-957): the registry
      // starts absent (lazily allocated on first .on()/setMaxListeners()
      // — events.ts's regEnsure), the display name is this CONCRETE
      // class's own JS-visible spelling, stamped once and immutable.
      c.refNull(this.eventsRegType());
      this.pushStrLitInto(c, className.startsWith("%") ? className.slice(1) : className);
    }
    if (this.classes.streamRooted(className)) {
      // The stream-state prefix's own field (nodes.ts:960-973): starts
      // absent, lazily allocated on first touch (stream.ts's stateEnsure)
      // exactly like the emitter registry just above.
      c.refNull(this.streamStateType());
    }
    // GH #146: an error-rooted class carries errT's encoding slot right
    // after %Error's IR fields (classes.ts plan), null until it crosses.
    const errRooted = this.classes.errorRooted(className);
    info.meta.def.fields.forEach((f, i) => {
      if (errRooted && i === ERR_IR_FIELDS) {
        c.refNull(EQ_HEAP);
        if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
      }
      this.emitFieldSeed(c, f.type);
    });
    if (errRooted && info.meta.def.fields.length === ERR_IR_FIELDS) {
      c.refNull(EQ_HEAP);
      if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
    }
    c.structNew(info.struct);
  }

  /** The registry struct's own type index (events.ts's `$eeReg`) —
   * `refNull` needs the raw index, not the `ValType` `regRef()` answers. */
  eventsRegType(): number {
    const ref = this.events.regRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: eeReg is not a ref type");
    return ref.typeIndex;
  }

  /** The stream state struct's own type index (stream.ts's `$rState`) —
   * `refNull` needs the raw index, the eventsRegType twin. */
  streamStateType(): number {
    const ref = this.stream.stateRef();
    if (ref.kind !== "ref") throw new Error("wasm emitter bug: rState is not a ref type");
    return ref.typeIndex;
  }

  /** A class's constructor function. Every class reaches the IR with one
   * — the frontend desugars default constructors, field initializers and
   * parameter properties into it — so both ways of not finding it are
   * bugs, and they are DIFFERENT bugs: absent from the module means the
   * frontend stopped desugaring, present but undeclared means a
   * reachability edge went missing. Neither may fall through, which
   * would hand back an instance no initializer ever ran over. */
  ctorOf(className: string): { name: string; fn: WFunction; index: number } {
    const name = `%${className}.constructor`;
    const fn = this.funcByName.get(name);
    const index = this.funcIndexByName.get(name);
    if (fn === undefined || index === undefined) {
      throw new Error(
        this.mod.functions.some((f) => f.name === name)
          ? `wasm emitter bug: ${name} is in the module but was never declared reachable`
          : `wasm emitter bug: new ${className} with no ${name} in the module`,
      );
    }
    return { name, fn, index };
  }

  emitFieldSeed(c: Code, t: IrType): void {
    const code = c;
    if (t.kind === "dyn" || t.kind === "jsval") {
      // Same reasoning as the undefined-armed union below, one layer
      // down: `undefined` is what JS reads from an unassigned field, and
      // a null box would trap the first kind read to touch it. jsval ≡
      // dyn (increment 21): a declared-but-unassigned `any` class field
      // reads as the engine's own undefined on a fresh instance (Node's
      // answer, and the native island's — scr_island.c seeds the SAME
      // undefined cell) — this arm was previously MISSING (jsval fell
      // through to the generic mapTypeSoft ref default, `ref.null`, a
      // raw null the first read through it would trap on). Unreachable
      // until stage B's coercion ops opened a real end-to-end path
      // through a program with both an unassigned `any` field AND a
      // consuming jsOp (1587-any-field-unassigned.ts: `String(h.x)`
      // before `fill()` runs) — caught by an actual compile+run+diff
      // against Node, not by tsc or a code read.
      code.globalGet(this.dyn.undefinedGlobal());
      return;
    }
    if (t.kind === "union") {
      const tag = this.undefinedArmTag(t.unionId);
      if (tag >= 0) {
        code.globalGet(this.unions.unitGlobal(tag));
        return;
      }
    }
    if (t.kind === "string") {
      // A null FLAT string: valid in a string-value field and in the
      // builtin error prefix's flat name/message/%code slots alike.
      code.refNull(this.strType);
      return;
    }
    const soft = this.mapTypeSoft(t);
    switch (soft.kind) {
      case "f64":
        code.f64Const(0);
        return;
      case "i64":
        code.i64Const(0n);
        return;
      case "ref":
        code.refNull(soft.typeIndex);
        return;
      default:
        code.i32Const(0);
        return;
    }
  }

  /* ── types ──────────────────────────────────────────────────────────── */

  /** The tier's value representations: f64 as itself, bool as i32, string
   * as an array of UTF-16 code units (S002; nullable in binding positions
   * — a refcounted local is NULL until its first assign, and the
   * frontend's definite-assignment guarantee means no read observes it).
   * Everything else is unrepresented work.
   *
   * Takes the lowering's WType, not IrType: the resumable pass types
   * resume's parameter with its private `%frameBase`, which is a real
   * representation here (the promise runtime's frame handle) even though
   * no frontend IR spells it. */
  mapType(t: WType, loc: SrcLoc | undefined): ValType | null {
    switch (t.kind) {
      case "f64":
        return F64;
      // A process output stream as a value: its fd, a scalar (nodes.ts).
      case "procStream":
        return F64;
      case "bool":
        return I32;
      case "string":
        return this.strVal;
      case "array": {
        // Recursive: the ELEMENT representation is what can refuse.
        const info = this.vecInfoFor(t, loc);
        return info === null ? null : this.vecs.vecRef(info);
      }
      case "func": {
        const pair = this.closSigFor(t, loc, true, true);
        return pair === null ? null : { kind: "ref", nullable: true, typeIndex: pair.clos };
      }
      case "record": {
        const info = this.recordInfo(t.shapeId, loc, false);
        return info === null ? null : { kind: "ref", nullable: true, typeIndex: info.struct };
      }
      case "union":
        // Every union VALUE is a ref to the one shared base — refusal at
        // use taken to arms: holding/passing a union never needs an arm's
        // representation, so the gate sits on wrap/narrow/dispatch sites.
        return this.unions.baseRef();
      case "caught":
        // A catch binding: the immutable exception snapshot.
        return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
      case "promise":
        // Every promise is the ONE runtime struct whatever its inner type
        // (promises.ts's header): the payload rides a tagged triple, so
        // the inner type is the READING side's business, never the
        // representation's.
        return this.proms.promRef();
      case "generator":
        // Unlike promise, ONE struct per CHANNEL TRIPLE — the value/sent/
        // return slots are statically typed, no tag (generators.ts's
        // header). Never fails (mapTypeSoft covers every channel type a
        // record field could, and out/state/frame/resume never do).
        return this.gens.genRef(this.gens.info(t));
      case "%frameBase":
        // The lowering's frame handle — resume's uniform parameter.
        return { kind: "ref", nullable: true, typeIndex: this.frameBaseType() };
      case "object": {
        // ONE door for every class. The five builtin errors resolve to
        // the shared errT and a user class rooted in one resolves to its
        // subtype of errT, so nothing above here distinguishes them.
        const info = this.classInfo(t.className, loc);
        return info === null ? null : this.classes.ref(info);
      }
      case "classval": {
        // INC-27 U2: a ctor-less class (one never MATERIALISED as a
        // value — a decorator-guarded class whose decorator throws
        // before any application is one shape; a class referenced only
        // as a TYPE, never constructed, is another) is not a hard
        // refusal here — soft=true, the LOCKSTEP requirement
        // mapTypeSoft's own arm below already honors: both return the
        // IDENTICAL ValType (I32) for a ctor-less classval, never "null
        // (refuse) in one, I32 in the other". A class that reaches an
        // actual VALUE-construction site (emitClassObj, downcast,
        // newValue, instanceOfValue, the libCall arm) still calls
        // classValInfo with soft=false at THOSE five sites and still
        // refuses if IT ever sees a ctor-less class — which never
        // happens, because a class is only ever ctor-less when nothing
        // constructs it. NOTE: soft=true here also silences
        // classes.info's own refusal for ANY class reached only as a
        // TYPE at this position, not only the ctor-less case — measured
        // harmless (the census's claimed set gains exactly the ten
        // named programs, no other program is newly claimed, and every
        // VALUE-construction site above still refuses hard).
        const cv = this.classValInfo(t.className, loc, true);
        return cv === null ? I32 : { kind: "ref", nullable: true, typeIndex: cv.objT };
      }
      case "dyn":
        // The checked-dynamic box (dyn.ts). Like unions and promises this
        // arm never fails — a dyn value is one struct whatever it holds,
        // so refusal moves to the sites that BUILD or READ a payload.
        return this.dyn.dynRef();
      case "jsval":
        // Increment 21's representation decision: jsval ≡ dyn on this
        // tier — there is no embedded engine, so an any-world value is an
        // ordinary dyn payload from birth (NUM/STR/OBJ/ARR/... ), never a
        // DK.JSVAL-tagged wrapper (dyn.ts:88–92's amended header). SAME
        // wasm type as "dyn" above, not a sibling struct — this is what
        // makes dynFromJsval free and lets jsval flow through every site
        // that already answers "dyn" (captures, record/array-of-jsval
        // element slots, the union/promise/caught arms' consistency
        // rule) with no separate representation question to ask.
        return this.dyn.dynRef();
      case "map":
      case "set": {
        // The KEY/VALUE representation is what can refuse (mapInfoFor).
        // A map/set never needs an SCC/rec-group span the way a self-
        // referential record does: it has no shapeId-keyed struct that
        // could point back at ITSELF the way a recursive record can.
        // Nothing here asserts what a genuinely nested map VALUE
        // (`Map<K, Map<K,V>>`) does, because that stays frontend-fenced
        // today (isSupportedMapValue has no map/set arm — measured, it
        // fails to type-check, never reaches this backend). An ARRAY of
        // maps/sets (`Map<K,V>[]`) is fenced too, THE SAME WAY — measured
        // directly (`Map<string, number>[]` hits SC2009: "elements have
        // no array representation yet"), despite mapTypeSoft's array-elem
        // list admitting map/set as element kinds; that admission is
        // dormant until the frontend fence lifts, not evidence of a live
        // path today. vecKeyFor's own map/set arms (review MAJOR-1) exist
        // for the case that DOES become reachable first — stage B's
        // overflow maps (`Record<string, Map<K,V>>` / `Record<string,
        // Set<T>>`, corpus 2559), which instantiate map/set as a VALUE
        // kind of the overflow store's own map, not of a user Map/Set —
        // so two differently-shaped such records don't collide.
        const info = this.mapInfoFor(t, loc, false);
        return info === null ? null : this.maps.mapRef(info);
      }
      case "bytes":
        // ONE struct for every elem kind (typedarrays.ts) — this arm
        // never fails; elem-kind-specific representation questions live
        // at the bytesIntrinsic/bytesNew method sites, not here.
        return this.bytesB.bytesRef();
      case "arraybuffer":
        // The storage array every view of it shares (docs/design/
        // arraybuffer.md): identity is the array's.
        return this.bytesB.abRef();
      case "regex":
        // ONE immutable interned struct whatever the pattern (regex-
        // value.ts's %w.re.Regex, §3.2) — never fails, mirroring bytes
        // just above and mapTypeSoft's OWN "regex" arm. THIS mapType (a
        // narrower, refusing-capable sibling of mapTypeSoft, private to
        // this file — not frontend/types.ts's mapType) is what locals/
        // params/map-values actually consult for "does this type have a
        // representation," so a value seen ONLY here (never through an
        // expr walk) — e.g. `matches(r: RegExp, ...)`'s own parameter,
        // or a `Map<string, RegExp>`'s value slot — needs this arm too;
        // mapTypeSoft's addition alone left this one still refusing
        // (the LOCKSTEP LAW's own recurring bug class, brief §1).
        return { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
      // INC-26 P5 (CP1 delta 29286fa4 C-1 arm, brief §0.5/ruling(1)): the
      // stats struct's own ref, retiring BOTH `type:stats` (this arm
      // firing) and `expr:%async.settled:stats` (emitSettledPayload's own
      // call into mapType taking the refusing branch) at once — the SAME
      // code path, not two fixes. NEVER I32 (the bool-arm's own invariant
      // two arms up in mapTypeSoft: I32 out of that whole switch means
      // EITHER a genuine bool OR the unmappable placeholder — returning a
      // REF here keeps that guard intact without touching it).
      case "stats":
        return this.fs.statsRef();
      // INC-28 U1: child_process's result struct (childproc.ts) — never
      // fails, the same rule as stats; mapTypeSoft carries the same arm
      // (a captured or parameter spawnRes must not read the placeholder).
      case "spawnRes":
        return this.cp.spawnResRef();
      // INC-28 U2: the ChildProcess struct (childasync.ts) — never fails;
      // mapTypeSoft carries the same arm, and its array-element list
      // admits child (a ChildProcess[] must not soft-map to a placeholder).
      case "child":
        return this.cpa.childRef();
      // INC-28 U3: a piped child stream (childasync.ts) — never fails;
      // mapTypeSoft and its array-element list carry the same arm.
      case "childStream":
        return this.cpa.streamRef();
      // INC-29 U1: node:net's Socket and Server (net.ts) — never fail;
      // mapTypeSoft and its array-element list carry the same arms.
      case "netSocket":
        return this.net.sockRef();
      case "netServer":
        return this.net.srvRef();
      // INC-29 U2: node:http's IncomingMessage, ServerResponse and
      // ClientRequest (http.ts) — never fail in an http module.
      case "httpReq":
        return this.http.incRef();
      case "httpRes":
        return this.http.resRef();
      case "httpClientReq":
        return this.http.creqRef();
      // INC-27 U1: the $sym struct (symbols.ts) — ONE representation
      // whatever the symbol (registered or not, described or not), same
      // shape as bytes/promise/dyn/regex/stats just above: this arm
      // never fails. This arm's ABSENCE used to fall to the `default:`
      // below and refuse as `type:symbol`.
      case "symbol":
        return this.syms.symRef();
      // BigInt (bigint.ts): one struct for every value; never fails, and
      // mapTypeSoft and its array-element list carry the same arm.
      case "bigint":
        return this.big.bigRef();
      // INC-29 U3: the WHATWG URL and URLSearchParams (url-whatwg.ts) —
      // never fail; mapTypeSoft and its array-element list carry the same
      // arms.
      case "url":
        return this.urlEngine.urlRef();
      case "searchParams":
        return this.urlEngine.spRef();
      // INC-29 U4: a dgram.Socket (dgram.ts) and a SecureContext (tls.ts),
      // in the modules that reach them; mapTypeSoft carries the same arms.
      case "dgramSocket":
        if (this.dgramModule) return this.dgram.udpRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      case "secureCtx":
        if (this.tlsModule) return this.tls.sctxRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      // Unit G3: an FSWatcher (hostev.ts), in the modules that reach
      // fs.watch; mapTypeSoft carries the same arm.
      case "fsWatcher":
        if (this.hevWatch) return this.hev.watcherRef();
        this.refuse(`type:${t.kind}`, loc);
        return null;
      // fs/promises FileHandle: the descriptor struct (fs.ts fhType)
      case "fileHandle":
        return this.fs.fhRef();
      default:
        this.refuse(`type:${t.kind}`, loc);
        return null;
    }
  }

  /** Does `object:<className>` have a representation? The one condition
   * mapType's and mapTypeSoft's object arms — and the vector-element
   * mappability list — must share, or one signature gets two views. */
  objectMappable(className: string): boolean {
    return this.classes.info(className, undefined, true) !== null;
  }

  /** The pre-pass variant: a placeholder for unmappable types, NO refusal.
   * Only reachable bytes matter, and a placeholder can never become one:
   * the honest gate re-maps the same types before any module is emitted. */
  mapTypeSoft(t: WType): ValType {
    switch (t.kind) {
      case "f64":
        return F64;
      // mapType's procStream arm, in lockstep.
      case "procStream":
        return F64;
      case "bool":
        // I32 out of this whole switch means EITHER this arm (a genuine
        // bool) OR the unmappable placeholder (every failing sub-check
        // below — array/func/record/object/classval/map/set — falls to
        // I32 too, as does the unhandled default). mapValRepFor's soft
        // path (emitter.ts) leans on that being the ONLY two ways I32
        // comes out: it treats `val.kind === "i32" && t.kind !== "bool"`
        // as "did not resolve." Adding a new case that legitimately
        // answers I32 for something other than bool breaks that guard —
        // update it there too.
        return I32;
      case "string":
        return this.strVal;
      case "array": {
        // Must produce the SAME type mapType would wherever mapType
        // succeeds — a placeholder there makes two views of one
        // signature disagree, which validation catches as a call-site
        // type clash. Placeholder-elem vectors stay distinct via the key.
        const elem = this.mapTypeSoft(t.elem);
        // Grows with EVERY new mappable kind (the increment-6/7 lesson:
        // a lagging arm here is a call-site vs global type clash).
        const mappable =
          t.elem.kind === "f64" ||
          t.elem.kind === "bool" ||
          t.elem.kind === "string" ||
          t.elem.kind === "array" ||
          t.elem.kind === "func" ||
          t.elem.kind === "record" ||
          t.elem.kind === "union" ||
          t.elem.kind === "promise" ||
          t.elem.kind === "generator" ||
          t.elem.kind === "dyn" ||
          t.elem.kind === "jsval" ||
          t.elem.kind === "map" ||
          t.elem.kind === "set" ||
          t.elem.kind === "bytes" ||
          t.elem.kind === "arraybuffer" || // ArrayBuffer[] (docs/design/arraybuffer.md): mapType's arm never fails, the same lockstep
          t.elem.kind === "regex" ||
          t.elem.kind === "stats" || // INC-26 P5, CP1 delta 29286fa4 D-2/ruling(1)(ii): a `stats[]` must not soft-map to a placeholder while mapType succeeds on it (the increment-6/7 lockstep lesson this list's own header comment names) — latent (no program in the twelve builds one), fixed now per the ruling's own reasoning
          t.elem.kind === "child" || // INC-28 U2: a ChildProcess[] (mapType's child arm never fails), the lockstep this list's header comment names
          t.elem.kind === "childStream" || // INC-28 U3: a stream[] (mapType's childStream arm never fails), the same lockstep
          t.elem.kind === "netSocket" || // INC-29 U1: a Socket[] (mapType's netSocket arm never fails), the same lockstep
          t.elem.kind === "netServer" || // INC-29 U1: a Server[], the same lockstep
          (this.httpModule && (t.elem.kind === "httpReq" || t.elem.kind === "httpRes" || t.elem.kind === "httpClientReq")) || // INC-29 U2
          t.elem.kind === "url" || t.elem.kind === "searchParams" || // INC-29 U3: the same lockstep
          t.elem.kind === "bigint" ||
          t.elem.kind === "symbol" || // INC-27 U1: mapTypeSoft must admit symbol wherever mapType does, including as an array element, or the I32 placeholder is declared for a field that actually holds a $sym struct — the same lockstep-bug class this list's own header comment names
          (t.elem.kind === "object" && this.objectMappable(t.elem.className));
        if (!mappable) return I32;
        const kind =
          t.elem.kind === "f64" ? "f64"
          : t.elem.kind === "bool" ? "bool"
          : t.elem.kind === "string" ? "string"
          : "ref";
        const storage = t.elem.kind === "bool" ? "i8" : elem;
        return this.vecs.vecRef(this.vecs.info(this.vecKeyFor(t), elem, storage, kind));
      }
      case "func": {
        // restAbi "jsval" keeps its I32 placeholder unchanged (never opts
        // in); a restAbi-absent rest type builds a REAL closPairFor pair
        // — the declared params soft-mapped as before, PLUS one trailing
        // slot for the boxed rest vector, using the SAME shared helper
        // closSigFor's hard-mapped arm reads below (mapTypeSoft never
        // calls closSigFor itself, but must still agree with it on the
        // trailing slot's shape).
        // restAbi "jsval" (unit A1): the declared list IS the signature
        // (closSigFor's jsvalRest arm) — the same pair, soft-mapped.
        const softParams = t.params.map((p) => this.mapTypeSoft(p));
        if (t.rest === true && t.restAbi !== "jsval") softParams.push(this.restTrailingValType());
        const pair = this.closPairFor(
          softParams,
          t.ret.kind === "void" ? [] : [this.mapTypeSoft(t.ret)],
        );
        return { kind: "ref", nullable: true, typeIndex: pair.clos };
      }
      case "record": {
        const info = this.recordInfo(t.shapeId, undefined, true);
        return info === null ? I32 : { kind: "ref", nullable: true, typeIndex: info.struct };
      }
      case "union":
        // mapType never fails on unions, so the soft map must answer the
        // same base ref (the consistency rule).
        return this.unions.baseRef();
      case "caught":
        // mapType never fails on caught — same consistency rule.
        return { kind: "ref", nullable: true, typeIndex: this.exc().caughtT };
      case "promise":
        // mapType never fails on promises either (one struct for all).
        return this.proms.promRef();
      case "generator":
        // mapType never fails on generators either — same arm, same
        // consistency rule (generators.ts's header).
        return this.gens.genRef(this.gens.info(t));
      case "%frameBase":
        return { kind: "ref", nullable: true, typeIndex: this.frameBaseType() };
      case "object": {
        // Same arm as mapType, in lockstep: an emitted class (errT and
        // its subtypes included) is its own struct, a runtime-rooted one
        // is the placeholder. Answering a placeholder where mapType
        // succeeds is the recurring increment-6/7/10 bug — one signature,
        // two views.
        const info = this.classes.info(t.className, undefined, true);
        return info === null ? I32 : this.classes.ref(info);
      }
      case "classval": {
        const cv = this.classValInfo(t.className, undefined, true);
        return cv === null ? I32 : { kind: "ref", nullable: true, typeIndex: cv.objT };
      }
      case "dyn":
        // mapType never fails on dyn either — the consistency rule.
        return this.dyn.dynRef();
      case "jsval":
        // mapType never fails on jsval either (jsval ≡ dyn, above) — same
        // consistency rule.
        return this.dyn.dynRef();
      case "map":
      case "set": {
        const info = this.mapInfoFor(t, undefined, true);
        return info === null ? I32 : this.maps.mapRef(info);
      }
      case "bytes":
        // mapType never fails on bytes either — the consistency rule.
        return this.bytesB.bytesRef();
      case "arraybuffer":
        return this.bytesB.abRef();
      case "regex":
        // mapType never fails on regex either — same consistency rule,
        // same shape as bytes/promise/dyn/caught: ONE struct (%w.re.Regex,
        // regex-value.ts) for every regex value regardless of pattern —
        // literal interning lives INSIDE that struct's own construction
        // (regexLiteral()'s per-(source,flags) guard), not in a per-
        // pattern wasm type.
        return { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
      // INC-26 P5 (CP1 delta 29286fa4 D-2/ruling(1)(i)): mapType never
      // fails on stats either — same consistency rule. MEASURED gap this
      // pass closes: without this arm, a `fs.Stats`-typed value reaching
      // mapTypeSoft (a captured variable, a function param) would
      // silently answer the I32 PLACEHOLDER instead of the struct ref —
      // the bool arm's own invariant above says I32 out of this switch
      // means EITHER a genuine bool OR that placeholder, and this case
      // must never be the second one for stats. Returning a REF here
      // needs no change at `mapValRepFor`'s own guard (its own comment,
      // repeated at the bool arm above).
      case "stats":
        return this.fs.statsRef();
      // INC-28 U1: mapType's spawnRes arm, in lockstep.
      case "spawnRes":
        return this.cp.spawnResRef();
      // INC-28 U2: mapType's child arm, in lockstep.
      case "child":
        return this.cpa.childRef();
      // INC-28 U3: mapType's childStream arm, in lockstep.
      case "childStream":
        return this.cpa.streamRef();
      // INC-29 U1: mapType's netSocket / netServer arms, in lockstep.
      case "netSocket":
        return this.net.sockRef();
      case "netServer":
        return this.net.srvRef();
      // INC-29 U2: mapType's http arms, in lockstep.
      case "httpReq":
        return this.httpModule ? this.http.incRef() : I32;
      case "httpRes":
        return this.httpModule ? this.http.resRef() : I32;
      case "httpClientReq":
        return this.httpModule ? this.http.creqRef() : I32;
      // INC-29 U4: mapType's dgramSocket / secureCtx arms, in lockstep.
      case "dgramSocket":
        return this.dgramModule ? this.dgram.udpRef() : I32;
      case "secureCtx":
        return this.tlsModule ? this.tls.sctxRef() : I32;
      // Unit G3: mapType's fsWatcher arm, in lockstep.
      case "fsWatcher":
        return this.hevWatch ? this.hev.watcherRef() : I32;
      case "fileHandle":
        return this.fs.fhRef();
      // INC-27 U1: mapType never fails on symbol either — same
      // consistency rule as every other never-fails arm above
      // (dyn/jsval/bytes/regex/stats). This case and mapType's own
      // "symbol" arm above land in one edit: leaving either one out
      // makes the two switches disagree, and a call site that reads the
      // soft answer where the honest one would refuse silently accepts
      // the I32 placeholder instead.
      case "symbol":
        return this.syms.symRef();
      case "bigint":
        return this.big.bigRef();
      // INC-29 U3: mapType's url / searchParams arms, in lockstep.
      case "url":
        return this.urlEngine.urlRef();
      case "searchParams":
        return this.urlEngine.spRef();
      default:
        return I32;
    }
  }

  /* ── functions ──────────────────────────────────────────────────────── */

  /** Board #299: the frontend's lifted `%str.chars` helper (`[...s]` /
   * `Array.from(s)`, lower-containers.ts buildStrCharsFn — the string
   * iterator's cpAt loop pushing each piece) gets strings.ts's one-pass
   * %w.str.chars as its whole body: the same pieces in the same order,
   * without a call, a growth check and a length read per character
   * (Node's own spread of a string is a builtin fast path; the walked
   * loop stayed 4x behind it at 4 MB). Answers false, leaving the
   * ordinary walk, for any helper of another shape. */
  emitStrCharsBody(fn: WFunction): boolean {
    const p = fn.params[0];
    if (fn.params.length !== 1 || p === undefined || p.type.kind !== "string") return false;
    const ret = fn.returnType;
    if (ret.kind !== "array" || ret.elem.kind !== "string") return false;
    const idx = this.funcIndexByName.get(fn.name);
    if (idx === undefined) return false;
    const c = new Code();
    c.localGet(1); // arg0 is the closure (uniform ABI)
    this.emitFlat(c);
    c.call(this.strs.chars());
    this.mb.setBody(idx, [], c.bytes());
    return true;
  }

  walkFunction(fn: WFunction): void {
    // Whole-function shapes, tested BEFORE the body: async and generators
    // need the fiber/state-machine lowering, so the constructs inside
    // their bodies are not what blocks the function and must not be
    // reported as though they were.
    if (fn.async === true) this.refuse("fn:async", fn.loc);
    if (fn.generator !== undefined) this.refuse("fn:generator", fn.loc);

    // Wasm layout: arg0 = the closure, declared params from 1. A BOXED
    // local's slot holds its box ref (all access goes through the box);
    // everything else holds its value. A boxed PARAM arrives as a raw
    // argument and is re-boxed into its own slot by the prologue — the
    // argument slot itself is never referenced again.
    const localIndex = new Map<string, number>();
    const localById = new Map<string, IrLocal>();
    for (const l of fn.locals) localById.set(l.id, l);
    const localsOut: ValType[] = [];
    const boxedParamInits: { argIndex: number; slot: number; box: number }[] = [];
    fn.params.forEach((p, i) => {
      if (localById.get(p.localId)?.boxed === true) {
        const soft = this.mapTypeSoft(p.type);
        const slot = fn.params.length + 1 + localsOut.length;
        localsOut.push(this.boxRefFor(soft));
        localIndex.set(p.localId, slot);
        boxedParamInits.push({ argIndex: i + 1, slot, box: this.boxTypeFor(soft) });
      } else {
        localIndex.set(p.localId, i + 1);
      }
    });
    const i32Locals = this.i32Plan.locals.get(fn.name) ?? new Map<string, Range>();
    for (const l of fn.locals) {
      if (localIndex.has(l.id)) continue; // a param — already indexed
      localIndex.set(l.id, fn.params.length + 1 + localsOut.length);
      localsOut.push(l.boxed === true ? this.boxRefForLocal(l) : i32Locals.has(l.id) ? I32 : this.mapTypeSoft(l.type));
    }
    // Flat shadows (strings unit S1) for every unboxed string binding,
    // params included — all start null ("not yet flattened").
    const flatShadow = new Map<string, number>();
    const shadowed = new Set<string>();
    for (const p of fn.params) if (p.type.kind === "string" && localById.get(p.localId)?.boxed !== true) shadowed.add(p.localId);
    for (const l of fn.locals) if (l.type.kind === "string" && l.boxed !== true) shadowed.add(l.id);
    for (const id of shadowed) {
      flatShadow.set(id, fn.params.length + 1 + localsOut.length);
      localsOut.push(this.strRef);
    }
    const eagerFlat = shadowed.size > 0 ? flatReadIds(fn.body, shadowed, this.nodesLive, this.strViewsLive) : new Set<string>();
    if (this.nodesLive && eagerFlat.size > 0) for (const id of accumulatingIds(fn.body, eagerFlat, this.strViewsLive)) eagerFlat.delete(id);
    const winShadow = new Map<string, { b: number; off: number; len: number }>();
    if (this.strViewsLive && shadowed.size > 0) {
      // Read only through window readers (no flat read at all — a
      // binding read flat keeps its flat shadow alone).
      const flatRead = flatReadIds(fn.body, shadowed, this.nodesLive, true);
      for (const id of windowReadIds(fn.body, shadowed)) {
        if (flatRead.has(id)) continue;
        const b = fn.params.length + 1 + localsOut.length;
        localsOut.push(this.strRef, I32, I32);
        winShadow.set(id, { b, off: b + 1, len: b + 2 });
      }
    }
    this.fn = {
      fn,
      code: new Code(),
      i32Locals,
      localIndex,
      localById,
      localsOut,
      flatShadow,
      eagerFlat,
      winShadow,
      scratchFree: new Map(),
      depth: 0,
      control: [],
      chainBinds: new Map(),
      tryStack: [],
      finallyStack: [],
      pretLocal: null,
      topStmtIndex: -1,
    };

    // Library mode: the call-depth counter (SEMANTICS.md S142) — one up at
    // entry (past max_depth: the uncatchable RangeError stop), one down
    // before every return and at the fall-through end.
    if (this.lib !== null) {
      const code = this.fn.code;
      code.globalGet(this.libDepthG);
      code.i32Const(1);
      code.i32Add();
      code.globalSet(this.libDepthG);
      code.globalGet(this.libDepthG);
      code.i32Const(this.lib.maxDepth);
      code.i32GtU();
      code.ifVoid();
      code.call(this.libDepthFail());
      code.end();
      const depthG = this.libDepthG;
      code.returnHook = (c) => {
        c.globalGet(depthG);
        c.i32Const(1);
        c.i32Sub();
        c.globalSet(depthG);
      };
    }
    // Prologue 1: re-box captured params.
    for (const init of boxedParamInits) {
      this.fn.code.localGet(init.argIndex);
      this.fn.code.structNew(init.box);
      this.fn.code.localSet(init.slot);
    }

    // Prologue 2: dyn slots open at THE undefined box, never a null ref.
    // An implicit-any `let` with no initializer IS `undefined` in JS, and
    // a null box would trap the first kind read instead of answering it —
    // the same reasoning emitFieldSeed applies to undefined-armed fields.
    // The frontend spells most of these out as `dynFrom(undefined)`
    // initializers, so this is the FLOOR rather than the usual path; a
    // BOXED local is skipped because its box is minted at its varDecl and
    // because a tdz slot's null IS the before-initialization sentinel.
    // jsval does NOT join dyn here (increment 21 review, mutation-proved
    // unforced): every jsval local the frontend produces already arrives
    // with an explicit initializer (jsMarshal/dynFromJsval/jsOp), unlike
    // dyn's `let` floor. Measured, not assumed: deleting the jsval seed
    // changed no PROGRAM's OUTPUT across the whole suite (bytes DID
    // change on 7 of 14 shapes probed directly — the seed's own code
    // executed and left its trace in the binary — but nothing ever
    // DEPENDED on the value it wrote, so nothing observable moved). Re-add
    // only if a real frontend-emitted uninitialized jsval local is found
    // (measure first).
    for (const l of fn.locals) {
      if (l.type.kind !== "dyn" || l.boxed === true) continue;
      if (fn.params.some((p) => p.localId === l.id)) continue;
      this.fn.code.globalGet(this.dyn.undefinedGlobal());
      this.fn.code.localSet(localIndex.get(l.id)!);
    }

    // Captures prologue: downcast arg0 to this function's env and unpack
    // each capture's BOX into its slot.
    const captures = fn.captures ?? [];
    if (captures.length > 0) {
      const env = this.envTypeFor(fn);
      const code = this.fn.code;
      const envScratch = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: env });
      code.localGet(0);
      code.refCast(env);
      code.localSet(envScratch);
      captures.forEach((c, i) => {
        code.localGet(envScratch);
        code.structGet(env, 1 + i);
        this.rawSlotSet(c.localId);
      });
      this.releaseScratch({ kind: "ref", nullable: true, typeIndex: env }, envScratch);
    }

    // NOT this.walkBody(fn.body) — that generic helper is also what
    // nested if/for/while/block bodies call, and this loop's own
    // topStmtIndex tracking must count ONLY this function's own TOP-
    // LEVEL statements (errata item 3's ordering condition).
    fn.body.forEach((s, i) => {
      this.fn.topStmtIndex = i;
      this.walkStmt(s);
    });
    // Non-void functions never fall off the end (the frontend appends the
    // implicit return on every path — see appendImplicitUndefinedReturn),
    // but wasm validation can't see that guarantee. A trailing unreachable
    // IS the fall-through point: validation passes on the guarantee's
    // strength, and a frontend that ever breaks it traps loudly here.
    if (fn.returnType.kind !== "void") this.fn.code.unreachable();
    else if (this.fn.code.returnHook !== null) this.fn.code.returnHook(this.fn.code);

    // The signature gate, AFTER the body: the census should surface the
    // body's constructs (the real work items), not the types they imply —
    // a type: refusal here means a function whose body is fully in-tier
    // still binds a representation the tier lacks.
    for (const p of fn.params) this.mapType(p.type, fn.loc);
    if (fn.returnType.kind !== "void") this.mapType(fn.returnType, fn.loc);
    for (const l of fn.locals) {
      if (!fn.params.some((p) => p.localId === l.id)) this.mapType(l.type, fn.loc);
    }

    const index = this.funcIndexByName.get(fn.name);
    if (index === undefined) throw new Error(`walked undeclared function "${fn.name}"`);
    // Entry fill of the eager string params' shadows (the call is their
    // first write). Built after the body only so it can sit in front.
    const prologue = new Code();
    for (const p of fn.params) {
      // A window shadow (strings unit S3) is filled on entry too.
      const w = this.fn.winShadow.get(p.localId);
      if (w !== undefined) this.slices.emitWindowFill(prologue, this.localIndex(p.localId), w.b, w.off, w.len);
      if (!this.fn.eagerFlat.has(p.localId)) continue;
      prologue.localGet(this.localIndex(p.localId));
      this.emitFlat(prologue);
      prologue.localSet(this.fn.flatShadow.get(p.localId)!);
    }
    const bodyBytes = this.fn.code.bytes();
    const pro = prologue.bytes();
    const all = new Uint8Array(pro.length + bodyBytes.length);
    all.set(pro, 0);
    all.set(bodyBytes, pro.length);
    this.mb.setBody(index, this.fn.localsOut, all);
  }

  walkBody(body: WStmt[]): void {
    for (const s of body) this.walkStmt(s);
  }

  /* ── structured control ─────────────────────────────────────────────── */

  /* Every structured instruction in FUNCTION BODIES goes through these so
   * fn.depth stays exact — a raw code.block()/ifVoid() here would skew the
   * relative immediate of every br crossing it. (The self-contained runtime
   * helpers below emit their own Code with hand-counted depths and never
   * touch fn state.) Each open* returns the new label's position for brTo.
   *
   * THE FAILURE MODE, NAMED (INC-24 P3 caught it live): a raw code.ifVoid()/
   * code.end() used INSIDE a walkExpr case (as opposed to a self-contained
   * helper's own hand-counted Code) desynchronizes fn.depth from the
   * ACTUAL nesting without erroring anywhere — the module still validates,
   * because the branch target is still a legal (just wrong) depth. If that
   * mis-tracked region also calls emitUnwind() (any throw), brTo()'s own
   * `this.fn.depth - 1 - pos` computes a branch ONE LEVEL TOO SHALLOW: it
   * exits only the raw if, never reaching the real try/catch handler. The
   * exception cell gets set correctly (a caught message would print byte-
   * exact if anything read it) but is never consumed, so it surfaces as
   * UNCAUGHT at the top level — which reads exactly like "the try/catch
   * itself is broken," not "one if inside it used the wrong helper," and
   * bisects expensively for that reason. If new code inside a walkExpr case
   * needs an if/block/loop AND can reach emitUnwind() anywhere inside it —
   * even indirectly, through another call — use openIf()/openBlock()/
   * openLoop()/close() here, not the raw code.* methods. */

  openBlock(): number {
    this.fn.code.block();
    return this.fn.depth++;
  }

  openLoop(): number {
    this.fn.code.loop();
    return this.fn.depth++;
  }

  openIf(): void {
    this.fn.code.ifVoid();
    this.fn.depth++;
  }

  openIfResult(t: ValType): void {
    this.fn.code.ifResult(t);
    this.fn.depth++;
  }

  close(): void {
    this.fn.code.end();
    this.fn.depth--;
  }

  brTo(pos: number, conditional: boolean): void {
    const rel = this.fn.depth - 1 - pos;
    if (rel < 0) throw new Error("br target outside the current nesting");
    if (conditional) this.fn.code.brIf(rel);
    else this.fn.code.br(rel);
  }

  /** break/continue → the innermost matching control entry (the IR
   * validator guarantees one exists). Unlabeled break binds to loop or
   * switch (labeled blocks are skipped); continue only ever binds to a
   * loop, skipping switches in between. */
  resolveJump(kind: "break" | "continue", label: string | undefined): number | null {
    for (let i = this.fn.control.length - 1; i >= 0; i--) {
      const c = this.fn.control[i]!;
      if (label !== undefined) {
        if (!c.labels.includes(label)) continue;
        if (kind === "break") return c.breakPos;
        if (c.continuePos !== null) return c.continuePos;
        continue;
      }
      if (kind === "break" && (c.kind === "loop" || c.kind === "switch")) return c.breakPos;
      if (kind === "continue" && c.kind === "loop") return c.continuePos!;
    }
    // Unresolved ⇒ the target is a REFUSED container (it never pushed an
    // entry), which only the survey path walks into — the emit sink threw
    // at the container itself. The validator guarantees source jumps
    // resolve, so no other path reaches null.
    return null;
  }

  /* ── statements ─────────────────────────────────────────────────────── */

  walkStmt(s: WStmt): void {
    const code = this.fn.code;
    switch (s.kind) {
      case "exprStmt":
        this.walkExpr(s.expr);
        // A refused expression's `unreachable` placeholder is
        // stack-polymorphic, so the drop stays valid on the survey path.
        if (s.expr.type.kind !== "void") code.drop();
        return;
      case "varDecl": {
        const local = this.fn.localById.get(s.localId);
        if (local?.boxed === true) {
          // A FRESH box per execution — a loop's `let` binds per
          // iteration, so closures made in iteration k must not see
          // iteration k+1's writes. init:null is the TDZ-empty box
          // (structNewDefault leaves the nullable slot null — the
          // sentinel; the initializing assign fills it).
          const box = this.boxTypeForLocal(local);
          if (s.init !== null && capturesOwnBinding(s.init, s.localId)) {
            // The initializer closes over the binding it initializes (a
            // hoisted `function f` whose body hands `f` to a nested
            // closure): the box must exist BEFORE the closure captures it,
            // so mint it empty, run the initializer, then fill it — the
            // closure and every later read share the one box.
            const slot = this.localIndex(s.localId);
            code.structNewDefault(box);
            code.localSet(slot);
            code.localGet(slot);
            this.walkValue(s.init);
            if (local.tdz === true) {
              const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
              if (inner !== null) code.structNew(inner);
            }
            code.structSet(box, 0);
            return;
          }
          if (s.init !== null) {
            this.walkValue(s.init);
            if (local.tdz === true) {
              const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
              if (inner !== null) code.structNew(inner);
            }
            code.structNew(box);
          } else {
            code.structNewDefault(box);
          }
          this.rawSlotSet(s.localId);
          return;
        }
        // Declared-uninitialized needs nothing: wasm locals are zeroed and
        // the frontend's definite-assignment guarantee (see IrStmt varDecl)
        // means no read precedes the first assign.
        if (s.init !== null) this.storeVar(s.localId, s.init, s.loc);
        return;
      }
      case "assign":
        this.storeVar(s.localId, s.value, s.loc);
        return;
      case "return": {
        // Through a finally: the PENDING-RETURN path — snapshot the value
        // FIRST (finally mutations of returned locals are invisible,
        // Node-exact), then branch to the innermost finally's return
        // entry; the copies chain outward from there.
        const fin = this.fn.finallyStack[this.fn.finallyStack.length - 1];
        if (fin !== undefined) {
          if (s.value !== null) {
            this.walkValue(s.value);
            if (this.fn.pretLocal === null) {
              this.fn.pretLocal = this.acquireScratch(this.mapTypeSoft(this.fn.fn.returnType));
              // Never released: the slot is live until the function ends.
            }
            code.localSet(this.fn.pretLocal);
          }
          fin.used = true;
          this.brTo(fin.pos, false);
          return;
        }
        if (s.value !== null) this.walkValue(s.value);
        code.return_();
        return;
      }
      case "if":
        this.walkCond(s.cond);
        this.openIf();
        this.walkBody(s.then);
        if (s.else_ !== null) {
          code.else_();
          this.walkBody(s.else_);
        }
        this.close();
        return;

      case "while": {
        // block B { loop C { cond eqz br_if→B; body; br→C } } — the loop
        // head IS the condition, which is exactly where JS continue lands.
        const breakPos = this.openBlock();
        const continuePos = this.openLoop();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkCond(s.cond);
        code.i32Eqz();
        this.brTo(breakPos, true);
        this.walkBody(s.body);
        this.brTo(continuePos, false);
        this.fn.control.pop();
        this.close();
        this.close();
        return;
      }

      case "doWhile": {
        // block B { loop L { block C { body } cond br_if→L } } — continue
        // exits the body block and lands at the condition, JS-exact.
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        this.walkCond(s.cond);
        this.brTo(loopPos, true);
        this.close();
        this.close();
        return;
      }

      case "for": {
        // init; block B { loop L { cond? eqz br_if→B; block C { body }
        // update; br→L } } — continue exits to the UPDATE, JS-exact.
        if (s.init !== null) this.walkStmt(s.init);
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        if (s.cond !== null) {
          this.walkCond(s.cond);
          code.i32Eqz();
          this.brTo(breakPos, true);
        }
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        // JS `for (let i ...)`: each iteration gets a FRESH binding
        // holding a copy of the previous one, and the UPDATE mutates the
        // fresh binding — that's why closures made in iteration k keep
        // seeing iteration k's value. Only observable (and only emitted)
        // when the loop variable is captured; continue lands here too.
        if (s.init?.kind === "varDecl") {
          const initLocal = this.fn.localById.get(s.init.localId);
          if (initLocal?.boxed === true) {
            const box = this.boxTypeForLocal(initLocal);
            const slot = this.localIndex(s.init.localId);
            code.localGet(slot);
            code.structGet(box, 0);
            code.structNew(box);
            code.localSet(slot);
          }
        }
        if (s.update !== null) this.walkStmt(s.update);
        this.brTo(loopPos, false);
        this.close();
        this.close();
        return;
      }

      case "block": {
        const breakPos = this.openBlock();
        this.fn.control.push({ kind: "block", labels: s.labels ?? [], breakPos, continuePos: null });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        return;
      }

      case "break":
      case "continue": {
        const pos = this.resolveJump(s.kind, s.label);
        if (pos === null) {
          // Survey path, jump into a refused container: unreachable is
          // terminal exactly like the br would have been, keeping the
          // discarded bytes' stack shape.
          code.unreachable();
          return;
        }
        this.brTo(pos, false);
        return;
      }

      case "switch":
        this.emitSwitch(s);
        return;

      case "arraySet": {
        const at = s.arr.type;
        if (at.kind !== "array") throw new Error("arraySet on a non-array receiver");
        const info = this.vecInfoFor(at, s.loc);
        if (info === null) return; // elem-type refusal already recorded
        this.walkExpr(s.arr);
        this.walkExpr(s.index);
        this.walkValue(s.value);
        code.call(this.vecs.set(info));
        return;
      }

      case "forOf": {
        const it = s.iterable.type;
        if (it.kind !== "array") {
          // for-of over a string iterates CODE POINTS — its own lowering.
          this.refuse(`forOf:${it.kind}`, s.loc);
          this.walkBody(s.body);
          return;
        }
        const info = this.vecInfoFor(it, s.loc);
        if (info === null) {
          this.walkBody(s.body);
          return;
        }
        // Ascending index, LENGTH RE-READ each pass (JS-exact for arrays:
        // a body that pushes extends the loop, one that pops shortens
        // it). Direct buffer reads — the guard keeps the index in bounds.
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        const i = this.acquireScratch(I32);
        this.walkExpr(s.iterable);
        // backstop for an iterable the lowerer's not-iterable check did not
        // cover (S119 (a)): a named fence, never a bare trap
        this.emitUndefRecvFence(
          s.iterable as WExpr,
          "",
          code,
          "for...of over an array-typed value holding undefined (Node throws a catchable TypeError: <the iterable> is not iterable — SEMANTICS.md S119 (a))",
        );
        code.localSet(vec);
        code.i32Const(0);
        code.localSet(i);
        const breakPos = this.openBlock();
        const loopPos = this.openLoop();
        code.localGet(i);
        code.localGet(vec);
        code.structGet(info.struct, 0);
        code.i32GeS();
        this.brTo(breakPos, true);
        code.localGet(vec);
        code.structGet(info.struct, 1);
        code.localGet(i);
        this.vecs.emitElemRead(code, info);
        {
          // A captured loop binding gets a FRESH box per iteration —
          // closures made in pass k keep pass k's element.
          const bindingLocal = this.fn.localById.get(s.localId);
          if (bindingLocal?.boxed === true) {
            code.structNew(this.boxTypeForLocal(bindingLocal));
          }
        }
        if (this.fn.localById.get(s.localId)?.boxed === true) this.rawSlotSet(s.localId);
        else this.bindingSet(s.localId, s.loc, false, false);
        const continuePos = this.openBlock();
        this.fn.control.push({ kind: "loop", labels: s.labels ?? [], breakPos, continuePos });
        this.walkBody(s.body);
        this.fn.control.pop();
        this.close();
        code.localGet(i);
        code.i32Const(1);
        code.i32Add();
        code.localSet(i);
        this.brTo(loopPos, false);
        this.close();
        this.close();
        this.releaseScratch(I32, i);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }

      case "recordSet": {
        const info = this.recordInfo(s.shapeId, s.loc, false);
        if (info === null) return; // shape refusal already recorded
        const idx = info.fieldIndex.get(s.field);
        if (idx === undefined) throw new Error(`recordSet field ${s.field} not on shape ${s.shapeId}`);
        this.walkExpr(s.obj);
        this.walkValue(s.value);
        this.emitNoteExplicitUndef(s.value as WExpr, s.value.type, s.loc);
        code.structSet(info.struct, idx);
        return;
      }

      case "recordKeySet": {
        const objT = s.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeySet on a non-record receiver");
        if (s.overflowOnly === true) {
          // A LITERAL key naming no declared field: a pure overflow
          // insert — no helper, no validation, no throw (nodes.ts's own
          // contract for this flag).
          const info = this.recordInfo(objT.shapeId, s.loc, false);
          if (info === null) return;
          if (info.overflow === null) {
            throw new Error(`emitter bug: recordKeySet overflowOnly on non-hybrid shape ${objT.shapeId}`);
          }
          this.walkExpr(s.obj);
          code.structGet(info.struct, info.fieldIndex.size);
          this.walkExpr(s.key);
          this.walkExpr(s.value);
          code.call(this.maps.set(info.overflow));
          return;
        }
        const helper = this.recordKeySetHelper(objT.shapeId, s.loc);
        if (helper === null) return;
        this.walkExpr(s.obj);
        this.walkExpr(s.key);
        this.walkExpr(s.value);
        code.call(helper);
        // MAY THROW: a dyn-valued declared field validating, or a
        // signature-free shape's key MISS — may-throw.ts's own condition,
        // mirrored (overflowOnly is handled entirely above).
        const shape = this.recordShapes.get(objT.shapeId);
        if (shape !== undefined && (shape.indexValue === undefined || (shape.indexValue.kind === "dyn" && shape.fields.length > 0))) {
          this.emitPendingCheck();
        }
        return;
      }

      case "recordOrderSet": {
        // GH #132: a shape with no order slot never leaves the fast path.
        const info = this.recordInfo(s.shapeId, s.loc, false);
        if (info === null) return;
        if (info.order === null) {
          this.walkExpr(s.obj);
          code.drop();
          this.walkExpr(s.value);
          code.drop();
          return;
        }
        this.walkExpr(s.obj);
        this.walkExpr(s.value);
        code.structSet(info.struct, info.order + (s.hi === true ? 1 : 0));
        return;
      }

      case "recordKeyDelete": {
        const objT = s.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeyDelete on a non-record receiver");
        const info = this.recordInfo(objT.shapeId, s.loc, false);
        if (info === null) return;
        if (info.overflow === null) throw new Error(`emitter bug: recordKeyDelete on non-hybrid shape ${objT.shapeId}`);
        this.walkExpr(s.obj);
        code.structGet(info.struct, info.fieldIndex.size);
        this.walkExpr(s.key);
        code.call(this.maps.deleteM(info.overflow));
        code.drop(); // the STATEMENT form discards the found/removed bool
        return;
      }

      /* Field writes, the fieldGet twin: the builtin errors' writable
       * members (`e.name = "Custom"`) are errT's own slots, an emitted
       * class's are its struct's. */
      case "fieldSet": {
        if (RUNTIME_ERROR_CLASSES.has(s.className)) {
          const slot = s.field === "name" ? 1 : s.field === "message" ? 2 : 0;
          if (slot === 0) {
            this.refuse(`fieldSet:error:${s.field}`, s.loc);
            return;
          }
          // A DOMException's name and message are getter-only in Node (a
          // write throws "Cannot set property name of ... which has only
          // a getter"), and this statement cannot throw catchably, so a
          // statically-DOMException receiver refuses by name (INC-27 U5).
          if (s.className === "%DOMException") {
            this.refuse(`fieldSet:domexception:${s.field}`, s.loc);
            return;
          }
          if (this.domexLive && s.className === "%Error") {
            // An Error-typed binding can hold a DOMException at run time:
            // the same write is a named run-time refusal there, through
            // the uncaught-report route. Modules that can mint no
            // DOMException keep the plain store below.
            const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
            const o = this.acquireScratch(errRef);
            const v = this.acquireScratch(this.strRef);
            this.walkExpr(s.obj);
            code.localSet(o);
            this.walkExpr(s.value);
            code.localSet(v);
            this.emitIsDomexInto(code, o);
            this.openIf();
            this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, `writing a DOMException's ${s.field} is not supported yet (Node's ${s.field} is getter-only)`), null);
            code.call(this.reportUncaughtHelper());
            this.close();
            this.emitErrSlotWrite(code, o, v, slot);
            this.releaseScratch(this.strRef, v);
            this.releaseScratch(errRef, o);
            return;
          }
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const o = this.acquireScratch(errRef);
          const v = this.acquireScratch(this.strRef);
          this.walkExpr(s.obj);
          code.localSet(o);
          this.walkExpr(s.value);
          code.localSet(v);
          this.emitErrSlotWrite(code, o, v, slot);
          this.releaseScratch(this.strRef, v);
          this.releaseScratch(errRef, o);
          return;
        }
        const field = this.classField(s.className, s.field, s.loc);
        if (field === null) return;
        // A class field holds a string VALUE (`this.buf += x` stays a node)
        // — except an error-rooted class's `name` and `message`, which are
        // errT's own flat-string slots (GH #144: a node there was an
        // invalid module).
        const errSlot = this.classes.errorRooted(s.className) && (s.field === "name" || s.field === "message");
        // GH #191: a field of an error whose encoding mirrors it — the
        // encoding's entry follows the write (errFieldSync). GH #193: a
        // `name` or `message` slot write records what it makes own
        // (errNameOwned after, errMessageWriting before).
        const mirrorField = this.errMirrorField(s.className, s.field);
        const mirror = mirrorField || errSlot ? this.acquireScratch(this.classes.ref(field.info)) : -1;
        this.walkExpr(s.obj);
        if (mirror >= 0) code.localTee(mirror);
        if (this.nodesLive && !errSlot) this.walkValue(s.value);
        else this.walkExpr(s.value);
        if (errSlot && s.field === "message") {
          const v = this.acquireScratch(this.strRef);
          code.localSet(v);
          code.localGet(mirror);
          code.call(this.dyn.errMessageWriting());
          code.localGet(v);
          this.releaseScratch(this.strRef, v);
        }
        code.structSet(field.info.struct, field.index);
        if (mirror >= 0) {
          if (errSlot && s.field === "name") {
            code.localGet(mirror);
            code.call(this.dyn.errNameOwned());
          } else if (mirrorField) {
            code.localGet(mirror);
            this.pushStrLit(s.field);
            code.call(this.dyn.errFieldSync());
          }
          this.releaseScratch(this.classes.ref(field.info), mirror);
        }
        return;
      }

      /* Typed-array element write `b[i] = v` — OOB TRAPS (S003, amended
       * for bytes), never a catchable exception, so no pending check. */
      case "bytesSet": {
        const rt = s.arr.type;
        if (rt.kind !== "bytes") throw new Error("emitter bug: bytesSet on a non-bytes receiver");
        this.walkExpr(s.arr);
        this.walkExpr(s.index);
        this.walkExpr(s.value);
        code.call(this.bytesB.setElem(rt.elem));
        return;
      }

      case "runtimeFence":
        if (this.classUnions && s.underClassUnions !== undefined) {
          for (const st of s.underClassUnions as WStmt[]) this.walkStmt(st);
          return;
        }
        // SC9002 is the checker-proved-unreachable fallthrough trap
        // (appendImplicitUndefinedReturn): wasm's own `unreachable` IS
        // that trap — reached only if the checker's proof is wrong, and
        // then it fails loudly.
        if (s.code === "SC9002") {
          code.unreachable();
          return;
        }
        // GH #86: every other code is a JS deferred fence — it ENDS the
        // program (its rendered diagnostic on stderr, then the trap); no
        // user code can catch it.
        this.emitFenceFatalLit(s.message);
        return;

      case "throw":
        this.emitThrowValue(s.value);
        this.emitUnwind();
        return;

      case "rethrow": {
        // Re-raise the SAVED snapshot exactly: copy it back into the
        // cell (kind last — the commit) and unwind. The binding read
        // rides walkExpr so boxed (captured) bindings unpack correctly.
        const exc = this.exc();
        const caughtRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.caughtT };
        const c = this.acquireScratch(caughtRef);
        this.walkExpr({ kind: "varRef", localId: s.localId, type: { kind: "caught" }, loc: s.loc });
        code.localSet(c);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.globalSet(exc.f64G);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.globalSet(exc.refG);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.globalSet(exc.preG);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.globalSet(exc.kindG);
        this.releaseScratch(caughtRef, c);
        this.emitUnwind();
        return;
      }

      case "tryCatch": {
        /* emit-stmts.ts's emitTryCatch, in forward-only blocks: arrival
         * at each path = falling out of its block's end. Innermost out:
         * $catch (exception in try), $finnorm (normal completion),
         * $finexc (exception path finally), $finret (pending-return
         * finally), $end. The finally body emits up to THREE copies —
         * the C backend's shape exactly. */
        const exc = this.exc();
        const hasCatch = s.catchBody !== null;
        const hasFinally = s.finallyBody !== null;
        const endPos = this.openBlock();
        let retPos = -1;
        let excPos = -1;
        let normPos = -1;
        if (hasFinally) {
          retPos = this.openBlock();
          excPos = this.openBlock();
          normPos = this.openBlock();
        }
        const catchPos = hasCatch ? this.openBlock() : -1;
        // The try body's unwind target: its catch, or (catchless — the
        // validator guarantees a finally then) the exception-path
        // finally, pending still set.
        this.fn.tryStack.push(hasCatch ? catchPos : excPos);
        const retEntry = { pos: retPos, used: false };
        if (hasFinally) this.fn.finallyStack.push(retEntry);
        this.walkBody(s.tryBody);
        this.fn.tryStack.pop();
        this.brTo(hasFinally ? normPos : endPos, false);

        if (hasCatch) {
          this.close(); // end $catch — an exception is pending here
          if (s.catchLocalId !== null) {
            // catch (e): the cell MOVES into an immutable snapshot.
            code.globalGet(exc.kindG);
            code.globalGet(exc.f64G);
            code.globalGet(exc.refG);
            code.globalGet(exc.preG);
            code.structNew(exc.caughtT);
            const local = this.fn.localById.get(s.catchLocalId);
            if (local?.boxed === true) {
              code.structNew(this.boxTypeForLocal(local));
            }
            this.rawSlotSet(s.catchLocalId);
          }
          this.emitCellClear();
          // Exceptions from the CATCH body unwind to the exception-path
          // finally when one exists, else to the enclosing context.
          if (hasFinally) this.fn.tryStack.push(excPos);
          this.walkBody(s.catchBody!);
          if (hasFinally) this.fn.tryStack.pop();
          this.brTo(hasFinally ? normPos : endPos, false);
        }

        if (hasFinally) {
          // The finally copies run in the OUTER context: their own
          // may-throw calls unwind outward (a throw inside a finally
          // REPLACES whatever was in flight), and returns inside them
          // are frontend-rejected.
          this.fn.finallyStack.pop();

          this.close(); // end $finnorm — the normal-path copy
          this.walkBody(s.finallyBody!);
          this.brTo(endPos, false);

          this.close(); // end $finexc — exception path: stash, run, re-raise
          // The in-flight exception STASHES across the body so the
          // body's own pending checks answer for themselves; normal
          // completion re-raises it and keeps propagating.
          const kS = this.acquireScratch(I32);
          const fS = this.acquireScratch(F64);
          const rS = this.acquireScratch(ANY_REF);
          const pS = this.acquireScratch(I32);
          code.globalGet(exc.kindG);
          code.localSet(kS);
          code.globalGet(exc.f64G);
          code.localSet(fS);
          code.globalGet(exc.refG);
          code.localSet(rS);
          code.globalGet(exc.preG);
          code.localSet(pS);
          this.emitCellClear();
          this.walkBody(s.finallyBody!);
          code.localGet(fS);
          code.globalSet(exc.f64G);
          code.localGet(rS);
          code.globalSet(exc.refG);
          code.localGet(pS);
          code.globalSet(exc.preG);
          code.localGet(kS);
          code.globalSet(exc.kindG);
          this.releaseScratch(I32, kS);
          this.releaseScratch(F64, fS);
          this.releaseScratch(ANY_REF, rS);
          this.releaseScratch(I32, pS);
          this.emitUnwind();

          this.close(); // end $finret — the pending-return copy
          if (retEntry.used) {
            this.walkBody(s.finallyBody!);
            const outer = this.fn.finallyStack[this.fn.finallyStack.length - 1];
            if (outer !== undefined) {
              outer.used = true;
              this.brTo(outer.pos, false);
            } else if (this.fn.fn.returnType.kind === "void") {
              code.return_();
            } else {
              code.localGet(this.fn.pretLocal!);
              code.return_();
            }
          } else {
            // Nothing branched here (no return crossed this finally);
            // the region is unreachable but must still validate.
            code.unreachable();
          }
        }
        this.close(); // end $end
        return;
      }

      /* ── the resumable lowering's runtime seam (statemachine.ts) ──── */

      /** Park (resume, frame) on the awaited promise — or, when it has
       * already settled, spend the one microtask turn anyway. */
      case "%async.subscribe":
        this.walkExpr(s.promise);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        return;

      /** `await <non-thenable>`: no promise, just the turn. */
      case "%async.hop":
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.hop());
        return;

      /** The loader's dependency wait (`module.await`): park ONLY on a
       * pending dependency. A settled one falls through and the state
       * machine drops into its resume state through the dispatch loop, so
       * the importer continues in the same turn — ECMAScript's internal
       * module wait costs no promise job (statemachine.ts's header). */
      case "%async.subscribeIfPending": {
        const p = this.acquireScratch(this.proms.promRef());
        this.walkExpr(s.promise);
        code.localSet(p);
        code.localGet(p);
        code.structGet(this.proms.promT, PROM_STATE);
        code.i32Eqz();
        this.openIf();
        code.localGet(p);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        code.return_();
        this.close();
        this.releaseScratch(this.proms.promRef(), p);
        return;
      }

      /** A module initializer's cache guard — the first statement of its
       * wrapper. A non-null global is this module's own evaluation
       * promise (already evaluating, or evaluated): hand it back instead
       * of running the body a second time. */
      case "%async.cacheCheck": {
        const g = this.globalById.get(s.globalId);
        if (g === undefined) throw new Error(`async cache global "${s.globalId}" not in module`);
        const index = this.globalIndex(g, s.loc);
        code.globalGet(index);
        code.refIsNull();
        code.i32Eqz();
        this.openIf();
        code.globalGet(index);
        code.return_();
        this.close();
        return;
      }

      /** A body-boxed local's box, made in the SPAWN WRAPPER so resume can
       * capture it (statemachine.ts's BOXES THE BODY OWNS). Bit for bit
       * the initializer-free `varDecl` above — struct.new_default leaves a
       * ref payload null, which is also the TDZ sentinel — and the body's
       * declaration is the `assign` that fills it through the box. */
      case "%async.boxInit": {
        const local = this.fn.localById.get(s.localId);
        if (local?.boxed !== true) throw new Error(`%async.boxInit on non-boxed local "${s.localId}"`);
        code.structNewDefault(this.boxTypeForLocal(local));
        this.rawSlotSet(s.localId);
        return;
      }

      /** The loader owns a module evaluation promise: its rejection is the
       * program's root-rejection exit, never an unhandled rejection, so it
       * is observed the moment it exists. */
      case "%async.markHandled":
        this.walkExpr(s.promise);
        code.i32Const(1);
        code.structSet(this.proms.promT, PROM_OBSERVED);
        return;

      /** Fulfil my own promise. The value's STATIC type picks the payload
       * slot, emitThrowValue's dispatch exactly — the two share the cell's
       * encoding, which is what lets a rejection copy across field-wise. */
      case "%async.settle":
        // Board #234: a TYPED `return x` with `x` an `any` adopts a held
        // promise before the cast (emitTypedDynSettle).
        if (this.isTypedDynResolution(s.value) && this.emitTypedDynSettle(s.promise, s.value, s.loc)) return;
        // A dyn-typed fulfilment (an async function's `return x` with `x`
        // an `any`) may be a promise to adopt — settle's prologue does it.
        if (s.value !== null && (s.value.type.kind === "jsval" || s.value.type.kind === "dyn")) this.needSettleAdopt();
        this.walkExpr(s.promise);
        this.emitPayload(s.value, "settle", s.loc);
        code.i32Const(1);
        code.call(this.proms.settle());
        return;

      /** Reject my own promise with a caught snapshot: the three slots
       * move over unread — a rejection payload IS a thrown payload. */
      case "%async.reject": {
        const exc = this.exc();
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(s.caught);
        code.localSet(c);
        this.walkExpr(s.promise);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.i32Const(2);
        code.call(this.proms.settle());
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /** Re-entry after an await: a REJECTED promise re-throws here —
       * observe it (it is handled, by this frame), copy the payload into
       * the exception cell (kind LAST, the commit) and unwind, which lands
       * in resume's own catch and becomes this frame's rejection. */
      case "%async.rejectCheck": {
        const pr = this.acquireScratch(this.proms.promRef());
        this.walkExpr(s.promise);
        code.localSet(pr);
        this.emitRejectCheckOn(pr);
        this.releaseScratch(this.proms.promRef(), pr);
        return;
      }

      /** awaitUnionExpr's suspend over `Promise<T> | units`: the promise
       * arm parks on its promise, every other arm is a unit and takes the
       * plain `await <non-thenable>` hop. One tag read decides. */
      case "%async.subscribeUnion": {
        const arm = this.awaitUnionArm(s.value, s.promiseTag, s.loc);
        if (arm === null) return;
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(s.value);
        code.localSet(u);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.i32Const(s.promiseTag);
        code.i32Eq();
        this.openIf();
        code.localGet(u);
        code.refCast(arm);
        code.structGet(arm, 1);
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.subscribe());
        code.else_();
        this.walkExpr(s.resume);
        this.walkExpr(s.frame);
        code.call(this.proms.hop());
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /** The same re-entry check for a union-armed await. Only the promise
       * arm can carry a rejection; a unit arm resumed through the hop and
       * has nothing to check. */
      case "%async.rejectCheckUnion": {
        const arm = this.awaitUnionArm(s.value, s.promiseTag, s.loc);
        if (arm === null) return;
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(s.value);
        code.localSet(u);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.i32Const(s.promiseTag);
        code.i32Eq();
        this.openIf();
        const pr = this.acquireScratch(this.proms.promRef());
        code.localGet(u);
        code.refCast(arm);
        code.structGet(arm, 1);
        code.localSet(pr);
        this.emitRejectCheckOn(pr);
        this.releaseScratch(this.proms.promRef(), pr);
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /** A generator's suspend: retag `value` into $gen.out
       * (emitGenOutValue — shared with %gen.complete, see its own doc
       * comment) and set $gen.state = SUSPENDED, ATOMICALLY (one seam,
       * not two writes — the design doc's own framing, mirrored from
       * `%async.settle`'s "write the value, mark the channel settled"
       * pairing). `genKey` is a stable per-triple string, never a
       * unionId genResultRecord minted — unions.ts's own doc has the
       * "structural, not nominal" reasoning for why that is safe. */
      case "%gen.suspend": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        this.emitGenOutValue(s.value, info, `gen.out:${typeKey(s.gen.type)}`, s.loc);
        code.structSet(info.struct, info.idx.out);
        code.localGet(g);
        code.i32Const(GEN_SUSPENDED);
        code.structSet(info.struct, info.idx.state);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** A generator's completion — `return v`'s rewrite target and the
       * implicit `return;` a void-returning body falls off its end into.
       * Same retag as `%gen.suspend` (emitGenOutValue), state=DONE
       * instead of SUSPENDED, no re-entry to prepare for (DONE has
       * nothing to restore — statemachine.ts's own doc comment on this
       * op). */
      case "%gen.complete": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        this.emitGenOutValue(s.value, info, `gen.out:${typeKey(s.gen.type)}`, s.loc);
        code.structSet(info.struct, info.idx.out);
        code.localGet(g);
        code.i32Const(GEN_DONE);
        code.structSet(info.struct, info.idx.state);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** A generator re-entry's injection check (statemachine.ts's own
       * doc comment has the full design). GENRET carries no payload of
       * its own — unlike THROW, whose cell genResume pre-fills before
       * calling resume — so this writes the tag itself, then both arms
       * share ONE unwind: `emitPendingCheck()`, the SAME pending-flag
       * check every may-throw call site already gets, reused rather than
       * duplicated (NEXT leaves the cell at 0, so it is a no-op there —
       * the three-way branch the design doc describes collapses to one
       * conditional tag-write plus one always-run check). */
      case "%gen.injectCheck": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        const g = this.acquireScratch(this.gens.genRef(info));
        this.walkExpr(s.gen);
        code.localSet(g);
        code.localGet(g);
        code.structGet(info.struct, info.idx.inject);
        code.i32Const(INJECT_GENRET);
        code.i32Eq();
        this.openIf();
        code.i32Const(EXC_GENRET);
        code.globalSet(this.exc().kindG);
        this.close();
        this.releaseScratch(this.gens.genRef(info), g);
        this.emitPendingCheck();
        return;
      }

      /** Stage B's finally re-raise (statemachine.ts's own doc comment
       * has the full "why not rethrow" story): restore `snapshot`
       * (parkThrow's own `%pending.exc` — the routing table's OWN
       * `excRef`, moved into frame storage verbatim, never a fresh cell
       * read; parkThrow's doc comment has the "why not" for that one)
       * back into the exception cell — the same four globals a wasm
       * catch's own binding reads, same order, mirroring `rethrow`'s own
       * "read a snapshot, write the cell" shape exactly, just sourced
       * from a frame field instead of EXC_LOCAL — then return directly:
       * no check needed, since this op just filled the cell itself, and
       * nothing here needs to re-enter catchArm's own routing (that
       * decision is already made — see this op's own AsyncStmt doc
       * comment for why a direct return, not `emitUnwind()`, is correct
       * here specifically). */
      case "%async.pendingUnwind": {
        const exc = this.exc();
        const snapshotRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.caughtT };
        const c = this.acquireScratch(snapshotRef);
        this.walkExpr(s.snapshot);
        code.localSet(c);
        code.localGet(c);
        code.structGet(exc.caughtT, 1);
        code.globalSet(exc.f64G);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.globalSet(exc.refG);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        code.globalSet(exc.preG);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.globalSet(exc.kindG);
        this.releaseScratch(snapshotRef, c);
        // A DIRECT return, not `emitUnwind()`: this op only ever runs as
        // PART OF reraisePending's own dispatch, which has ALREADY made
        // the routing decision (there is nothing left for catchArm's
        // table to decide by branching into it again) — `emitUnwind()`'s
        // generic `tryStack`-aware branch is for a call site that MIGHT
        // throw, checked afterward; here the cell is DEFINITELY pending,
        // by construction, so the only correct next step is resume
        // exiting immediately, leaving the JUST-RESTORED cell for
        // genResume's own caller-side pending check (emitResumeCallAndResult's
        // unconditional emitPendingCheck, after every resume call) to
        // detect and propagate — the SAME two-step "callee sets the
        // cell and returns, caller checks after" shape every other
        // may-throw site in this file already uses. Resume is always
        // VOID (resumeType's own signature), so no value to push.
        code.return_();
        return;
      }

      /** catchArm's real-exception exit (A2c slice 3): `$gen.state = DONE`
       * alone, `out` untouched — the cell carries the value onward via
       * `rethrow` right after this op in every caller, so there is
       * nothing here for `out` to hold. */
      case "%gen.markDone": {
        const info = this.genInfoFor(s.gen.type, s.loc);
        this.walkExpr(s.gen);
        code.i32Const(GEN_DONE);
        code.structSet(info.struct, info.idx.state);
        return;
      }

      default: {
        const rest: never = s;
        this.refuse(`stmt:${(rest as WStmt).kind}`, (rest as WStmt).loc);
        return;
      }
    }
    this.walkNested(s);
  }

  /** A local or global write — `assign` and non-boxed varDecl share it.
   * Globals live in the "%g." namespace (IrGlobal docs) and get their wasm
   * slot lazily, right here at first use; a boxed local writes THROUGH
   * its box (the shared binding every capture sees). */
  storeVar(localId: string, value: WExpr, loc: SrcLoc): void {
    if (this.isI32Binding(localId)) {
      // Perf unit P1: an i32 binding's every write is a proven int32 —
      // a guarded loop update by its loop test (i32.ts).
      if (this.i32Plan.guardedSteps.has(value) && value.kind === "bin") {
        this.walkI32Exact(value.left);
        this.walkI32Exact(value.right);
        if (value.op === "+") this.fn.code.i32Add();
        else this.fn.code.i32Sub();
      } else this.walkI32Exact(value);
      this.bindingSetValue(localId, loc, false, false);
      return;
    }
    const local = this.fn.localById.get(localId);
    if (local?.boxed === true) {
      const box = this.boxTypeForLocal(local);
      this.fn.code.localGet(this.localIndex(localId));
      this.walkValue(value);
      if (local.tdz === true) {
        // The initializing assign fills the tdz slot: scalars wrap in
        // their indirection struct (the non-null ref IS "initialized").
        const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
        if (inner !== null) this.fn.code.structNew(inner);
      }
      this.fn.code.structSet(box, 0);
      return;
    }
    if (value.type.kind === "string" && this.bindingShadow(localId, loc) !== undefined) {
      if (this.isFlatStringExpr(value)) {
        // Statically flat: it fills the shadow as it is stored.
        this.walkExprValue(value);
        this.bindingSet(localId, loc, true, false);
        return;
      }
      if (this.bindingEager(localId)) {
        // Read flat somewhere: flatten once here, not at the reads.
        this.walkExpr(value);
        this.bindingSet(localId, loc, true, false);
        return;
      }
    }
    this.walkValue(value);
    this.bindingSet(localId, loc, false, false);
  }

  /** A slot write that bypasses bindingSet — legal only for a binding
   * with no flat shadow (a box, a catch binding, a capture's box). A
   * cached string binding written here would leave its shadow stale, so
   * this refuses to emit that write at all. */
  rawSlotSet(localId: string): void {
    if (this.fn.flatShadow.has(localId)) {
      throw new Error(`wasm emitter bug: raw write to flat-shadowed string binding "${localId}" (route it through bindingSet)`);
    }
    this.fn.code.localSet(this.localIndex(localId));
  }

  /** The string binding's flat shadow — a local's shadow slot or a
   * global's shadow global — or undefined (no shadow: not a string, or
   * boxed). */
  bindingShadow(localId: string, loc: SrcLoc): { slot: number; global: boolean } | undefined {
    const global = this.globalById.get(localId);
    if (global !== undefined) {
      this.globalIndex(global, loc);
      const g = this.globalFlatShadow.get(global.id);
      return g === undefined ? undefined : { slot: g, global: true };
    }
    const s = this.fn.flatShadow.get(localId);
    return s === undefined ? undefined : { slot: s, global: false };
  }

  bindingEager(localId: string): boolean {
    const global = this.globalById.get(localId);
    if (global !== undefined) return this.globalEagerFlat().has(global.id);
    return this.fn.eagerFlat.has(localId);
  }

  /** THE funnel for writing an unboxed local's slot or a global (every
   * write after the prologue: storeVar, a for-of binding, assignExpr —
   * locals and globals are set nowhere else). The new value is on the
   * stack; `flat`: it is statically `$chars`; `keep`: leave the assigned
   * value on the stack. A string binding's flat shadow is kept in step
   * here, and only here: filled when the value is flat or the binding is
   * eager (read flat somewhere — its reads then do no test), cleared
   * otherwise (lazy: the next flat read fills it). */
  bindingSet(localId: string, loc: SrcLoc, flat: boolean, keep: boolean): void {
    const w = this.globalById.has(localId) ? undefined : this.fn.winShadow.get(localId);
    if (w !== undefined) {
      // Strings unit S3: the window shadow follows every write (O(1)).
      this.bindingSetValue(localId, loc, flat, false);
      const slot = this.localIndex(localId);
      const shadowed = this.bindingShadow(localId, loc);
      if (flat && shadowed !== undefined) {
        // Statically flat: the whole array is the window, no test.
        const code = this.fn.code;
        code.localGet(shadowed.slot);
        code.localTee(w.b);
        code.arrayLen();
        code.localSet(w.len);
        code.i32Const(0);
        code.localSet(w.off);
      } else {
        this.slices.emitWindowFill(this.fn.code, slot, w.b, w.off, w.len);
      }
      if (keep) {
        const shadow = this.bindingShadow(localId, loc);
        this.fn.code.localGet(flat && shadow !== undefined ? shadow.slot : slot);
      }
      return;
    }
    this.bindingSetValue(localId, loc, flat, keep);
  }

  /** bindingSet's slot and flat-shadow half. */
  bindingSetValue(localId: string, loc: SrcLoc, flat: boolean, keep: boolean): void {
    const code = this.fn.code;
    const global = this.globalById.get(localId);
    const slot = global !== undefined ? this.globalIndex(global, loc) : this.localIndex(localId);
    const set = (i: number, g: boolean): void => (g ? code.globalSet(i) : code.localSet(i));
    const get = (i: number, g: boolean): void => (g ? code.globalGet(i) : code.localGet(i));
    const isG = global !== undefined;
    const shadow = this.bindingShadow(localId, loc);
    if (shadow === undefined) {
      if (keep && !isG) {
        code.localTee(slot);
      } else {
        set(slot, isG);
        if (keep) get(slot, isG);
      }
      return;
    }
    if (flat) {
      set(shadow.slot, isG);
      get(shadow.slot, isG);
      set(slot, isG);
      if (keep) get(shadow.slot, isG);
      return;
    }
    set(slot, isG);
    if (this.bindingEager(localId)) {
      get(slot, isG);
      this.emitFlat();
    } else {
      code.refNull(this.strType);
    }
    set(shadow.slot, isG);
    if (keep) get(slot, isG);
  }

  globalEagerFlatField: Set<string> | null = null;

  /** The string globals some function reads flat (flatReadIds over every
   * function body) — eager shadows, like an eager local's. */
  globalEagerFlat(): Set<string> {
    if (this.globalEagerFlatField === null) {
      const ids = new Set<string>();
      for (const g of this.globalById.values()) if (g.type.kind === "string") ids.add(g.id);
      const bodies = this.mod.functions.map((f) => f.body);
      const eager = ids.size > 0 ? flatReadIds(bodies, ids, this.nodesLive, this.strViewsLive) : new Set<string>();
      if (this.nodesLive && eager.size > 0) for (const id of accumulatingIds(bodies, eager, this.strViewsLive)) eager.delete(id);
      this.globalEagerFlatField = eager;
    }
    return this.globalEagerFlatField;
  }

  /** Nested statement bodies of REFUSED statements. Only the survey path
   * reaches this — the emit sink threw above. Exhaustive like the dispatch
   * it follows, so a new container kind cannot silently hide its body from
   * the survey. (Implemented containers walk their bodies inline in
   * walkStmt and return before this.) */
  walkNested(s: WStmt): void {
    switch (s.kind) {
      case "tryCatch":
        this.walkBody(s.tryBody);
        if (s.catchBody !== null) this.walkBody(s.catchBody);
        if (s.finallyBody !== null) this.walkBody(s.finallyBody);
        break;
      /* Leaf statements: nothing nested to descend into. */
      case "varDecl":
      case "assign":
      case "exprStmt":
      case "return":
      case "if":
      case "while":
      case "doWhile":
      case "for":
      case "switch":
      case "block":
      case "forOf":
      case "arraySet":
      case "bytesSet":
      case "fieldSet":
      case "recordSet":
      case "recordKeySet":
      case "recordKeyDelete":
      case "recordOrderSet":
      case "break":
      case "continue":
      case "throw":
      case "rethrow":
      case "runtimeFence":
      /* The async seam's statements carry EXPRESSIONS only — no nested
       * statement bodies for the survey to descend into. */
      case "%async.subscribe":
      case "%async.hop":
      case "%async.subscribeIfPending":
      case "%async.subscribeUnion":
      case "%async.settle":
      case "%async.reject":
      case "%async.rejectCheck":
      case "%async.rejectCheckUnion":
      case "%async.cacheCheck":
      case "%async.markHandled":
      case "%async.boxInit":
      case "%async.pendingUnwind":
      case "%gen.suspend":
      case "%gen.injectCheck":
      case "%gen.complete":
      case "%gen.markDone":
        break;
      default: {
        const rest: never = s;
        void rest;
      }
    }
  }

  /* ── expressions ────────────────────────────────────────────────────── */

  /** A bool consumed as a CONDITION (if/while/for/ternary tests, `!`).
   * Unit U (SEMANTICS.md S119): a bool read from storage may be the bool
   * undefined (2), which is falsy — the condition reads it through `& 1`.
   * Producers that only ever answer 0/1 skip the mask. */
  walkCond(e: WExpr): void {
    this.walkExpr(e);
    if (this.undefSlots && e.type.kind === "bool" && !canonicalBool(e)) {
      this.fn.code.i32Const(1);
      this.fn.code.i32And();
    }
  }

  /** Emits the expression's value onto the wasm stack. On refusal (survey
   * path) the value is one `unreachable` and the operands stay unwalked.
   * A string-typed expression always leaves a FLAT `(ref null $chars)`
   * (emitFlat) whatever storage it was read from — the strings unit S1
   * boundary; a string binding reads through its flat shadow, and
   * producers that build a flat array themselves skip the (free, but
   * sized) cast. walkValue is the non-flattening twin for pure moves. */
  walkExpr(e: WExpr): void {
    if (e.kind === "varRef" && e.type.kind === "string" && this.readFlatShadow(e.localId, e.loc)) return;
    if (this.nodesLive && e.type.kind === "string" && e.kind === "ternary") {
      // Read flat: each arm flat (walkExprValue's value twin keeps nodes).
      this.walkCond(e.cond);
      this.openIfResult(this.strRef);
      this.walkExpr(e.then);
      this.fn.code.else_();
      this.walkExpr(e.else_);
      this.close();
      return;
    }
    if (this.nodesLive && e.type.kind === "string" && e.kind === "seqExpr") {
      this.walkBody(e.stmts);
      this.walkExpr(e.result);
      return;
    }
    if (e.kind === "strConcat") {
      // Read flat on the spot: one flat copy, never a node to flatten.
      if (e.undefNaN !== undefined) {
        this.emitConcatOperandsNaNFenced(e, true);
      } else {
        this.walkExpr(e.left);
        if (this.undefSlots && mayBeSlotUndef(e.left as WExpr)) this.emitStrUndefAsText(this.fn.code, true);
        this.walkExpr(e.right);
        if (this.undefSlots && mayBeSlotUndef(e.right as WExpr)) this.emitStrUndefAsText(this.fn.code, true);
      }
      this.fn.code.call(this.ropes.flatCat());
      this.emitPendingCheck(); // past the length limit: RangeError
      return;
    }
    if (this.strViewsLive && e.kind === "strIntrinsic" && VIEW_PRODUCER_METHODS.has(e.method)) {
      // Read flat on the spot (strings unit S3): the span copied out of
      // the receiver's window — never a view to materialise.
      this.emitMarkedRecvCheck(e);
      this.emitSliceOp(e, false);
      return;
    }
    this.walkExprValue(e);
    if (e.type.kind === "string" && !FLAT_STRING_EXPRS.has(e.kind)) this.emitFlat();
  }

  /** Walk an expression whose result only MOVES into string-value
   * storage (a local, global, box, parameter, result, record field,
   * array element or union payload — all typed `strVal`): no flatten,
   * since nothing reads its code units here. Every destination it feeds
   * must be value-typed, or validation fails. */
  walkValue(e: WExpr): void {
    this.walkExprValue(e);
  }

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
      case "ffiCall":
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

  /** The pretty-print wrap both stringify roots share: `space` arrived
   * here as the frontend's compile-time resolution of it, and the
   * re-indenter rewrites the compact text with Node's gap algorithm. A
   * root that produced a bare scalar — or the dyn root's dropped-value
   * text "undefined" — passes through unchanged, since the state machine
   * only reacts to structural characters. */
  emitJsonIndent(e: Extract<WExpr, { kind: "jsonStringify" }>): void {
    const indent = (e as { indent?: string }).indent;
    if (indent === undefined || indent === "") return;
    this.pushStrLit(indent);
    this.fn.code.call(this.json.indent());
  }

  localIndex(localId: string): number {
    const index = this.fn.localIndex.get(localId);
    if (index === undefined) {
      throw new Error(`local "${localId}" not in function "${this.fn.fn.name}"`);
    }
    return index;
  }

  globalIndex(g: IrGlobal, loc: SrcLoc): number {
    const existing = this.globalWasmIndex.get(g.id);
    if (existing !== undefined) return existing;
    // Zero-value init per representation; the frontend's %init functions
    // perform the real initialization, exactly like the native backends.
    const type = this.i32Plan.globals.has(g.id) ? I32 : (this.mapType(g.type, loc) ?? I32); // placeholder en route to the refusal
    const index = this.mb.addGlobal(type, true, (w) => {
      switch (type.kind) {
        case "i32":
        case "i64":
          w.u8(type.kind === "i32" ? 0x41 : 0x42);
          w.sleb(0);
          break;
        case "f64":
          w.u8(0x44);
          w.f64(0);
          break;
        case "ref":
          // ref.null of the global's OWN heap type — anything else fails
          // validation the moment a non-string ref global exists.
          w.u8(0xd0);
          w.sleb(type.typeIndex);
          break;
      }
    });
    this.globalWasmIndex.set(g.id, index);
    if (g.type.kind === "string") {
      const strType = this.strType;
      this.globalFlatShadow.set(
        g.id,
        this.mb.addGlobal(this.strRef, true, (w) => {
          w.u8(0xd0);
          w.sleb(strType);
        }),
      );
    }
    return index;
  }

  vecsField: VecBuilder | null = null;

  /** The per-element-type array machinery (arrays.ts), deps injected. */
  get vecs(): VecBuilder {
    this.vecsField ??= new VecBuilder(this.mb, {
      undefSlots: this.undefSlots,
      dynElems: dynElemHooks(() => this.dyn),
      idSlot: this.idKeys,
      holesFlag: () => this.holesMadeGlobal(),
      unionUndefGlobal: () => this.unions.unitGlobal(UNDEF_UNION_TAG),
      strEq: () => this.strEqHelper(),
      flat: (c) => this.emitFlat(c),
      ...(this.strViewsLive ? { strViews: { len: () => this.ropes.len(), copyInto: () => this.slices.copyInto() } } : {}),
      strRef: () => this.strRef,
      f64ToStr: () => this.f64ToStrHelper(),
      bigEq: () => this.big.eq(),
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      // INC-27 U2: the array `with`'s catchable RangeError shares
      // the SAME emitSetCellError route typed/array-methods.ts's BytesBuilder
      // already wires for Uint8Array's with — one throwError plumbing,
      // no new ABI.
      throwError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
    });
    return this.vecsField;
  }

  mapsField: MapBuilder | null = null;

  /** The Map/Set compact-dict machinery (maps.ts), deps injected: strEq/
   * strType for string-keyed hashing/equality (map/set intrinsics never
   * throw and never format, so nothing else is needed the way dyn/json/
   * insp pull in error/ToString helpers), plus idxKey — increment 17
   * stage B's index-signature overflow store needs dyn.ts's own-key-order
   * predicate for keysJsOrder, shared rather than reimplemented. */
  get maps(): MapBuilder {
    this.mapsField ??= new MapBuilder(this.mb, {
      strEq: () => this.strEqHelper(),
      strType: () => this.strType,
      idxKey: () => this.dyn.idxKey(),
      // INC-27 U1: the third (symbol) key kind's own hash reads the
      // $sym struct's id field — injected as ONE closure rather than
      // exposing the struct/field indices themselves, so maps.ts never
      // needs to know symbols.ts's own type-section layout.
      readSymId: (c) => c.structGet(this.syms.structType(), this.syms.idField()),
    }, this.idKeys);
    return this.mapsField;
  }

  bigField: BigBuilder | null = null;

  /** BigInt values and their helpers (bigint.ts), built on first use. */
  get big(): BigBuilder {
    this.bigField ??= new BigBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      throwError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit ?? null),
    });
    return this.bigField;
  }



  /** U8a (loop-num.ts): the LoopNum operator plumbing, built on first use. */
  loopNumField: LoopNum | null = null;

  get loopNum(): LoopNum {
    this.loopNumField ??= new LoopNum({
      code: () => this.fn.code,
      dyn: this.dyn,
      viewsLive: () => this.viewsLive,
      tplLive: () => this.tplLive,
      walkExpr: (x) => this.walkExpr(x),
      acquireScratch: (t) => this.acquireScratch(t),
      releaseScratch: (t, i) => this.releaseScratch(t, i),
      openIfResult: (t) => this.openIfResult(t),
      openIf: () => this.openIf(),
      close: () => this.close(),
      genericLength: (c, loc) => this.emitDynGetProp(c, "length", this.ctorKeepsUndefined(loc), loc),
      emitPendingCheck: () => this.emitPendingCheck(),
      genericRel: (op, a, b) => this.emitDynRelLocals(op, a, b),
      genericArith: (op, a, b) => this.emitDynArithLocals(op, a, b),
      fmod: () => this.fmodHelper(),
    });
    return this.loopNumField;
  }

  /** BigInt in the one dynamic world's operators (a module that uses
   * BigInt only): when either operand (locals a, b) holds a BIGINT, the
   * `big` arm answers; otherwise the existing number/string code runs in
   * the else arm. closeBigDyn ends the if (and runs the pending check for
   * the arms that can throw). */
  bigDynOpen: boolean[] = [];

  bigDynFns = new Map<string, number>();

  symsField: SymBuilder | null = null;

  /** INC-27 U1 — the `$sym` value (symbols.ts), deps injected the same
   * shape as every other per-kind builder: strRef/strType for the
   * description field's representation, concat/lit for sym.toString's
   * rendering (the SAME %w.concat/pushStrLitInto pair events.ts and
   * stream.ts already share). */
  get syms(): SymBuilder {
    this.symsField ??= new SymBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      strEq: () => this.strEqHelper(),
    });
    return this.symsField;
  }

  strsField: StrBuilder | null = null;

  /** The string method surface (strings.ts). split's string[] result
   * must BE the tier's string[] — the same interned vec(str) info the
   * emitter maps `string[]` to, injected with its push helper. */
  get strs(): StrBuilder {
    this.strsField ??= new StrBuilder(this.mb, this.strType, {
      vecStr: () => {
        const info = this.vecs.info("vec(str)", this.strVal, this.strVal, "string");
        return { info, push1: this.vecs.pushOne(info) };
      },
      // INC-25 P5: string.fromCharCode's packed-argument `array<f64>`
      // form — the SAME "vec(f64)" key math.maxArr/minArr's own inline
      // `vecInfoFor(arrayOf(F64), ...)` call interns, so this shares
      // their struct/bufType rather than minting a second.
      vecF64: () => this.vecs.info("vec(f64)", F64, F64, "f64"),
      concat: () => this.concatHelper(),
      repeatRange: (c, countLocal) =>
        this.emitSetCellError(c, "%RangeError", "RangeError", (x) => {
          this.pushStrLitInto(x, "Invalid count value: ");
          x.localGet(countLocal);
          x.call(this.f64ToStrHelper());
          x.call(this.concatHelper());
        }, null),
      repeatTooLong: (c) => c.call(this.strTooLongHelper()),
      bytesRef: () => this.bytesB.bytesRef(),
      bytesGet: (elem) => this.bytesB.get(elem),
      bytesLength: () => this.bytesB.length(),
      ...(this.strViewsLive ? { span: () => this.slices.span() } : {}),
    });
    return this.strsField;
  }

  casingField: CasingBuilder | null = null;

  /** ECMA Default Case Conversion (casing.ts) — self-contained over
   * mb + strType alone, no cross-builder deps (unlike strs above, it
   * needs no vecStr-style injection). */
  get casing(): CasingBuilder {
    this.casingField ??= new CasingBuilder(this.mb, this.strType);
    return this.casingField;
  }

  collationField: CollationBuilder | null = null;

  /** localeCompare's root collation (collation.ts): its tables enter the
   * module only when a program compares. */
  get collation(): CollationBuilder {
    this.collationField ??= new CollationBuilder(this.mb, this.strType, (c, m) => this.emitNamedTrap(c, m));
    return this.collationField;
  }

  regexField: RegexBuilder | null = null;

  /** The regex VALUE struct + literal interning (regex-value.ts, P1's
   * own dormant builder — P2's first wiring step per the recorded
   * scoping ruling). Self-contained over mb + strType, matching
   * casing's own shape. */
  get regex(): RegexBuilder {
    this.regexField ??= new RegexBuilder(this.mb, this.strType);
    return this.regexField;
  }

  regexInterpField: RegexInterpreterBuilder | null = null;

  /** The regex INTERPRETER (regex-interpreter.ts, P1's own dormant
   * engine) — exec()'s own home. Shares ONE CasingBuilder instance
   * with `casing` above via the injectedCasing constructor param (P1's
   * own dedup ruling, MEASURED at 978 bytes of duplicated code
   * avoided — regex-interpreter.ts's own constructor doc). */
  get regexInterp(): RegexInterpreterBuilder {
    // this.regex.bcType FIRST (forces RegexBuilder's construction if it
    // hasn't happened yet) — the interpreter must accept the SAME
    // nominal bytecode array type the builder's %w.re.Regex struct
    // stores, or a struct.get'd bytecode ref fails WasmGC validation
    // against the interpreter's own self-built type. See
    // RegexInterpreterBuilder's own injectedBcType doc comment.
    this.regexInterpField ??= new RegexInterpreterBuilder(this.mb, this.strType, this.casing, this.regex.bcType, this.strViewsLive);
    return this.regexInterpField;
  }

  regexStateField: RegexStateBuilder | null = null;

  /** Board #301: the stateful regex methods (regex-state.ts). */
  get regexState(): RegexStateBuilder {
    if (this.regexStateField === null) {
      const rowVec = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
      const rowsVec = this.vecInfoFor(arrayOf(arrayOf(STRING)) as IrType & { kind: "array" }, undefined)!;
      const numVec = this.vecInfoFor(arrayOf(IR_F64) as IrType & { kind: "array" }, undefined)!;
      this.regexStateField = new RegexStateBuilder({
        mb: this.mb,
        strT: this.strType,
        re: this.regex,
        interp: this.regexInterp,
        vecs: this.vecs,
        rowVec,
        rowsVec,
        numVec,
        ...(this.undefSlots ? { undefCaps: true } : {}),
        slice: () => this.strs.slice(),
        join: () => this.vecs.join(rowVec, this.strRef),
        getSubstitution: () => this.getSubstitutionHelper(),
        indexOf: () => this.strs.indexOf(),
        ...(this.strViewsLive
          ? {
              views: {
                span: () => this.slices.span(),
                window: (a: A, x: number, b: number, off: number, len: number) => this.slices.window(a, x, b, off, len),
              },
            }
          : {}),
      });
    }
    return this.regexStateField;
  }

  slicesField: Slices | null = null;

  /** Strings unit S3: slice views (slices.ts) — the producers, the
   * window readers. Only a module with views (strViewsLive) builds them. */
  get slices(): Slices {
    if (!this.strViewsLive) throw new Error("wasm emitter bug: slice views in a module without views (strViewsLive)");
    this.slicesField ??= new Slices(this.mb, this.strType, this.ropes, this.strs);
    return this.slicesField;
  }

  regexCompilerField: RegexCompilerBuilder | null = null;

  /** Unit P1: the run-time RegExp compiler (regex-compiler.ts), built only
   * when a `new RegExp` argument does not fold at compile time. It shares
   * the regex value's types and the interpreter's canonicalize. */
  get regexCompiler(): RegexCompilerBuilder {
    this.regexCompilerField ??= new RegexCompilerBuilder(this.mb, this.strType, this.regex, () => this.regexInterp.regexCanonicalize());
    return this.regexCompilerField;
  }

  getSubstitutionField: number | null = null;

  dynRegexTestFn: number | null = null;

  bytesField: BytesBuilder | null = null;
  bytesMarksField: BytesMarks | null = null;

  /** Item 10: the Buffer / DataView marks on bytes<u8> values. */
  get bytesMarks(): BytesMarks {
    this.bytesMarksField ??= new BytesMarks(this.mb, this.bytesB, this.dyn);
    return this.bytesMarksField;
  }

  /** Typed arrays / Buffer (typedarrays.ts), deps injected: number[]'s
   * OWN interned vec(f64) info (bytesNew's array-literal source and
   * toArray must produce/consume the SAME representation mapType(f64[])
   * answers, not a second one), %w.toInt32 for JS-exact element coercion,
   * and throwError wired to emitSetCellError — safe to call from a
   * standalone helper (unlike emitUnwind, it takes no `this.fn` state). */
  get bytesB(): BytesBuilder {
    this.bytesField ??= new BytesBuilder(this.mb, {
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      strRef: () => this.strRef,
      strType: () => this.strType,
      toInt32: () => this.toInt32Helper(),
      strSlice: () => this.strs.slice(),
      f64Vec: () => this.f64VecInfo(),
      f64VecNewLen: () => this.vecs.newLen(this.f64VecInfo()),
      f64VecPush1: () => this.vecs.pushOne(this.f64VecInfo()),
      bytesVec: () => this.bytesVecInfo(),
      throwError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
    });
    return this.bytesField;
  }

  /** The number[] vector info — the SAME interning a static `number[]`
   * gets (vecKeyFor's default arm answers "f64" for an f64 element), so
   * bytesNew's array-literal source and toArray never build a second,
   * incompatible vec(f64) type. */
  f64VecInfo(): VecInfo {
    return this.vecs.info("vec(f64)", F64, F64, "f64");
  }

  /** The `Buffer[]` / `Uint8Array[]` vector info — the SAME interning a
   * static `array<bytes<u8>>` gets via vecInfoFor (vecKeyFor's "bytes"
   * arm answers `bytes:u8`, wrapped as `vec(bytes:u8)`), so concat's list
   * argument and any other u8-bytes array never build a second,
   * incompatible vector type. */
  bytesVecInfo(): VecInfo {
    const elemVal = this.bytesB.bytesRef();
    return this.vecs.info("vec(bytes:u8)", elemVal, elemVal, "ref");
  }

  /** The vector types for an IR array type; null (with the honest type
   * refusal already recorded) when the ELEMENT representation is out of
   * tier. The recursive key mirrors nesting: vec(vec(f64)) etc. */
  vecInfoFor(t: IrType & { kind: "array" }, loc: SrcLoc | undefined): VecInfo | null {
    const elemVal = this.mapType(t.elem, loc);
    if (elemVal === null) return null;
    const kind =
      t.elem.kind === "f64" ? "f64"
      : t.elem.kind === "bool" ? "bool"
      : t.elem.kind === "string" ? "string"
      : "ref";
    const storage = t.elem.kind === "bool" ? "i8" : elemVal;
    return this.vecs.info(this.vecKeyFor(t), elemVal, storage, kind);
  }

  /** A DISTINCT key per element representation — `func` keys by the
   * signature's closure type index and `record` by shape id, or two
   * different func-element arrays would intern one (wrong) vector type.
   * `union` and `promise` deliberately stay ONE key each (the default
   * arm): every union value is a ref to the one shared base and every
   * promise is the one runtime struct, so one vector type and one ref.eq
   * helper family serve every such array — the C lane's pointer-identity
   * stance for union elements, shared. */
  vecKeyFor(t: IrType): string {
    switch (t.kind) {
      case "array":
        return `vec(${this.vecKeyFor(t.elem)})`;
      case "string":
        return "str";
      case "record":
        return `rec:${t.shapeId}`;
      case "func": {
        const soft = this.mapTypeSoft(t);
        return `fn:${valKey(soft)}`;
      }
      case "object":
        // One key for the whole builtin error family — they genuinely
        // share errT, so `Error[]` and `TypeError[]` are one vector type
        // (and were, back when "object" meant only errT). Every emitted
        // class is its own element representation and its own key.
        //
        // Nothing else in arrays.ts needed a class-element gate: get/set/
        // push/slice/splice/newLen are representation-generic, indexOf
        // and includes go through ref.eq (JS-exact for objects), and JOIN
        // — the one helper that would have to STRINGIFY an element —
        // already refuses every ref element as `arrIntrinsic:join:ref-elem`
        // before the helper is asked for. Verified against the corpus:
        // there is no class-element hole there to plug.
        return RUNTIME_ERROR_CLASSES.has(t.className) ? "object" : `obj:${t.className}`;
      case "classval": {
        // Keyed by the classobj TYPE, which is already per (root, ABI) —
        // exactly the set of classvals that can flow into one another.
        const soft = this.mapTypeSoft(t);
        return `clsv:${valKey(soft)}`;
      }
      case "map":
        // Recursive, exactly like array/record/func above — the default
        // arm's bare `t.kind` would answer "map" for EVERY map type
        // regardless of its own key/value, colliding e.g. an array of
        // `Map<string, number>` with an array of `Map<string, string>`
        // into one (wrong) shared vector type. mapInfoFor's OWN top-level
        // key deliberately does NOT add this "map:" prefix (the Set<T>/
        // Map<T,number> collapse), but vecKeyFor is reached recursively —
        // as a map's own VALUE type, or here as an array/map element —
        // where map and set must stay distinguishable from each other and
        // from every other nested map/set shape (review finding, stage A).
        return `map(${this.vecKeyFor(t.key)},${this.vecKeyFor(t.value)})`;
      case "set":
        return `set(${this.vecKeyFor(t.elem)})`;
      case "bytes":
        // Collision-proof: the default arm's bare `t.kind` would answer
        // "bytes" for EVERY elem kind, colliding e.g. `Uint8Array[]` with
        // `Uint32Array[]` into one (wrong) shared vector type (the
        // increment-17 vecKeyFor bare-"map" bug, same class).
        return `bytes:${t.elem}`;
      case "generator":
        // Collision-proof, same class as bytes/map/set above: the default
        // arm's bare `t.kind` would answer "generator" for EVERY channel
        // triple, colliding e.g. `Generator<number,void,unknown>[]` with
        // `Generator<string,void,unknown>[]` into one (wrong) shared
        // vector type. typeKey(t) already IS the full triple (nodes.ts),
        // exactly the key mapType's own generator arm interns by
        // (generators.ts) — reusing it here keeps the two from drifting
        // apart, the BUG-CLASS WARNING's whole point. Dormant today (the
        // frontend fences generators out of array elements, same as
        // map/set — the "generator" arm just above), grown anyway per
        // that same warning: a lagging arm here is a call-site vs global
        // type clash the day the frontend fence lifts, not before.
        return `gen:${typeKey(t)}`;
      // jsval ≡ dyn (mapType above): the array/struct TYPES themselves
      // never needed this arm to unify — ModuleBuilder's arrayType/
      // structType (module.ts:146–153) intern by STRUCTURAL SHAPE, not
      // by the string key vecs.info() is handed, so `vecs.info("jsval",
      // dyn.dynRef(), ...)` would already produce the identical wasm
      // array/struct indices `vecs.info("dyn", dyn.dynRef(), ...)` does,
      // key or no key — jsExit's array<jsval> arm handing the dyn ARR
      // payload's vector over BY REFERENCE is legal EITHER WAY (measured:
      // both interning routes land on the same struct index).
      //
      // CORRECTED (review round 2, D6): this arm does NOT actually make
      // array<jsval> share dyn's OWN ARR-payload VecInfo — dynVecInfo()
      // keys its cache entry bare `"dyn"`, but an ARRAY type's own key is
      // built recursively (`vec(${vecKeyFor(elem)})`, this function's
      // "array" arm above), so array<jsval> keys as `"vec(dyn)"` even
      // WITH this arm — a DIFFERENT cache entry than dyn's `"dyn"`-keyed
      // one, always (same struct index via structural interning, but a
      // SECOND VecInfo object and a second push/newLen/etc. helper-
      // function family, keyed by name strings that embed it). What this
      // arm actually unifies: without it, array<jsval>'s default key
      // would be `vec(jsval)` (vecKeyFor's own default arm, `t.kind`);
      // WITH it, array<jsval> keys as `vec(dyn)` — the EXACT SAME key
      // `array<dyn>` uses. No TS local has either type: an `any[]` or
      // `unknown[]` local lowers to a dyn value (types.ts mapType). A
      // static array<jsval> is only the RESULT of `.map`/`.flatMap` with
      // an any-returning callback over a typed array, and every use of it
      // is refused today (SC1090; GH #214 audit §10). The real effect is
      // sharing ONE helper-function family between array<jsval> and
      // array<dyn>, not between array<jsval> and dyn's own ARR payload.
      case "jsval":
        return "dyn";
      default:
        return t.kind;
    }
  }

  /** The KEY representation for a map/set key type — f64, string, or
   * (INC-27 U1) symbol, hashed on the $sym struct's own monotone id and
   * compared by ref.eq (symbols.ts's own header). netServer is the one
   * remaining ref-identity case this still refuses (measured, not
   * assumed — the two ref-identity cases here were never symmetric):
   *   - Set<symbol> IS reachable and now succeeds: `isSupportedSetElem`
   *     admits it at the TYPE level, so `new Set<symbol>()` alone (no
   *     Symbol() call even needed) compiles past the frontend — this
   *     arm is what makes it represent, lifting `setNew:ref-elem` for
   *     symbol specifically (every OTHER ref kind reaching this
   *     function, netServer included, still falls through and refuses).
   *   - Map<symbol, V> stays genuinely dead regardless of this arm:
   *     `isSupportedMapKey` has no symbol arm, so the FRONTEND rejects
   *     it outright (before any IR reaches this backend at all) —
   *     `mapNew:ref-key` can still fire on this path in principle, it
   *     just has no known live program to name today. */
  mapKeyRepFor(
    t: IrType,
    loc: SrcLoc | undefined,
    soft: boolean,
  ): { kind: MapKeyKind; val: ValType; fns?: () => MapKeyFns } | null {
    if (t.kind === "f64") return { kind: "f64", val: F64 };
    if (t.kind === "string") {
      return { kind: "str", val: { kind: "ref", nullable: true, typeIndex: this.strType } };
    }
    if (t.kind === "symbol") return { kind: "sym", val: this.syms.symRef() };
    // BigInt keys by value (SameValueZero is mathematical equality).
    if (t.kind === "bigint") {
      return { kind: "custom", val: this.big.bigRef(), fns: () => ({ hash: this.big.hash(), eq: this.big.eq() }) };
    }
    // INC-29 U2: a net.Server by reference identity (Set<http.Server>).
    if (t.kind === "netServer") return { kind: "ref", val: this.net.srvRef() };
    // Object keys (docs/design/object-keys.md): every other key kind is
    // "custom" — equality and hash are helpers below.
    if (t.kind === "bool") {
      return { kind: "custom", val: I32, fns: () => ({ hash: this.keyBoolHashFn(), eq: this.keyI32EqFn() }) };
    }
    if (t.kind === "dyn" || t.kind === "jsval") {
      return {
        kind: "custom",
        val: this.dyn.dynRef(),
        fns: () => ({ hash: this.keyDynHashFn(), eq: this.dyn.svZero(), norm: this.keyDynNormFn() }),
      };
    }
    const val = soft ? this.mapTypeSoft(t) : this.mapType(t, loc);
    if (val === null || val.kind !== "ref") return null;
    if (t.kind === "union") {
      const unionId = t.unionId;
      return {
        kind: "custom",
        val,
        fns: () => {
          const eq = this.keyUnionEqFn(unionId, loc);
          const hash = this.keyUnionHashFn(unionId, loc);
          const norm = this.keyUnionNormFn(unionId, loc);
          if (eq === null || hash === null) throw new Error(`wasm emitter bug: union key helpers for ${unionId}`);
          return norm === null ? { hash, eq } : { hash, eq, norm };
        },
      };
    }
    return {
      kind: "custom",
      val,
      fns: () => ({ hash: this.keyIdHashFn(t, val), eq: t.kind === "func" ? this.keyFuncEqFn(val) : this.keyRefEqFn(val) }),
    };
  }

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

  /** V8's sorts (sort.ts), one instance per element and comparator type. */
  get arraySort(): ArraySort {
    this.arraySortField ??= new ArraySort(this.mb, () => this.exc().kindG);
    return this.arraySortField;
  }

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

  /** jsOp getIdx/setIdx's index operand, as the raw string key keyGet/
   * keySet want (both take `strRef`, never a dyn box — canonIdx runs
   * INSIDE them for the ARR/BYTES arms). Every jsOp arg is jsval-typed
   * (validate.ts), so the index is a full dyn box that may hold ANY
   * kind at runtime — JS's `o[k]` ToPropertyKey's it. Stage A's bounded
   * need is STR (used verbatim) and NUM (JS's ToString-of-number, which
   * is exactly dyn.toStr()'s NUM arm); anything else falls through to
   * dyn.toStr() too, which is spec-honest for the "ToPrimitive already
   * ran" object/array/etc. cases dyn.toStr() itself renders — untested
   * by any stage-A target program, flagged rather than silently trusted. */
  /** GH #133: an element call's callee — the keyed read (`keyedReadRecv`'s
   * shapes, each exactly as its node emits) leaving the member on
   * the stack and its receiver, evaluated once, in local `recv` for the
   * call's `this`. */
  emitKeyedReadKeepRecv(read: WExpr, recv: number): void {
    const code = this.fn.code;
    if (read.kind === "jsOp" && read.op === "getIdx") {
      const key = read.args[1]!;
      if (key.kind === "jsMarshal" && key.value.type.kind === "f64") {
        this.loopNum.emitNumIndex(read.args[0]!, key.value, null, recv);
        return;
      }
      this.walkExpr(read.args[0]!);
      code.localTee(recv);
      this.emitJsvalIndexKeyString(key);
      code.i32Const(0);
      code.call(this.dyn.keyGet());
      this.emitPendingCheck();
      return;
    }
    if (read.kind === "dynKeyGet" && read.optional !== true) {
      this.walkExpr(read.value);
      code.localTee(recv);
      if (read.key.kind === "strLit" && read.key.value === "constructor") {
        code.call(this.ctorGetHelper(this.ctorKeepsUndefined(read.loc), false, read.loc, true));
        this.emitPendingCheck();
        return;
      }
      if (read.key.kind === "strLit" && icCacheableKey(read.key.value)) {
        // U8e: a method's member read takes the read cache, as the same
        // read outside a call does (dynKeyGet's own arm).
        this.emitIcGet(code, read.key.value, false, this.scratchLocals());
        this.emitPendingCheck();
        return;
      }
      this.walkExpr(read.key);
      code.i32Const(0);
      code.call(this.dyn.keyGet());
      this.emitPendingCheck();
      return;
    }
    if (read.kind === "call" && keyedReadRecv(read) !== null) {
      // The one-world TypeScript read, `%idx.inherited.<n>(o, k)` (S015's
      // U1a fence): the "call" node's own emission, keeping `o`.
      const callee = this.funcByName.get(read.callee);
      const index = this.funcIndexByName.get(read.callee);
      if (callee === undefined || index === undefined) throw new Error(`call to unknown function "${read.callee}"`);
      code.refNull(this.fnClosPair(callee).clos);
      this.walkValue(read.args[0]!);
      code.localTee(recv);
      this.walkValue(read.args[1]!);
      code.call(index);
      if (this.mayThrow.has(read.callee)) this.emitPendingCheck();
      return;
    }
    throw new Error(`emitter bug: recvThis over a ${read.kind} callee`);
  }

  emitJsvalIndexKeyString(indexExpr: WExpr): void {
    const code = this.fn.code;
    const dynT = this.dyn.dynT();
    const dynRef = this.dyn.dynRef();
    const d = this.acquireScratch(dynRef);
    this.walkExpr(indexExpr);
    code.localSet(d);
    code.localGet(d);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.STR);
    code.i32Eq();
    this.openIfResult(this.strRef);
    code.localGet(d);
    code.structGet(dynT, DYN_REF);
    emitFlatCast(code, this.strType);
    code.else_();
    // ToPropertyKey: an object key's own toString runs (GH #134).
    code.localGet(d);
    code.call(this.dyn.toStrUser());
    this.close();
    this.releaseScratch(dynRef, d);
    this.emitPendingCheck();
  }

  /** JS-exact switch: the discriminant evaluates once into a scratch; the
   * dispatch chain evaluates case tests lazily in SOURCE order and
   * branches to the matching body's entry; bodies sit between the nested
   * blocks' ends so execution FALLS THROUGH in source order until a break
   * (which binds to the exit block via the control stack). A default in
   * any position is the dispatch chain's fallback target only — its body
   * keeps its source position. */
  emitSwitch(s: Extract<WStmt, { kind: "switch" }>): void {
    const code = this.fn.code;
    this.walkExpr(s.disc);
    const k = s.disc.type.kind;
    let discType: ValType;
    if (k === "f64") discType = F64;
    else if (k === "bool") discType = I32;
    else if (k === "string") discType = this.strRef;
    else {
      // The discriminant's representation is the gap, not the machinery.
      this.refuse(`switch:disc:${k}`, s.loc);
      code.drop();
      for (const c of s.cases) this.walkBody(c.body);
      return;
    }
    const disc = this.acquireScratch(discType);
    code.localSet(disc);
    const exitPos = this.openBlock();
    this.fn.control.push({ kind: "switch", labels: s.labels ?? [], breakPos: exitPos, continuePos: null });
    const casePos: number[] = [];
    for (let i = s.cases.length - 1; i >= 0; i--) casePos[i] = this.openBlock();
    let defaultIndex: number | null = null;
    s.cases.forEach((c, i) => {
      if (c.test === null) {
        defaultIndex = i;
        return;
      }
      code.localGet(disc);
      this.walkExpr(c.test);
      if (k === "f64") code.f64Eq();
      else if (k === "bool") code.i32Eq();
      else code.call(this.strEqHelper());
      this.brTo(casePos[i]!, true);
    });
    this.brTo(defaultIndex !== null ? casePos[defaultIndex]! : exitPos, false);
    for (const c of s.cases) {
      this.close();
      this.walkBody(c.body);
    }
    this.fn.control.pop();
    this.close();
    this.releaseScratch(discType, disc);
  }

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
   * to call from anywhere, exactly like inspect.ts's own growEq/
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
   * two parallel growable eqref arrays below (modeled on inspect.ts's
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

  /** The dyn args array's raw `array (mut dyn)` buffer type — dyn.ts's
   * ARR payload uses the SAME shape (arrays.ts's vector), so this must
   * be the identical interned type, not a second declaration: fetched
   * through the dyn vector's own info rather than re-derived. */
  dynArgsBufType(): number {
    return this.dynVecInfo().bufType;
  }
  dynArrStructType(): number {
    return this.dynVecInfo().struct;
  }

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

  get dc(): DcBuilder {
    this.dcField ??= new DcBuilder(this.mb, this.dyn, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      vec: () => this.dynVecInfo(),
      vecPush: () => this.dyn.arrPush(),
      vecNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      setCellError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
      exc: () => this.exc(),
      cellClear: (c) => this.emitCellClearInto(c),
      cellToDyn: () => this.dcCellToDynHelper(),
      voidClos: () => this.closPairFor([], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      setImmediate: () => this.timers.setImmediate(),
      promRef: () => this.proms.promRef(),
      promT: () => this.proms.promT,
      mint: () => this.proms.mint(),
      settle: () => this.proms.settle(),
      thenGo: () => this.dynThenGoFn(this.dcLoc ?? { file: "<dc>", start: 0, end: 0 }),
      thenMode: DYNTHEN_THEN,
      excRef: EXC_REF,
      alsLive: this.alsLive,
    });
    return this.dcField;
  }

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
   * exactly that. (scr_async.c runs its callbacks synchronously inside
   * settle and lands the result a turn early — measured against Node with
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
   * `Promise.resolve().then(builder)` (lower-island.ts:365–380) and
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
   * THE IMPORT SPINE IS HELD FIXED. lower-island.ts's lowerOwnModuleImport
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

  scratchKey(t: ValType): string {
    return t.kind === "ref" ? `ref:${t.typeIndex}` : t.kind;
  }

  acquireScratch(t: ValType): number {
    const pool = this.fn.scratchFree.get(this.scratchKey(t));
    const free = pool?.pop();
    if (free !== undefined) return free;
    // +1: arg0 is the closure, declared params start at 1.
    const index = this.fn.fn.params.length + 1 + this.fn.localsOut.length;
    this.fn.localsOut.push(t);
    return index;
  }

  releaseScratch(t: ValType, index: number): void {
    const key = this.scratchKey(t);
    const pool = this.fn.scratchFree.get(key);
    if (pool === undefined) this.fn.scratchFree.set(key, [index]);
    else pool.push(index);
  }

  /** `isFinite(x)` with `x` already snapshotted into the scratch local
   * `xLocal`: not NaN (x==x) and not ±Infinity (abs(x)!=Infinity). Shared
   * by number.isFinite/isInteger/isSafeInteger (INC-25 P1) so the three
   * predicates' common half is written once. Leaves one i32 on the stack;
   * does not touch xLocal. */
  emitIsFiniteCheck(code: Code, xLocal: number): void {
    code.localGet(xLocal);
    code.localGet(xLocal);
    code.f64Eq(); // false iff NaN
    code.localGet(xLocal);
    code.f64Abs();
    code.f64Const(Infinity);
    code.f64Ne();
    code.i32And();
  }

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

/* Assembler's methods that live in part files (assembler/install-part.ts). */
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
