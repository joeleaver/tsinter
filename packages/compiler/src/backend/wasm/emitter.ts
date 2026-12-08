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
  isUnitType,
  typeEquals,
  typeKey,
  DYN,
  VOID,
  UNDEFINED_T,
  RUNTIME_ERROR_CLASSES,
  RUNTIME_EMITTER_CLASS,
  arrayOf,
  STRING,
  BYTES_U8,
  F64 as IR_F64,
  REF_TRUTHY_KINDS,
  keyedReadRecv,
  moduleUsesBigint,
  moduleUsesSymbol,
  type IrWasmLib,
} from "../../ir/nodes.js";
import { bridgeStop } from "../../ir/checked-narrowing.js";
import { computeMayThrow } from "../emission/may-throw.js";
import { LibBudget } from "./lib-budget.js";
import type { LlClassMeta, LlVtSlot } from "../llvm/classes.js";
import {
  CI_POST,
  CI_PRE,
  CLASSOBJ_CTOR,
  CLASSOBJ_NAME,
  CLASS_VT,
  ERR_IR_FIELDS,
  VTT_SLOT0,
  ClassBuilder,
  type ClassInfo,
} from "./classes.js";
import {
  EXPORT_ENTRY,
  EXPORT_LOOP,
  EXPORT_MEMORY,
  EXPORT_TICK,
  FD_STDERR,
  FD_STDOUT,
  HOST_NUM_KIND_AVAILABLE_MEMORY,
  HOST_NUM_KIND_COLUMNS,
  HOST_NUM_KIND_CONSTRAINED_MEMORY,
  HOST_NUM_KIND_CPU_SYSTEM,
  HOST_NUM_KIND_CPU_USER,
  HOST_NUM_KIND_GID,
  HOST_NUM_KIND_IS_TTY,
  HOST_NUM_KIND_PID,
  HOST_NUM_KIND_RUSAGE,
  HOST_NUM_KIND_THREAD_CPU_SYSTEM,
  HOST_NUM_KIND_THREAD_CPU_USER,
  HOST_NUM_KIND_UID,
  HOST_NUM_KIND_UPTIME,
  HOST_STR_KIND_ARCH,
  HOST_STR_KIND_CWD,
  HOST_STR_KIND_EXEC_PATH,
  HOST_NUM_KIND_OS_TOTALMEM,
  PLATFORM_ID_DARWIN,
  PLATFORM_ID_WIN32,
  HOST_STR_KIND_OS_HOMEDIR,
  HOST_STR_KIND_OS_NETWORK_INTERFACES_JSON,
  HOST_STR_KIND_OS_RELEASE,
  HOST_STR_KIND_OS_TMPDIR,
  HOST_STR_KIND_OS_TYPE,
  HOST_STR_KIND_OS_USERINFO_HOMEDIR,
  HOST_STR_KIND_OS_USERINFO_SHELL,
  HOST_STR_KIND_OS_USERINFO_USERNAME,
  HOST_STR_KIND_PLATFORM,
  HOST_STR_KIND_VERSIONS_NODE,
  HOST_STR_KIND_VERSIONS_OPENSSL,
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
import { BUF, LEN, VecBuilder, type VecInfo } from "./arrays.js";
import {
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  DynBuilder,
  ENTRY_KEY,
  ENTRY_VALUE,
  VIEW_SIG,
  VIEW_TOKEN,
  OBJ_ENTRIES,
  OBJ_LEN,
  OBJ_PROTO,
  BUILTIN_OBJ_PROTO,
} from "./dyn.js";
import { isTypedCrossing, typedCarrierIds } from "./dyn-typed.js";
import { isTypedCtorValue, isTypedNewFromDyn, typedCtorElem } from "./dyn-typed-ctor.js";
import { BytesMarks, type BytesMarkKind } from "./bytes-mark.js";
import { dynArrX, dynElemHooks, emitVecRead } from "./dyn-array.js";
import { emitDynArrLit } from "./dyn-arr-lit.js";
import { InspectBuilder } from "./inspect.js";
import { armIcStats, clearIcStats, emitIcStatsReport, icStatsOn } from "./ic-stats.js";
import { CallIc, callCacheableName, DIRECT_MAX } from "./ic-call.js";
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
import { PathBuilder, type PathHostMember } from "./path.js";
import { FsBuilder, STAT_RAW } from "./fs.js";
import { FsLaddersBuilder } from "./fs-ladders.js";
import { ChildProcBuilder, CP_CODES, SR_ERR_CODE, SR_HAS_STATUS, SR_SIGNAL, SR_STATUS, SR_STDERR, SR_STDOUT } from "./childproc.js";
import { errnoIndex } from "./os-names.js";
import { CH_CODE, CH_ERR, CH_HAS_PID, CH_KILLED, CH_OUT, CH_PID, CH_SIGNAL, CH_STATE, ChildAsyncBuilder } from "./childasync.js";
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
  GEN_RUNNING,
  GEN_SUSPENDED,
  GeneratorBuilder,
  INJECT_GENRET,
  INJECT_NEXT,
  INJECT_THROW,
} from "./generators.js";
import { StrBuilder, emitFlat, emitFlatCast, emitFlatInline, emitIfFlat, setFlatCrossing } from "./strings.js";
import { ArraySort, type SortInstance } from "./sort.js";
import { Ropes } from "./ropes.js";
import { Slices, type WinForm } from "./slices.js";
import { CasingBuilder } from "./casing.js";
import { CollationBuilder } from "./collation.js";
import { RegexBuilder } from "./regex-value.js";
import { RegexStateBuilder } from "./regex-state.js";
import { RegexInterpreterBuilder } from "./regex-interpreter.js";
import { RegexCompilerBuilder } from "./regex-compiler.js";
import { foldRegexLiteral, foldRegexNew } from "./regex-fold.js";
import { RE_HEADER_REGISTER_COUNT } from "./regex-opcodes.js";
import { BytesBuilder } from "./typedarrays.js";
import { StrdecBuilder } from "./strdec.js";
import { TimerBuilder } from "./timers.js";
import { NextTickBuilder } from "./nexttick.js";
import { DcBuilder, alsBlockedFamily } from "./dc.js";
import { EventsBuilder } from "./events.js";
import {
  StreamBuilder,
  ENC_NAMES,
} from "./stream.js";
import { SymBuilder } from "./symbols.js";
import { BigBuilder } from "./bigint.js";
import { UnionBuilder, type UnionArmRep } from "./unions.js";
import { UnionClasses, emitInInterval } from "./union-classes.js";
import { checksNarrowing, isClassUnion, usesClassUnions } from "../../ir/class-unions.js";
import { UNDEF_BOOL, UNDEF_F64_BITS, UNDEF_UNION_TAG } from "./undef.js";
import { Code, addZeroTailType, resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "./code.js";
import { fencedGlobalIn } from "./engine.js";
import { foldNegation } from "../float-fold.js";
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
import { inInt32, planI32, type I32Plan, type Range } from "./i32.js";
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
  CANONICAL_NAN,
  DYNTHEN_THEN,
  DYNTHEN_CATCH,
  DYNTHEN_FINALLY,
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
  OPEN_FLAG_CODES,
  MATH_LIB_FNS,
  PROMISE_REACTION_METHODS,
  FLAT_STRING_EXPRS,
  DYN_TEST_KINDS,
} from "./assembler/consts/surfaces.js";
import {
  parseFnEvalConstruct,
} from "./assembler/fn-eval/parser.js";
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
  TypedDynResolution,
  FnState,
  RecordInfo,
} from "./assembler/state.js";
import {
  flatReadIds,
  windowReadIds,
  accumulatingIds,
  hasStrConcat,
  VIEW_PRODUCER_METHODS,
  VIEW_READER_METHODS,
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
        code.i32Const(e.value ? 1 : 0);
        return;
      case "numLit":
        code.f64Const(e.value);
        return;
      case "strLit":
        this.pushStrLit(e.value);
        return;
      case "varRef": {
        const global = this.globalById.get(e.localId);
        if (global !== undefined) {
          code.globalGet(this.globalIndex(global, e.loc));
          if (this.i32Plan.globals.has(e.localId)) code.f64ConvertI32S();
          return;
        }
        if (this.fn.i32Locals.has(e.localId)) {
          code.localGet(this.localIndex(e.localId));
          code.f64ConvertI32S();
          return;
        }
        const local = this.fn.localById.get(e.localId);
        if (local?.boxed === true) {
          const box = this.boxTypeForLocal(local);
          code.localGet(this.localIndex(e.localId));
          code.structGet(box, 0);
          if (local.tdz === true) {
            // A TDZ slot reads null until its source-position assign
            // runs: Node's exact catchable ReferenceError (the C
            // emitter's scr_throw_error_named site, ported — name
            // overrides on the %Error base; the builtin table has no
            // %ReferenceError). Scalar payloads unwrap their tdz
            // indirection after the test.
            code.refIsNull();
            this.openIf();
            this.emitSetCellErrorLit("%Error", "ReferenceError", `Cannot access '${local.name}' before initialization`, null);
            this.emitUnwind();
            this.close();
            code.localGet(this.localIndex(e.localId));
            code.structGet(box, 0);
            code.refAsNonNull();
            const inner = this.tdzInnerFor(this.mapTypeSoft(local.type));
            if (inner !== null) code.structGet(inner, 0);
            return;
          }
          return;
        }
        code.localGet(this.localIndex(e.localId));
        return;
      }
      case "call": {
        const callee = this.funcByName.get(e.callee);
        const index = this.funcIndexByName.get(e.callee);
        if (callee === undefined || index === undefined) {
          throw new Error(`call to unknown function "${e.callee}"`);
        }
        // Direct calls pass a null closure — the uniform-ABI dead arg.
        code.refNull(this.fnClosPair(callee).clos);
        // A class method called directly: its receiver (`this`) meets the
        // S119 (a) undefined-receiver fence like a virtual call's.
        const methodRecv = callee.params[0]?.localId === "this.0" && !e.callee.endsWith(".constructor") ? e.args[0] : undefined;
        for (const a of e.args) {
          this.walkValue(a);
          if (a === methodRecv) this.emitUndefRecvFence(a, e.callee.slice(e.callee.lastIndexOf(".") + 1), code);
        }
        // GH #133: a plain call of a receiver-reading function runs with
        // `this` undefined, whatever call encloses it (thisReaders' doc).
        const plainThis = this.thisReaders.has(e.callee) && (e as { keepThis?: true }).keepThis !== true;
        if (plainThis) {
          code.globalGet(this.dyn.undefinedGlobal());
          code.call(this.dyn.thisPush());
        }
        code.call(index);
        if (plainThis) code.call(this.dyn.thisPop());
        if (this.mayThrow.has(e.callee)) this.emitPendingCheck();
        return;
      }

      case "closure": {
        const callee = this.funcByName.get(e.fnName);
        const index = this.funcIndexByName.get(e.fnName);
        if (callee === undefined || index === undefined) {
          throw new Error(`closure over unknown function "${e.fnName}"`);
        }
        this.mb.declareFuncRef(index);
        if (e.captures.length === 0) {
          // Interned: `f === f` is true for a top-level function value.
          const pair = this.fnClosPair(callee);
          let g = this.closInternGlobals.get(e.fnName);
          if (g === undefined) {
            g = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: pair.clos }, true, (w) => {
              w.u8(0xd0);
              w.sleb(pair.clos);
            });
            this.closInternGlobals.set(e.fnName, g);
          }
          code.globalGet(g);
          code.refIsNull();
          this.openIf();
          code.refFunc(index);
          code.structNew(pair.clos);
          code.globalSet(g);
          this.close();
          code.globalGet(g);
          return;
        }
        // captures[] is in the CALLEE's captures order; each is a boxed
        // local of the creating function, whose slot IS the box ref.
        const env = this.envTypeFor(callee);
        code.refFunc(index);
        for (const capturedId of e.captures) code.localGet(this.localIndex(capturedId));
        code.structNew(env);
        // BOARD #89: construction above is COMPLETELY UNCHANGED — this
        // registration is purely additive, teaching universalUnwrapFn's
        // cascade about an env struct that already exists so identity
        // sites answer THROUGH it; it emits no bytecode of its own here.
        if (e.identityOriginal !== undefined) this.registerClosureIdentityOriginal(callee, e.identityOriginal);
        return;
      }

      case "callValue": {
        const ct = e.callee.type;
        if (ct.kind !== "func") throw new Error("callValue on a non-func callee");
        const pair = this.closSigFor(ct, e.loc, false, true);
        if (pair === null) {
          code.unreachable();
          return;
        }
        const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
        const c = this.acquireScratch(closRef);
        this.walkExpr(e.callee);
        // A function-typed slot holding undefined, called: Node's catchable
        // TypeError "<f> is not a function" — a named fence (S119 (a)).
        this.emitUndefRecvFence(
          e.callee as WExpr,
          "()",
          code,
          "calling a function-typed value holding undefined (Node throws a catchable TypeError: <the callee> is not a function — SEMANTICS.md S119 (a))",
        );
        code.localSet(c);
        // Board #234: `r(x)` with `x` an `any` and `r` possibly a typed
        // settler (`new Promise<T>((r) => r(x))`): a held promise is
        // adopted before the cast — when the closure IS T's settler.
        const arg0 = e.args[0];
        const adopt =
          e.args.length === 1 && ct.ret.kind === "void" && this.isTypedDynResolution(arg0 ?? null) &&
          this.typedResolverKeys().has(typeKey(arg0!.type))
            ? this.adoptAsFn(arg0 as TypedDynResolution, e.loc)
            : null;
        if (adopt !== null && arg0 !== undefined && this.isTypedDynResolution(arg0)) {
          const val = this.mapTypeSoft(arg0.type);
          const { env } = this.settlerEnvFor(val, 1);
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          this.walkExpr(arg0.value);
          code.localSet(d);
          code.localGet(c);
          code.refTest(env);
          this.openIfResult(I32);
          code.localGet(c);
          code.refCast(env);
          code.structGet(env, 1);
          code.localGet(d);
          code.call(adopt);
          code.else_();
          code.i32Const(0);
          this.close();
          code.i32Eqz();
          this.openIf();
          code.localGet(c);
          this.walkExpr({ ...arg0, value: { kind: "%wasm.scratch", index: d, type: DYN, loc: arg0.value.loc } as unknown as IrExpr });
          code.localGet(c);
          code.structGet(pair.clos, 0);
          code.callRef(pair.fn);
          if (this.mayThrowIndirect) this.emitPendingCheck();
          this.close();
          this.releaseScratch(dynRef, d);
          this.releaseScratch(closRef, c);
          return;
        }
        code.localGet(c); // arg0: the closure itself (selfRef, env)
        for (const a of e.args) this.walkValue(a);
        // A call through a function value is a plain call: in a module with
        // receiver-reading functions it runs with `this` undefined, never the
        // receiver of a method call around it (thisReaders' doc; the U2
        // review: `o.m = function () { const f = helper; return f(); }`).
        const plainThis = this.thisReaders.size > 0 && (e as { keepThis?: true }).keepThis !== true;
        if (plainThis) {
          code.globalGet(this.dyn.undefinedGlobal());
          code.call(this.dyn.thisPush());
        }
        code.localGet(c);
        code.structGet(pair.clos, 0);
        code.callRef(pair.fn);
        if (plainThis) code.call(this.dyn.thisPop());
        this.releaseScratch(closRef, c);
        // The indirect callee is unknown; one closure target that may
        // throw makes every callValue a check site (may-throw.ts's
        // `indirect` answer, the native rule).
        if (this.mayThrowIndirect) this.emitPendingCheck();
        return;
      }

      case "selfRef":
        // The running closure — arg0, exactly.
        code.localGet(0);
        return;

      case "bin":
        this.emitBin(e);
        return;

      case "unary":
        switch (e.op) {
          case "-": {
            // A literal-only negation folds as V8's parser folds it
            // (float-fold.ts; S036): the canonical NaN, not its negation.
            const negFolded = foldNegation(e);
            if (negFolded !== undefined) {
              code.f64Const(Number.isNaN(negFolded) ? CANONICAL_NAN : negFolded);
              return;
            }
            this.walkExpr(e.operand);
            if (this.undefSlots && mayBeSlotUndef(e.operand as WExpr)) {
              // Unit U (SEMANTICS.md S119): negation only flips the sign
              // bit, so the undefined pattern would survive `-(-x)` —
              // ToNumber the operand first (the pattern becomes NaN).
              this.emitUndefPatternToNaN();
            }
            code.f64Neg();
            return;
          }
          case "!":
            this.walkCond(e.operand);
            code.i32Eqz();
            return;
          case "~":
            this.walkI32(e.operand);
            code.i32Const(-1);
            code.i32Xor();
            code.f64ConvertI32S();
            return;
        }
        return;

      case "incDec": {
        if (this.isI32Binding(e.localId)) {
          // Perf unit P1: an i32 binding (its range proves no overflow).
          const g = this.globalById.get(e.localId);
          const slot = g !== undefined ? this.globalIndex(g, e.loc) : this.localIndex(e.localId);
          const get = (): void => (g !== undefined ? code.globalGet(slot) : code.localGet(slot));
          if (!e.prefix) {
            get();
            code.f64ConvertI32S(); // the result: the old value
          }
          get();
          code.i32Const(1);
          if (e.op === "+") code.i32Add();
          else code.i32Sub();
          if (g !== undefined) code.globalSet(slot);
          else code.localSet(slot);
          if (e.prefix) {
            get();
            code.f64ConvertI32S();
          }
          return;
        }
        // Read, write ±1, yield old (postfix) or new (prefix). Locals use
        // tee / a stacked pre-read; globals re-read after the set (nothing
        // else can write between — single-threaded).
        const add = (): void => {
          code.f64Const(1);
          if (e.op === "+") code.f64Add();
          else code.f64Sub();
        };
        // Unit U (SEMANTICS.md S119): postfix yields ToNumeric(old) — the
        // f64 undefined becomes an ordinary NaN (× 1 is exact for every
        // other value, -0 included).
        const toNumeric = (): void => {
          if (!this.undefSlots) return;
          this.emitUndefPatternToNaN();
        };
        const global = this.globalById.get(e.localId);
        if (global !== undefined) {
          const idx = this.globalIndex(global, e.loc);
          if (e.prefix) {
            code.globalGet(idx);
            add();
            code.globalSet(idx);
            code.globalGet(idx);
          } else {
            code.globalGet(idx); // the result: the old value
            toNumeric();
            code.globalGet(idx);
            add();
            code.globalSet(idx);
          }
          return;
        }
        const local = this.fn.localById.get(e.localId);
        const idx = this.localIndex(e.localId);
        if (local?.boxed === true) {
          const box = this.boxTypeFor(F64);
          const n = this.acquireScratch(F64);
          if (e.prefix) {
            code.localGet(idx);
            code.localGet(idx);
            code.structGet(box, 0);
            add();
            code.localSet(n);
            code.localGet(n);
            code.structSet(box, 0);
            code.localGet(n); // the result: the new value
          } else {
            code.localGet(idx);
            code.structGet(box, 0);
            code.localSet(n); // the old value
            code.localGet(idx);
            code.localGet(n);
            add();
            code.structSet(box, 0);
            code.localGet(n); // the result: the old value
            toNumeric();
          }
          this.releaseScratch(F64, n);
          return;
        }
        if (e.prefix) {
          code.localGet(idx);
          add();
          code.localTee(idx);
        } else {
          code.localGet(idx); // the result: the old value
          toNumeric();
          code.localGet(idx);
          add();
          code.localSet(idx);
        }
        return;
      }

      case "assignExpr": {
        if (this.isI32Binding(e.localId)) {
          this.walkI32Exact(e.value);
          this.bindingSetValue(e.localId, e.loc, false, true);
          code.f64ConvertI32S();
          return;
        }
        // A string is assigned as a VALUE (strings unit S2); walkExpr
        // flattens the result only where it is read flat.
        if (this.nodesLive) this.walkValue(e.value);
        else this.walkExpr(e.value);
        const local = this.fn.localById.get(e.localId);
        if (local?.boxed === true) {
          const soft = this.mapTypeSoft(local.type);
          const box = this.boxTypeFor(soft);
          const v = this.acquireScratch(soft);
          code.localSet(v);
          code.localGet(this.localIndex(e.localId));
          code.localGet(v);
          code.structSet(box, 0);
          code.localGet(v); // the assigned value is the result
          this.releaseScratch(soft, v);
          return;
        }
        this.bindingSet(e.localId, e.loc, !this.nodesLive && e.value.type.kind === "string", true);
        return;
      }

      case "toBool": {
        const k = e.operand.type.kind;
        if (k === "bool") {
          this.walkExpr(e.operand);
          return;
        }
        if (k === "bigint") {
          // not 0n (a null slot is Unit U's undefined: falsy)
          this.walkExpr(e.operand);
          const s = this.acquireScratch(this.big.bigRef());
          code.localTee(s);
          code.refIsNull();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(s);
          code.call(this.big.truthy());
          this.close();
          this.releaseScratch(this.big.bigRef(), s);
          return;
        }
        if (k === "classval" || REF_TRUTHY_KINDS.has(k)) {
          // Every object is truthy; evaluate for effects, answer true.
          // (A class-typed value is never null — null and undefined ride
          // unions, whose own helper answers for them. map/set have the
          // SAME gap — board #17, not this increment's.) Symbol (INC-27
          // U1): every symbol is truthy, unconditionally — there is no
          // falsy symbol in JS, described or not, registered or not — so
          // this is the SAME "evaluate, drop, answer true" shape, never a
          // real branch. Every other ref kind (a generator, map, promise,
          // ...) is an object too — board #204's kept operands reach them.
          this.walkExpr(e.operand);
          if (this.undefSlots && k !== "procStream") {
            // Unit U (SEMANTICS.md S119): the slot's undefined is null —
            // falsy; every object is still truthy.
            code.refIsNull();
            code.i32Eqz();
            return;
          }
          code.drop();
          code.i32Const(1);
          return;
        }
        if (k === "f64" || k === "string") {
          this.walkExpr(e.operand);
          const t = k === "f64" ? F64 : this.strRef;
          const s = this.acquireScratch(t);
          code.localSet(s);
          this.emitTruthiness(k, s);
          this.releaseScratch(t, s);
          return;
        }
        if (k === "union") {
          // The ARM value's ToBoolean via the per-union interned helper.
          const h = this.unionTruthyHelper(e.operand.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.operand);
          code.call(h);
          return;
        }
        this.refuse(`toBool:${k}`, e.loc);
        code.unreachable();
        return;
      }

      case "logical": {
        const k = e.type.kind;
        if (k === "union") {
          // Same value semantics with the per-union truthy helper as the
          // test; both operands carry the union type.
          const h = this.unionTruthyHelper(e.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          const t = this.unions.baseRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          code.localGet(s);
          code.call(h);
          this.openIfResult(t);
          if (e.op === "&&") this.walkExpr(e.right);
          else code.localGet(s);
          code.else_();
          if (e.op === "&&") code.localGet(s);
          else this.walkExpr(e.right);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (k === "dyn" || k === "jsval") {
          // Same value semantics over the checked-dynamic tree, with the
          // runtime ToBoolean (scr_dyn_truthy) as the test: the deciding
          // operand IS the result, and the untaken side never runs.
          // jsval ≡ dyn (increment 21): this arm was previously missing
          // a jsval case (measured — 763-any-flow.ts's `zero || name`,
          // `name && zero`, `zero && name` over `any`-typed operands all
          // fell through to the bare `logical:jsval` refusal below).
          // Structurally identical to the dyn arm — same dyn.truthy()
          // test, same short-circuit shape — since a jsval operand IS a
          // dyn box at runtime with no engine to ask separately.
          const t = this.dyn.dynRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          code.localGet(s);
          code.call(this.dyn.truthy());
          this.openIfResult(t);
          if (e.op === "&&") this.walkExpr(e.right);
          else code.localGet(s);
          code.else_();
          if (e.op === "&&") code.localGet(s);
          else this.walkExpr(e.right);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (k !== "f64" && k !== "string" && k !== "bool") {
          this.refuse(`logical:${k}`, e.loc);
          code.unreachable();
          return;
        }
        // JS value semantics: the result is the deciding operand itself,
        // so the left lands in a scratch its truthiness test reads and the
        // untaken side republishes.
        const t = k === "f64" ? F64 : k === "bool" ? I32 : this.strRef;
        this.walkExpr(e.left);
        const s = this.acquireScratch(t);
        code.localSet(s);
        this.emitTruthiness(k, s);
        this.openIfResult(t);
        if (e.op === "&&") this.walkExpr(e.right);
        else code.localGet(s);
        code.else_();
        if (e.op === "&&") code.localGet(s);
        else this.walkExpr(e.right);
        this.close();
        this.releaseScratch(t, s);
        return;
      }

      case "ternary": {
        if (e.type.kind === "void") {
          // Both arms are void calls (`c ? f() : g()` in statement
          // position) — a plain if.
          this.walkCond(e.cond);
          this.openIf();
          this.walkExpr(e.then);
          code.else_();
          this.walkExpr(e.else_);
          this.close();
          return;
        }
        const t = this.mapType(e.type, e.loc); // refusal names the missing representation
        if (t === null) {
          code.unreachable();
          return;
        }
        // A string ternary in value position keeps its arms as values
        // (strings unit S2: `s = c ? s + x : y + s` stays a node; walkExpr
        // has the flat twin).
        const arm = (x: WExpr): void => (this.nodesLive ? this.walkValue(x) : this.walkExpr(x));
        this.walkCond(e.cond);
        this.openIfResult(t);
        arm(e.then);
        code.else_();
        arm(e.else_);
        this.close();
        return;
      }

      case "seqExpr":
        this.walkBody(e.stmts);
        if (this.nodesLive) this.walkValue(e.result);
        else this.walkExpr(e.result);
        return;

      case "strEq":
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.strEqHelper());
        if (e.negated) code.i32Eqz();
        return;

      case "strCmp": {
        if (this.undefSlots && (mayBeSlotUndef(e.left as WExpr) || mayBeSlotUndef(e.right as WExpr))) {
          // Unit U (SEMANTICS.md S119): a relational comparison with an
          // undefined side compares NaN — false for every operator.
          const l = this.acquireScratch(this.strRef);
          const r = this.acquireScratch(this.strRef);
          this.walkExpr(e.left);
          code.localSet(l);
          this.walkExpr(e.right);
          code.localSet(r);
          code.localGet(l);
          code.refIsNull();
          code.localGet(r);
          code.refIsNull();
          code.i32Or();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(l);
          code.localGet(r);
          code.call(this.strCmpHelper(e.utf16 === true));
          code.i32Const(0);
          if (e.op === "<") code.i32LtS();
          else if (e.op === "<=") code.i32LeS();
          else if (e.op === ">") code.i32GtS();
          else code.i32GeS();
          this.close();
          this.releaseScratch(this.strRef, r);
          this.releaseScratch(this.strRef, l);
          return;
        }
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(this.strCmpHelper(e.utf16 === true));
        code.i32Const(0);
        if (e.op === "<") code.i32LtS();
        else if (e.op === "<=") code.i32LeS();
        else if (e.op === ">") code.i32GtS();
        else code.i32GeS();
        return;
      }

      case "strConcat":
        // A VALUE: a concatenation node at 13 code units or more
        // (strings unit S2, ropes.ts) — `s += x` in a loop is linear.
        if (e.undefNaN !== undefined) {
          this.emitConcatOperandsNaNFenced(e, false);
        } else {
          this.walkValue(e.left);
          if (this.undefSlots && mayBeSlotUndef(e.left as WExpr)) this.emitStrUndefAsText();
          this.walkValue(e.right);
          if (this.undefSlots && mayBeSlotUndef(e.right as WExpr)) this.emitStrUndefAsText();
        }
        code.call(this.ropes.cat());
        this.emitPendingCheck(); // past the length limit: RangeError
        return;

      case "arrayLit": {
        if (e.type.kind !== "array") throw new Error("arrayLit with a non-array type");
        const info = this.vecInfoFor(e.type, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.holes === true) {
          // Unit U (SEMANTICS.md S119 (b)): an elision is a hole — raise
          // the module's holes flag before building.
          code.i32Const(1);
          code.globalSet(this.holesMadeGlobal());
        }
        const spreads = new Set(e.spreads ?? []);
        // Fast path — plain literals build the exact-size buffer straight
        // off the stack (array.new_fixed caps at 10000 operands).
        if (spreads.size === 0 && e.elems.length <= 10000) {
          code.i32Const(e.elems.length);
          for (const el of e.elems) this.walkValue(el);
          code.arrayNewFixed(info.bufType, e.elems.length);
          code.structNew(info.struct);
          return;
        }
        // Spread path: build incrementally IN SOURCE ORDER — a spread
        // copies its source's elements at ITS position, before later
        // element expressions run (JS-exact: [...xs, xs.push(9)] must not
        // see the push in the spread's copy).
        const vec = this.acquireScratch(this.vecs.vecRef(info));
        code.i32Const(0);
        code.i32Const(0);
        code.arrayNewDefault(info.bufType);
        code.structNew(info.struct);
        code.localSet(vec);
        e.elems.forEach((el, i) => {
          code.localGet(vec);
          this.walkValue(el);
          code.call(spreads.has(i) ? this.vecs.pushSpread(info) : this.vecs.pushOne(info));
        });
        code.localGet(vec);
        this.releaseScratch(this.vecs.vecRef(info), vec);
        return;
      }

      case "arrayNewLen": {
        if (e.type.kind !== "array") throw new Error("arrayNewLen with a non-array type");
        const info = this.vecInfoFor(e.type, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.length);
        code.call(this.vecs.newLen(info));
        // Board #174 (INC-27 U4): newLen leaves every slot at the element's
        // wasm default — a null ref for a union element — where JS reads
        // `undefined` from a mapper-less `Array.from<T | undefined>({
        // length })`. A union element with an undefined arm is filled with
        // that arm's interned unit instance, and an `any[]` with the undefined
        // box (a null dyn slot is a hole, GH #214), so every read is Node's.
        const elem = e.type.elem;
        const undefTag = elem.kind === "union" ? this.undefinedArmTag(elem.unionId) : -1;
        if (undefTag >= 0 || dynElemHooks(() => this.dyn).owns(info)) {
          const vref = this.vecs.vecRef(info);
          const v = this.acquireScratch(vref);
          const i = this.acquireScratch(I32);
          code.localSet(v);
          code.i32Const(0);
          code.localSet(i);
          const breakPos = this.openBlock();
          const loopPos = this.openLoop();
          code.localGet(i);
          code.localGet(v);
          code.structGet(info.struct, LEN);
          code.i32GeS();
          this.brTo(breakPos, true);
          code.localGet(v);
          code.structGet(info.struct, BUF);
          code.localGet(i);
          if (undefTag >= 0) code.globalGet(this.unions.unitGlobal(undefTag));
          else this.vecs.emitUndef(code, info);
          code.arraySet(info.bufType);
          code.localGet(i);
          code.i32Const(1);
          code.i32Add();
          code.localSet(i);
          this.brTo(loopPos, false);
          this.close();
          this.close();
          code.localGet(v);
          this.releaseScratch(I32, i);
          this.releaseScratch(vref, v);
        }
        return;
      }

      case "arrayGet": {
        const at = e.arr.type;
        if (at.kind !== "array") throw new Error("arrayGet on a non-array receiver");
        const info = this.vecInfoFor(at, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && e.index.type.kind === "f64" && inInt32(this.rangeOf(e.index))) {
          // Perf unit P1: an int32-valued index, read as an i32.
          this.walkExpr(e.arr);
          this.walkI32Exact(e.index);
          const mark = (e.arr as { undefRecv?: string }).undefRecv;
          if ((mark === undefined || mark === "\0") && !this.recvProven(e.arr as WExpr)) {
            const vr = this.mapType(at, e.loc);
            if (vr !== null) {
              const ai = this.acquireScratch(I32);
              const ar = this.acquireScratch(vr);
              code.localSet(ai);
              code.localTee(ar);
              code.refIsNull();
              this.openIf();
              code.localGet(ai);
              code.f64ConvertI32S();
              code.call(this.undefIndexThrowHelper());
              this.emitUnwind();
              this.close();
              code.localGet(ar);
              code.localGet(ai);
              this.releaseScratch(vr, ar);
              this.releaseScratch(I32, ai);
            }
          }
          code.call(this.vecs.getOrUndefI32(info));
          if (at.elem.kind === "union" && this.undefinedArmTag(at.elem.unionId) >= 0) {
            const u = this.acquireScratch(this.unions.baseRef());
            code.localTee(u);
            code.structGet(this.unions.base(), 0);
            code.i32Const(UNDEF_UNION_TAG);
            code.i32Eq();
            this.openIfResult(this.unions.baseRef());
            this.emitSlotUndef(at.elem, e.loc);
            code.else_();
            code.localGet(u);
            this.close();
            this.releaseScratch(this.unions.baseRef(), u);
          }
          return;
        }
        this.walkExpr(e.arr);
        this.walkExpr(e.index);
        // An array slot holding undefined, indexed: Node's catchable
        // TypeError "Cannot read properties of undefined (reading '<i>')",
        // the index evaluated first as V8 does (S119 (a)). A literal index
        // the lowerer marked was tested already (emitMarkedRecvCheck).
        const mark = (e.arr as { undefRecv?: string }).undefRecv;
        if (this.undefSlots && (mark === undefined || mark === "\0") && !this.recvProven(e.arr as WExpr) && e.index.type.kind === "f64") {
          const vr = this.mapType(at, e.loc);
          if (vr !== null) {
            const ai = this.acquireScratch(F64);
            const ar = this.acquireScratch(vr);
            code.localSet(ai);
            code.localTee(ar);
            code.refIsNull();
            this.openIf();
            code.localGet(ai);
            code.call(this.undefIndexThrowHelper());
            this.emitUnwind();
            this.close();
            code.localGet(ar);
            code.localGet(ai);
            this.releaseScratch(vr, ar);
            this.releaseScratch(F64, ai);
          }
        }
        if (this.undefSlots) {
          // Unit U (SEMANTICS.md S119): an index naming no element reads
          // undefined. A union vector's absent slot (null) is mapped to
          // the union's own undefined instance here.
          code.call(this.vecs.getOrUndef(info));
          if (at.elem.kind === "union" && this.undefinedArmTag(at.elem.unionId) >= 0) {
            // the union's own undefined arm for a read past the end or a
            // hole (the vector's reserved-tag instance)
            const u = this.acquireScratch(this.unions.baseRef());
            code.localTee(u);
            code.structGet(this.unions.base(), 0);
            code.i32Const(UNDEF_UNION_TAG);
            code.i32Eq();
            this.openIfResult(this.unions.baseRef());
            this.emitSlotUndef(at.elem, e.loc);
            code.else_();
            code.localGet(u);
            this.close();
            this.releaseScratch(this.unions.baseRef(), u);
          }
          return;
        }
        code.call(this.vecs.get(info));
        return;
      }

      case "arrIntrinsic":
        this.emitArrIntrinsic(e);
        return;

      case "mapNew": {
        if (e.type.kind !== "map") throw new Error("mapNew with a non-map type");
        const info = this.mapInfoFor(e.type, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.seed === undefined || e.seed.length === 0) {
          code.call(this.maps.new_(info));
          return;
        }
        // Construct empty + set() each pair in SOURCE order (a repeated
        // key overwrites — set()'s own contract already gives "first
        // position wins, last write wins" for free, matching Node).
        const mapRef = this.maps.mapRef(info);
        const mp = this.acquireScratch(mapRef);
        code.call(this.maps.new_(info));
        code.localSet(mp);
        for (const pair of e.seed) {
          code.localGet(mp);
          this.walkExpr(pair.key);
          this.walkExpr(pair.value);
          code.call(this.maps.set(info));
        }
        code.localGet(mp);
        this.releaseScratch(mapRef, mp);
        return;
      }

      case "mapIntrinsic":
        this.emitMapIntrinsic(e);
        return;

      case "setNew": {
        if (e.type.kind !== "set") throw new Error("setNew with a non-set type");
        const info = this.mapInfoFor(e.type, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.seed === undefined) {
          code.call(this.maps.new_(info));
          return;
        }
        const seedType = e.seed.type;
        if (seedType.kind !== "array") throw new Error("setNew seed is not an array");
        const vecInfo = this.vecInfoFor(seedType, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        const mapRef = this.maps.mapRef(info);
        const mp = this.acquireScratch(mapRef);
        code.call(this.maps.new_(info));
        code.localSet(mp);
        code.localGet(mp);
        this.walkExpr(e.seed);
        code.call(this.maps.addAll(info, vecInfo.struct, (c) => emitVecRead(c, vecInfo, dynElemHooks(() => this.dyn), "get")));
        code.localGet(mp);
        this.releaseScratch(mapRef, mp);
        return;
      }

      case "setIntrinsic":
        this.emitSetIntrinsic(e);
        return;

      case "recordLit": {
        if (e.type.kind !== "record") throw new Error("recordLit with a non-record type");
        const info = this.recordInfo(e.type.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        // Allocate with defaults, fill in SOURCE order (JS evaluation
        // order) — canonical struct layout never reorders effects.
        const recRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
        const rec = this.acquireScratch(recRef);
        code.structNewDefault(info.struct);
        code.localSet(rec);
        if (info.overflow !== null) {
          // Hybrid shape: the overflow map is ALWAYS a fresh empty map at
          // construction (C does the same — scr_object.c's newFn), set
          // BEFORE any field value evaluates (allocation itself has no
          // observable effects, so this is safe ahead of source order —
          // increment-17 stage A's mapNew seed-pair contract: "construct
          // empty, then interleave writes"). The field's declared wasm
          // type is nullable (structNewDefault needs every field
          // defaultable, and a non-nullable ref never is) — this write is
          // what keeps it non-null in practice for every later read.
          code.localGet(rec);
          code.call(this.maps.new_(info.overflow));
          code.structSet(info.struct, info.fieldIndex.size);
        }
        for (const f of e.fields) {
          if (f.drop === true) {
            // The mapping dropped this field: the expression still runs
            // in its source-order slot; nothing stores.
            this.walkExpr(f.value);
            if (f.value.type.kind !== "void") code.drop();
            continue;
          }
          if (f.overflow === true) {
            // An undeclared key of a hybrid shape — insert into the
            // overflow map in list order, interleaved with declared
            // writes (nodes.ts's recordLit doc: "one list keeps JS
            // source-order evaluation").
            if (info.overflow === null) {
              throw new Error(`wasm emitter bug: recordLit overflow field ${f.name} on non-hybrid shape ${e.type.shapeId}`);
            }
            code.localGet(rec);
            code.structGet(info.struct, info.fieldIndex.size);
            this.pushStrLit(f.name);
            this.walkExpr(f.value);
            code.call(this.maps.set(info.overflow));
            continue;
          }
          const idx = info.fieldIndex.get(f.name);
          if (idx === undefined) throw new Error(`recordLit field ${f.name} not on shape ${e.type.shapeId}`);
          code.localGet(rec);
          this.walkValue(f.value);
          this.emitNoteExplicitUndef(f.value as WExpr, f.value.type, e.loc);
          code.structSet(info.struct, idx);
        }
        code.localGet(rec);
        this.releaseScratch(recRef, rec);
        return;
      }

      case "recordGet": {
        const info = this.recordInfo(e.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        const idx = info.fieldIndex.get(e.field);
        if (idx === undefined) throw new Error(`recordGet field ${e.field} not on shape ${e.shapeId}`);
        this.walkExpr(e.obj);
        if (e.spreadCopy === true && this.undefSlots && !this.recvProven(e.obj as WExpr)) {
          // `{ ...r }` over a slot holding undefined copies nothing: JS's
          // spread ignores undefined, so the field is a missing key
          // (SEMANTICS.md S119 (i)).
          const rt = this.mapType(e.obj.type, e.loc);
          const ft = this.mapType(e.type, e.loc);
          if (rt === null || ft === null) {
            code.unreachable();
            return;
          }
          const o = this.acquireScratch(rt);
          code.localTee(o);
          code.refIsNull();
          this.openIfResult(ft);
          if (this.undefMarksLive) {
            code.i32Const(1);
            code.globalSet(this.undefFlag("missing"));
          }
          this.emitSlotUndef(e.type, e.loc);
          code.else_();
          code.localGet(o);
          code.structGet(info.struct, idx);
          this.close();
          this.releaseScratch(rt, o);
          return;
        }
        this.emitUndefRecvFence(e.obj, e.field, code);
        code.structGet(info.struct, idx);
        return;
      }

      case "recordKeyGet": {
        const objT = e.obj.type;
        if (objT.kind !== "record") throw new Error("recordKeyGet on a non-record receiver");
        const helper = this.recordKeyGetHelper(objT.shapeId, e.type, e.overflowOnly === true, e.loc);
        if (helper === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        this.walkExpr(e.key);
        code.call(helper);
        return;
      }

      case "recordOrder": {
        // GH #132: the order slot, or the fast path's undefined (null).
        const info = this.recordInfo(e.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (info.order === null) {
          this.walkExpr(e.obj);
          code.drop();
          if (e.hi === true) code.f64Const(0);
          else this.emitSlotUndef(e.type, e.loc);
          return;
        }
        this.walkExpr(e.obj);
        code.structGet(info.struct, info.order + (e.hi === true ? 1 : 0));
        return;
      }

      case "recordOvfKeys": {
        const objT = e.obj.type;
        if (objT.kind !== "record") throw new Error("recordOvfKeys on a non-record receiver");
        const info = this.recordInfo(objT.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (info.overflow === null) throw new Error(`emitter bug: recordOvfKeys on non-hybrid shape ${objT.shapeId}`);
        if (e.type.kind !== "array") throw new Error("recordOvfKeys result is not an array");
        const vecInfo = this.vecInfoFor(e.type, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        code.structGet(info.struct, info.fieldIndex.size);
        code.call(this.maps.keysJsOrder(info.overflow, vecInfo.struct, vecInfo.bufType));
        if (e.part !== undefined) code.call(this.ovfKeysPartHelper(vecInfo, e.part));
        return;
      }

      case "toString": {
        const k = e.operand.type.kind;
        if (k === "f64") {
          this.walkExpr(e.operand);
          code.call(this.f64ToStrHelper());
          return;
        }
        if (k === "bigint") {
          // decimal, no suffix (String(1n) is "1"); a null slot is Unit
          // U's undefined
          this.walkExpr(e.operand);
          const s = this.acquireScratch(this.big.bigRef());
          code.localTee(s);
          code.refIsNull();
          this.openIfResult(this.strRef);
          this.pushStrLit("undefined");
          code.else_();
          code.localGet(s);
          code.call(this.big.toStr10());
          this.close();
          this.releaseScratch(this.big.bigRef(), s);
          return;
        }
        if (k === "bool") {
          this.walkExpr(e.operand);
          if (this.undefSlots && mayBeSlotUndef(e.operand as WExpr)) {
            // Unit U (SEMANTICS.md S119): the bool undefined is 2.
            const b = this.acquireScratch(I32);
            code.localTee(b);
            code.i32Const(UNDEF_BOOL);
            code.i32Eq();
            this.openIfResult(this.strRef);
            this.pushStrLit("undefined");
            code.else_();
            code.localGet(b);
            this.openIfResult(this.strRef);
            this.pushStrLit("true");
            code.else_();
            this.pushStrLit("false");
            this.close();
            this.close();
            this.releaseScratch(I32, b);
            return;
          }
          this.openIfResult(this.strRef);
          this.pushStrLit("true");
          code.else_();
          this.pushStrLit("false");
          this.close();
          return;
        }
        if (k === "string" && this.undefSlots) {
          // Unit U: String(s) of a string slot holding undefined.
          this.walkValue(e.operand);
          this.emitStrUndefAsText();
          this.emitFlat();
          return;
        }
        if (k === "union") {
          // The ARM value's ToString via the per-union interned helper
          // (arms frontend-fenced to unit/string/f64/bool).
          const h = this.unionToStrHelper(e.operand.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.operand);
          code.call(h);
          return;
        }
        if (k === "dyn") {
          // String(u) / `${u}` over a checked-dynamic value — the C
          // emitter's sc_ds walker, which is NOT typeof's table and not
          // the `u.toString()` method spelling (see dyn.ts's toStr), with
          // GH #134's object protocol: a `toString` / `valueOf` member is
          // called (dyn.ts toStrUser), its throw propagates.
          this.walkExpr(e.operand);
          if (e.hint === "default") {
            // The `+` operator's operand: ToPrimitive with the default
            // hint (valueOf first) — whose answer is a primitive, or an
            // object with no toString member to call — then ToString.
            code.call(this.dynToPrimNumFn());
            this.emitPendingCheck();
            code.call(this.dyn.toStr());
            return;
          }
          code.call(this.dyn.toStrUser());
          this.emitPendingCheck();
          return;
        }
        if (k === "caught") {
          // String(e) over the exception snapshot — scr_caught_to_string
          // ported. Scalars format directly (the SAME arms as f64/bool/
          // string above, over the snapshot's fields instead of a live
          // value); an OBJ payload inside %Error's interval renders
          // through the identical helper `e.toString()` on a statically
          // -typed Error uses (errToStrHelper — the "error.toString"
          // libCall, scr_error_to_string ported once already, verified
          // against Node's own bracketed NodeError texts, e.g. Buffer.from
          // (123)'s "TypeError [ERR_INVALID_ARG_TYPE]: ..."). Everything
          // else — a thrown array/closure/record/union, or a class outside
          // the %Error hierarchy (EXC_REF, and non-Error EXC_OBJ) — is the
          // Object.prototype.toString default "[object Object]": the cell
          // type-erases those payloads to one untyped ref with no shape to
          // walk, the same representation limit S021/S022 document for the
          // `unknown`-crossing sibling of this same snapshot.
          const exc = this.exc();
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.operand);
          code.localSet(c);
          const kind = this.acquireScratch(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.localSet(kind);
          const kindIs = (tag: number): void => {
            code.localGet(kind);
            code.i32Const(tag);
            code.i32Eq();
          };
          kindIs(EXC_F64);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 1);
          code.call(this.f64ToStrHelper());
          code.else_();
          kindIs(EXC_BOOL);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 1);
          code.f64Const(0);
          code.f64Ne();
          this.openIfResult(this.strRef);
          this.pushStrLit("true");
          code.else_();
          this.pushStrLit("false");
          this.close();
          code.else_();
          kindIs(EXC_STR);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          emitFlatCast(code, this.strType);
          code.else_();
          // OBJ AND inside %Error's interval — everything else (including
          // REF) falls to the default text. The interval read is only
          // valid once kind is confirmed OBJ (the same gating caughtToDyn
          // uses): a REF payload's field 3 is whatever an EARLIER OBJ
          // throw left behind (tryCatch's snapshot always copies all four
          // cell globals), never meaningful on its own.
          code.localGet(kind);
          code.i32Const(EXC_OBJ);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 3);
          this.emitErrIntervalTest(code);
          code.else_();
          code.i32Const(0);
          this.close();
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          code.refCast(exc.errT);
          if (this.dynValuesLive) code.call(this.errToStrLiveHelper("caught"));
          else code.call(this.errToStrHelper());
          code.else_();
          // A thrown DYNAMIC value converts through dyn toStr — its
          // array, number and string texts, a null-prototype object's
          // named refusal, a container stand-in's class tag — in every
          // module (board #228: this was once gated on the module also
          // building one of the latter two). Every other payload keeps the
          // default text.
          if (!this.dynValuesLive) {
            this.pushStrLit("[object Object]");
          } else {
            code.localGet(kind);
            code.i32Const(EXC_REF);
            code.i32Eq();
            this.openIfResult(I32);
            code.localGet(c);
            code.structGet(exc.caughtT, 2);
            code.refTest(this.dyn.dynT());
            code.else_();
            code.i32Const(0);
            this.close();
            this.openIfResult(this.strRef);
            code.localGet(c);
            code.structGet(exc.caughtT, 2);
            code.refCast(this.dyn.dynT());
            // GH #134: its own toString / valueOf member runs, and its
            // throw propagates (the pending check below).
            code.call(this.dyn.toStrUser());
            code.else_();
            this.pushStrLit("[object Object]");
            this.close();
          }
          this.close();
          this.close();
          this.close();
          this.close();
          this.releaseScratch(I32, kind);
          this.releaseScratch(this.caughtRef(), c);
          if (this.dynValuesLive) this.emitPendingCheck();
          return;
        }
        if (k === "record") {
          if (this.qsNullProtoType(e.operand.type)) {
            // Node: a null-prototype object has no toString, so its
            // ToString throws "Cannot convert object to primitive value".
            this.refuse(`libCall:${this.nullProtoOrigin(e.operand.type)}:null-proto-tostring`, e.loc);
            code.unreachable();
            return;
          }
          // ToString(record) is Object.prototype.toString.call(record) =
          // the CONSTANT "[object Object]" — no field enumeration, ever
          // (INC-27 U2). The OPERAND still evaluates first — side
          // effects observable — walkExpr pushes the record ref, which
          // this arm discards unread, exactly the "[object Object]"
          // fallback the caught-object arm above already uses for the
          // same constant.
          this.walkExpr(e.operand);
          code.drop();
          this.pushStrLit("[object Object]");
          return;
        }
        this.refuse(`toString:${k}`, e.loc);
        code.unreachable();
        return;
      }

      /* ── tagged unions (see the unions block above walkFunction) ─────── */

      case "unionWrap": {
        const vt = e.value.type;
        if (isUnitType(vt)) {
          // No payload and no evaluation: a unit-typed value is a pure
          // unitLit (the frontend's slot contract) — every wrap yields
          // THE interned immortal instance for the tag.
          code.globalGet(this.unions.unitGlobal(e.tag));
          return;
        }
        if (vt.kind === "void") {
          // A void call flowing into an undefined arm: effects first,
          // then the interned instance.
          this.walkExpr(e.value);
          code.globalGet(this.unions.unitGlobal(e.tag));
          return;
        }
        const st = this.unionArmStruct(e.unionId, e.tag, e.loc);
        if (st === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && mayBeSlotUndef(e.value as WExpr) && vt.kind !== "dyn" && vt.kind !== "jsval" && vt.kind !== "caught") {
          // Unit U (SEMANTICS.md S119): a plain value holding its slot's
          // undefined wraps as the union's undefined, not as an arm.
          const pv = this.mapTypeSoft(vt);
          const v = this.acquireScratch(pv);
          this.walkValue(e.value);
          code.localTee(v);
          this.emitIsUndefOnStack(vt);
          this.openIfResult(this.unions.baseRef());
          this.emitSlotUndef({ kind: "union", unionId: e.unionId }, e.loc);
          code.else_();
          code.i32Const(e.tag);
          code.localGet(v);
          this.emitArmBox(code, e.unionId, this.unionDef(e.unionId).arms, e.tag, st);
          this.close();
          this.releaseScratch(pv, v);
          return;
        }
        code.i32Const(e.tag);
        this.walkValue(e.value);
        // A class operand here is a `new`: exactly its own arm already.
        code.structNew(st);
        return;
      }

      case "unionNarrow": {
        // Tag-UNCHECKED extraction — the frontend emits this only under
        // tsc's proof, and the cast can only fail on a frontend bug (it
        // traps loudly rather than misreading).
        const st = this.unionArmStruct(e.unionId, e.tag, e.loc);
        if (st === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && !isUnitType(e.type)) {
          // Unit U (SEMANTICS.md S119): the checker narrows by ASSIGNMENT
          // too (`const v: T | undefined = xs[i]` reads as T), so the box
          // may hold the union's undefined — it narrows to the arm's own
          // undefined. Any other arm is still the loud trap.
          const vt = this.mapTypeSoft(e.type);
          const u = this.acquireScratch(this.unions.baseRef());
          this.walkExpr(e.value);
          const arms = this.unionDef(e.unionId).arms;
          const widen = this.unionClasses.widen(e.unionId, arms, e.tag);
          if (widen !== null) code.call(widen);
          code.localTee(u);
          // Narrowing assert mode (unit N1) and the checked residual (N2):
          // ir/checked-narrowing.ts.
          const stop = bridgeStop(e, `member ${e.tag} of its union`);
          if (stop !== null || (this.classUnions && checksNarrowing(e, () => arms))) {
            // The cast below compares layouts, and a write the checker did
            // not track can leave an arm of the same one: the tag decides.
            code.structGet(this.unions.base(), 0);
            code.i32Const(e.tag);
            code.i32Eq();
          } else {
            code.refTest(st);
          }
          this.openIfResult(vt);
          code.localGet(u);
          code.refCast(st);
          code.structGet(st, 1);
          code.else_();
          code.localGet(u);
          this.emitIsUndefOnStack({ kind: "union", unionId: e.unionId });
          code.i32Eqz();
          this.openIf();
          // GH #126 (SEMANTICS.md S122): the box holds another arm — a
          // checked dynamic value whose discriminant or shape lied about
          // its type (`JSON.parse('{"kind":"c"}') as U`, then `u.kind ===
          // "a"` narrowing the else branch to the other arm). Node reads on
          // regardless; this tier stops by name, never a bare trap.
          const at = this.fenceSiteTag(e.loc);
          if (stop !== null) this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${at}`);
          else {
            this.emitFenceFatal(
              code,
              (c) => this.pushStrLitInto(c, "a value narrowed to one member of a union holds another member (the member the type checker narrowed to is not the one the value holds: a dynamic value checked into the union carried a discriminant or shape its static type does not admit, or a write the checker did not track, such as one inside a called function, replaced it — SEMANTICS.md S122)"),
              `SC1100${at}`,
            );
          }
          this.close();
          this.emitSlotUndef(e.type, e.loc);
          this.close();
          this.releaseScratch(this.unions.baseRef(), u);
          return;
        }
        this.walkExpr(e.value);
        const stop = bridgeStop(e, `member ${e.tag} of its union`);
        if (stop !== null) {
          // Without undefined slots (no WasmGC build lowers so today), the
          // same exact tag test, with nothing to pass through.
          const u = this.acquireScratch(this.unions.baseRef());
          code.localTee(u);
          code.structGet(this.unions.base(), 0);
          code.i32Const(e.tag);
          code.i32Ne();
          this.openIf();
          this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${this.fenceSiteTag(e.loc)}`);
          this.close();
          code.localGet(u);
          this.releaseScratch(this.unions.baseRef(), u);
        }
        code.refCast(st);
        code.structGet(st, 1);
        return;
      }

      case "unionIsTag": {
        this.walkExpr(e.value);
        code.structGet(this.unions.base(), 0);
        code.i32Const(e.tag);
        if (e.negated) code.i32Ne();
        else code.i32Eq();
        return;
      }

      case "unionEq": {
        const h = this.unionEqHelper(e.unionId, e.sameValue, e.loc);
        if (h === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(h);
        if (e.negated) code.i32Eqz();
        return;
      }

      case "unionDisc": {
        // Shared-field read: switch on the tag, read the (same-typed)
        // field from the concretely-cast payload. Every arm resolves
        // BEFORE any emission — one out-of-tier arm refuses the whole
        // read, never partial code.
        const def = this.unionDef(e.unionId);
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const overClasses = this.classUnions && isClassUnion(def.arms);
        const plan: { struct: number; rec: number; field: number }[] = [];
        for (let i = 0; i < def.arms.length; i++) {
          const armT = def.arms[i]!;
          if (overClasses && armT.kind === "object") {
            const at = this.classField(armT.className, e.field, e.loc);
            const st = this.unionArmStruct(e.unionId, i, e.loc);
            if (at === null || st === null) {
              code.unreachable();
              return;
            }
            plan.push({ struct: st, rec: at.info.struct, field: at.index });
            continue;
          }
          if (armT.kind !== "record") {
            // A class arm beside no other class waits on class objects.
            this.refuse(`unionDisc:arm:${armT.kind}`, e.loc);
            code.unreachable();
            return;
          }
          const info = this.recordInfo(armT.shapeId, e.loc, false);
          const st = this.unionArmStruct(e.unionId, i, e.loc);
          if (info === null || st === null) {
            code.unreachable();
            return;
          }
          const field = info.fieldIndex.get(e.field);
          if (field === undefined) throw new Error(`unionDisc field ${e.field} not on shape ${armT.shapeId}`);
          plan.push({ struct: st, rec: info.struct, field });
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.value);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        // Nested if-chain over tags; the innermost else is the
        // corrupted-tag trap (loud, like the C backend's default case). Over
        // classes it is the slot's undefined (S119): Node's TypeError.
        for (const [i, p] of plan.entries()) {
          code.localGet(t);
          code.i32Const(i);
          code.i32Eq();
          this.openIfResult(rt);
          code.localGet(u);
          code.refCast(p.struct);
          code.structGet(p.struct, 1);
          code.structGet(p.rec, p.field);
          code.else_();
        }
        if (overClasses && !this.recvProven(e.value as WExpr)) this.emitUndefReadThrow(e.field);
        else code.unreachable();
        for (let i = 0; i < plan.length; i++) this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "unionKeyGet": {
        // The unionDisc generalization: per arm, a statically-resolved
        // answer at the JOIN type — a declared literal field reads its
        // slot (wrapping an arm-typed answer into the join), a unit arm
        // answers the join's interned undefined arm, and anything else
        // (a runtime key, or a literal touching only an arm's overflow
        // map) rides the SAME %w.rkg helper a single-record keyed read
        // uses — recordKeyGetHelper already does declared-then-overflow-
        // then-miss-policy generically per (shape, resultType), so this
        // is routing, not reimplementing (increment 17 stage C). Array
        // arms wait on their own machinery.
        const def = this.unionDef(e.unionId);
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const resultUnionId = e.type.kind === "union" ? e.type.unionId : null;
        const literal = e.key.kind === "strLit" ? e.key.value : null;
        type ArmPlan =
          | { kind: "unit"; global: number }
          | { kind: "read"; struct: number; rec: number; field: number; wrap: { tag: number; struct: number } | null }
          | { kind: "keyed"; struct: number; helper: number };
        const plan: ArmPlan[] = [];
        for (let i = 0; i < def.arms.length; i++) {
          const armT = def.arms[i]!;
          if (isUnitType(armT)) {
            // The optional-chain tail's short-circuit: undefined.
            if (resultUnionId === null) throw new Error("unionKeyGet unit arm without a union result");
            const utag = this.undefinedArmTag(resultUnionId);
            if (utag < 0) throw new Error("unionKeyGet unit arm without an undefined result arm");
            plan.push({ kind: "unit", global: this.unions.unitGlobal(utag) });
            continue;
          }
          if (armT.kind === "array") {
            // The string-key → element-index runtime path is not in tier.
            this.refuse("unionKeyGet:arm:array", e.loc);
            code.unreachable();
            return;
          }
          if (armT.kind !== "record") throw new Error(`unionKeyGet arm of kind ${armT.kind}`);
          const shape = this.recordShapes.get(armT.shapeId);
          if (shape === undefined) throw new Error(`unknown record shape ${armT.shapeId}`);
          const declared = literal !== null ? shape.fields.find((f) => f.name === literal) : undefined;
          if (declared === undefined) {
            // A LITERAL key naming no declared field is known to touch
            // only the overflow at compile time (overflowOnly = true, an
            // optimization recordKeyGetHelper's own contract already
            // supports); a genuinely runtime key must still check the
            // declared chain, since the checker never proved it misses.
            const helper = this.recordKeyGetHelper(armT.shapeId, e.type, literal !== null, e.loc);
            const st2 = this.unionArmStruct(e.unionId, i, e.loc);
            if (helper === null || st2 === null) {
              code.unreachable();
              return;
            }
            plan.push({ kind: "keyed", struct: st2, helper });
            continue;
          }
          const info = this.recordInfo(armT.shapeId, e.loc, false);
          const st = this.unionArmStruct(e.unionId, i, e.loc);
          if (info === null || st === null) {
            code.unreachable();
            return;
          }
          const field = info.fieldIndex.get(declared.name);
          if (field === undefined) throw new Error(`unionKeyGet field ${declared.name} not on shape ${armT.shapeId}`);
          if (typeEquals(declared.type, e.type)) {
            plan.push({ kind: "read", struct: st, rec: info.struct, field, wrap: null });
            continue;
          }
          if (resultUnionId === null || isUnitType(declared.type)) {
            throw new Error(`unionKeyGet arm answer ${declared.type.kind} outside the join`);
          }
          const wtag = this.unionArmTag(resultUnionId, declared.type);
          if (wtag < 0) throw new Error(`unionKeyGet arm answer ${declared.type.kind} outside the join`);
          const wstruct = this.unionArmStruct(resultUnionId, wtag, e.loc);
          if (wstruct === null) {
            code.unreachable();
            return;
          }
          plan.push({ kind: "read", struct: st, rec: info.struct, field, wrap: { tag: wtag, struct: wstruct } });
        }
        // The key evaluates ONCE, before the switch — its effects are
        // owed even for a plan with no "keyed" entry. A "keyed" entry
        // needs the VALUE too (recordKeyGetHelper's second parameter), so
        // it survives in a scratch instead of dropping.
        const needsKey = plan.some((p) => p.kind === "keyed");
        let keyLocal = -1;
        if (needsKey) {
          keyLocal = this.acquireScratch(this.strRef);
          this.walkExpr(e.key);
          code.localSet(keyLocal);
        } else {
          this.walkExpr(e.key);
          code.drop();
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.value);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        for (const [i, p] of plan.entries()) {
          code.localGet(t);
          code.i32Const(i);
          code.i32Eq();
          this.openIfResult(rt);
          if (p.kind === "unit") {
            code.globalGet(p.global);
          } else if (p.kind === "read") {
            if (p.wrap !== null) code.i32Const(p.wrap.tag);
            code.localGet(u);
            code.refCast(p.struct);
            code.structGet(p.struct, 1);
            code.structGet(p.rec, p.field);
            if (p.wrap !== null) this.emitArmBox(code, resultUnionId!, this.unionDef(resultUnionId!).arms, p.wrap.tag, p.wrap.struct);
          } else {
            code.localGet(u);
            code.refCast(p.struct);
            code.structGet(p.struct, 1);
            code.localGet(keyLocal);
            code.call(p.helper);
          }
          code.else_();
        }
        code.unreachable();
        for (let i = 0; i < plan.length; i++) this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        if (needsKey) this.releaseScratch(this.strRef, keyLocal);
        return;
      }

      case "nullish": {
        // `a ?? b`: the left's runtime TAG against its unit arms as the
        // test (JS-exact — 0/""/false do NOT take the right side); the
        // right runs lazily. Pass-through answers the left box itself;
        // the narrowed shape extracts the single non-unit arm's payload
        // under the checker's proof.
        const lt = e.left.type;
        if (lt.kind === "dyn" || lt.kind === "jsval") {
          // A checked-dynamic OR island (jsval ≡ dyn, increment 21) left:
          // the RUNTIME KIND decides (only undefined and null take the
          // default — 0, "" and false do not), and both sides are already
          // dyn-represented, so there is no narrowing to do and the box
          // passes through. validate.ts's jsval and dyn nullish arms both
          // require e.type to match e.left.type exactly, so one wasm shape
          // serves both — the result's static kind never drives a branch
          // here.
          const t = this.dyn.dynRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          this.emitDynNullish(s);
          this.openIfResult(t);
          this.walkExpr(e.right);
          code.else_();
          code.localGet(s);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (lt.kind !== "union") {
          this.refuse(`nullish:${lt.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const def = this.unionDef(lt.unionId);
        const unitTags = def.arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
        if (unitTags.length === 0) throw new Error("nullish union lacks unit arms");
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const passThrough = typeEquals(e.type, lt);
        let narrow: number | null = null;
        if (!passThrough) {
          const tag = this.unionArmTag(lt.unionId, e.type);
          if (tag < 0) throw new Error("nullish narrowed outside the union");
          narrow = this.unionArmStruct(lt.unionId, tag, e.loc);
          if (narrow === null) {
            code.unreachable();
            return;
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.left);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        unitTags.forEach((tag, i) => {
          code.localGet(t);
          code.i32Const(tag);
          code.i32Eq();
          if (i > 0) code.i32Or();
        });
        if (this.undefSlots) {
          // Unit U (SEMANTICS.md S119): the union's undefined is its
          // reserved tag (no undefined arm) — nullish too.
          code.localGet(t);
          code.i32Const(UNDEF_UNION_TAG);
          code.i32Eq();
          code.i32Or();
        }
        this.openIfResult(rt);
        this.walkExpr(e.right);
        code.else_();
        if (passThrough) {
          code.localGet(u);
        } else {
          code.localGet(u);
          code.refCast(narrow!);
          code.structGet(narrow!, 1);
        }
        this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "orDefault": {
        // `u || d` — nullish's dance with the per-union TRUTHY helper as
        // the test. The truthy side extracts the single non-unit arm, or
        // hands the whole box to the frontend's union→union retag helper
        // (an ordinary IR function; its body walks like any other).
        const lt = e.left.type;
        if (lt.kind !== "union") throw new Error("orDefault left is not a union");
        const h = this.unionTruthyHelper(lt.unionId, e.loc);
        const rt = this.mapType(e.type, e.loc);
        if (h === null || rt === null) {
          code.unreachable();
          return;
        }
        let retag: { index: number; clos: number } | null = null;
        let narrow: number | null = null;
        if (e.retag !== undefined) {
          const callee = this.funcByName.get(e.retag);
          const index = this.funcIndexByName.get(e.retag);
          if (callee === undefined || index === undefined) {
            throw new Error(`orDefault retag helper "${e.retag}" not in module`);
          }
          retag = { index, clos: this.fnClosPair(callee).clos };
        } else {
          const tag = this.unionArmTag(lt.unionId, e.type);
          if (tag < 0) throw new Error("orDefault narrowed outside the union");
          narrow = this.unionArmStruct(lt.unionId, tag, e.loc);
          if (narrow === null) {
            code.unreachable();
            return;
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.left);
        code.localSet(u);
        code.localGet(u);
        code.call(h);
        this.openIfResult(rt);
        if (retag !== null) {
          code.refNull(retag.clos);
          code.localGet(u);
          code.call(retag.index);
          // The helper's stranded-arm throw is unreachable here BY
          // CONSTRUCTION (truthiness ruled unit arms out), but the
          // name-based may-throw answer doesn't know that — the check
          // keeps the contract uniform and no-ops at runtime.
          if (this.mayThrow.has(e.retag!)) this.emitPendingCheck();
        } else {
          code.localGet(u);
          code.refCast(narrow!);
          code.structGet(narrow!, 1);
        }
        code.else_();
        this.walkExpr(e.right);
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /* ── the resumable lowering's expression seam ─────────────────── */

      /** The pending promise a spawn wrapper hands back. */
      case "%async.mint":
        code.call(this.proms.mint());
        return;

      /** A value this emitter already holds in a wasm local (board #234's
       * re-walk of a dynCheck over an operand evaluated once). */
      case "%wasm.scratch":
        code.localGet(e.index);
        return;

      /** Resume's prologue: the base-typed parameter narrowed to this
       * function's own frame. Cannot fail — the runtime hands back the
       * frame this resume parked. */
      case "%async.frameCast": {
        const t = e.type;
        if (t.kind !== "record") throw new Error("%async.frameCast to a non-record");
        const info = this.recordInfo(t.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        code.refCast(info.struct);
        return;
      }

      /** The value a resumed frame was woken with, read back by the AWAIT
       * SITE's static type (the payload triple carries no type of its
       * own). A rejected promise never reaches here — the re-entry's
       * %async.rejectCheck unwound first. */
      case "%async.settled":
        if (!this.emitSettledPayload(code, e.type, () => this.walkExpr(e.promise), "expr:%async.settled", e.loc)) {
          code.unreachable();
        }
        return;

      /** The same read for an awaited `Promise<T> | units` union, REWRAPPED
       * into the result union the await site is typed with. See
       * emitSettledUnion for the tag mapping — the two unions do not share
       * a numbering, and assuming they did would miscompile silently. */
      case "%async.settledUnion":
        this.emitSettledUnion(e);
        return;

      /** `new Promise<T>(executor)`: mint, hand the executor its resolve
       * (and reject) closure, and run it SYNCHRONOUSLY — JS-exact. An
       * executor throw REJECTS the promise instead of unwinding into the
       * creator, which is why this cannot use the ordinary pending check. */
      case "newPromise":
        this.emitNewPromise(e);
        return;

      /** `Promise.withResolvers<T>()`: exactly newPromise's pieces without
       * an executor — one mint and the SAME interned settler closures,
       * assembled into the frontend's `{ promise, resolve, reject }`
       * record instead of being passed to a callback. Handing the pair out
       * as values needs nothing extra: a settler's environment already
       * holds the promise and outlives the expression like any other GC
       * value. Never throws. */
      case "promiseWithResolvers":
        this.emitWithResolvers(e);
        return;

      case "optChain": {
        // `a?.b`: the receiver (a unit-armed union with ONE non-unit arm)
        // evaluates once; a unit tag short-circuits to the result's
        // interned undefined arm WITHOUT evaluating the body (argument
        // effects included); otherwise the narrowed receiver binds to the
        // chain id and the body produces the result.
        const recvT = e.receiver.type;
        if (recvT.kind === "jsval") {
          // An island-handle receiver (jsval ≡ dyn, increment 21): the
          // nullish test is a runtime ask of the value's own dyn tag
          // (there is no engine to ask separately), and body/result stay
          // jsval unconditionally — validate.ts:1862–1873 admits NO void
          // form here (unlike dyn below), since even a statement-position
          // `o.m?.()` still answers the engine's own undefined, not a
          // true void.
          if (e.type.kind !== "jsval") {
            // Unreachable on validated IR: validate.ts:1862–1873 REQUIRES
            // e.type to be jsval whenever the receiver is jsval (no void
            // form exists for this arm, unlike dyn below) — an internal
            // invariant, not a census bucket a real program can hit.
            throw new Error(`emitter bug: jsval optChain result is ${e.type.kind}, not jsval (validate.ts:1862-1873)`);
          }
          const t = this.dyn.dynRef();
          const r = this.acquireScratch(t);
          this.walkExpr(e.receiver);
          code.localSet(r);
          this.emitDynNullish(r);
          this.openIfResult(t);
          code.globalGet(this.dyn.undefinedGlobal());
          code.else_();
          this.fn.chainBinds.set(e.id, r);
          this.walkExpr(e.body);
          this.fn.chainBinds.delete(e.id);
          this.close();
          this.releaseScratch(t, r);
          return;
        }
        if (recvT.kind === "dyn") {
          // A checked-dynamic receiver: the kind tag is the short-circuit
          // test, the undefined immortal is the unit answer (dyn spells
          // undefined directly — there is no union wrapper here), and the
          // body reads the receiver through chainRecv like any other
          // chain. A void body (`u.m?.()` in statement position) has no
          // result at all.
          if (e.type.kind !== "dyn" && e.type.kind !== "void") {
            this.refuse(`optChain:dyn:${e.type.kind}`, e.loc);
            code.unreachable();
            return;
          }
          const t = this.dyn.dynRef();
          const r = this.acquireScratch(t);
          this.walkExpr(e.receiver);
          code.localSet(r);
          this.emitDynNullish(r);
          const emitBody = (): void => {
            this.fn.chainBinds.set(e.id, r);
            this.walkExpr(e.body);
            this.fn.chainBinds.delete(e.id);
          };
          if (e.type.kind === "void") {
            code.i32Eqz();
            this.openIf();
            emitBody();
            this.close();
          } else {
            this.openIfResult(t);
            code.globalGet(this.dyn.undefinedGlobal());
            code.else_();
            emitBody();
            this.close();
          }
          this.releaseScratch(t, r);
          return;
        }
        if (recvT.kind !== "union") {
          this.refuse(`optChain:${recvT.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const def = this.unionDef(recvT.unionId);
        const unitTags = def.arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
        const nonUnit = def.arms.findIndex((a) => !isUnitType(a));
        if (unitTags.length === 0 || nonUnit < 0) throw new Error("optChain receiver union shape");
        const armVal = this.mapType(def.arms[nonUnit]!, e.loc);
        const recvStruct = this.unionArmStruct(recvT.unionId, nonUnit, e.loc);
        if (armVal === null || recvStruct === null) {
          code.unreachable();
          return;
        }
        const isVoid = e.type.kind === "void";
        let resultT: ValType | null = null;
        let shortGlobal = -1;
        if (!isVoid) {
          if (e.type.kind === "dyn") {
            // A dyn-typed chain body (e.g. `maybe(x)?.["k"]` over an
            // unknown-valued index signature): the union RECEIVER still
            // narrows the normal way, but the result itself is dyn — dyn
            // represents undefined directly, so the short-circuit answer
            // is the dyn undefined singleton, not a union unit arm. Matches
            // the C/LLVM lane's emit-exprs.ts optChain dyn-result branch.
            resultT = this.dyn.dynRef();
            shortGlobal = this.dyn.undefinedGlobal();
          } else {
            if (e.type.kind !== "union") throw new Error("optChain result is not a union");
            const utag = this.undefinedArmTag(e.type.unionId);
            if (utag < 0) throw new Error("optChain result union lacks an undefined arm");
            resultT = this.unions.baseRef();
            shortGlobal = this.unions.unitGlobal(utag);
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.receiver);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        unitTags.forEach((tag, i) => {
          code.localGet(t);
          code.i32Const(tag);
          code.i32Eq();
          if (i > 0) code.i32Or();
        });
        if (this.undefSlots) {
          // Unit U (SEMANTICS.md S119): the reserved-tag undefined
          // short-circuits too.
          code.localGet(t);
          code.i32Const(UNDEF_UNION_TAG);
          code.i32Eq();
          code.i32Or();
        }
        const bind = this.acquireScratch(armVal);
        const emitBind = (): void => {
          code.localGet(u);
          code.refCast(recvStruct);
          code.structGet(recvStruct, 1);
          code.localSet(bind);
          this.fn.chainBinds.set(e.id, bind);
          this.walkExpr(e.body);
          this.fn.chainBinds.delete(e.id);
        };
        if (isVoid) {
          // The `cb?.()` statement form: run the body only off the unit
          // tags, no value.
          code.i32Eqz();
          this.openIf();
          emitBind();
          this.close();
        } else {
          this.openIfResult(resultT!);
          code.globalGet(shortGlobal);
          code.else_();
          emitBind();
          this.close();
        }
        this.releaseScratch(armVal, bind);
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "chainRecv": {
        const bind = this.fn.chainBinds.get(e.id);
        if (bind === undefined) throw new Error(`chainRecv outside its chain ("${e.id}")`);
        code.localGet(bind);
        return;
      }

      case "intrinsic":
        switch (e.name) {
          case "console.log":
            this.emitConsole(e.name, FD_STDOUT, e.args);
            return;
          case "console.error":
            this.emitConsole(e.name, FD_STDERR, e.args);
            return;
          /* `Promise.resolve(v)` / `Promise.reject(e)`: a fresh promise
           * settled on the spot. The validator guarantees the shapes —
           * resolve takes zero args (Promise<void>) or one NON-promise
           * value of the result's inner type, reject one %Error-rooted
           * reason — so both are a mint plus one settle, and the rejected
           * one enters the ledger like any other rejection. */
          case "promise.resolve":
          case "promise.reject": {
            const rejecting = e.name === "promise.reject";
            const arg0 = e.args[0];
            if (!rejecting && arg0 !== undefined && (arg0.type.kind === "jsval" || arg0.type.kind === "dyn")) {
              // Boards #176/#182: `Promise.resolve(x)` over a dyn value is
              // PromiseResolve — a promise held in `x` is answered itself
              // (no job), any other value fulfils a fresh promise through
              // settle's adoption prologue (%w.dynprom.resolve).
              this.walkExpr(arg0);
              code.call(this.dynPromResolveFn());
              return;
            }
            const p = this.acquireScratch(this.proms.promRef());
            code.call(this.proms.mint());
            code.localSet(p);
            code.localGet(p);
            this.emitPayload(e.args[0] ?? null, e.name, e.loc);
            code.i32Const(rejecting ? 2 : 1);
            code.call(this.proms.settle());
            code.localGet(p);
            this.releaseScratch(this.proms.promRef(), p);
            return;
          }
          /* The two combinators: a fresh result promise plus one REACTION
           * subscribed to every entry (see the combinator block below). */
          case "promise.all":
            this.emitPromiseAll(e);
            return;
          case "promise.allSettled":
            this.emitPromiseAllSettled(e);
            return;
          case "promise.race":
            this.emitPromiseRace(e);
            return;
          /* module.await waits on the async-module machinery. */
          case "module.await":
            this.refuse(`intrinsic:${e.name}`, e.loc);
            code.unreachable();
            return;
          default: {
            const rest: never = e;
            const node = rest as { name: string; loc?: SrcLoc };
            this.refuse(`intrinsic:${node.name}`, node.loc);
            code.unreachable();
            return;
          }
        }

      /* The broad libCall namespace names its member: "expr:libCall" would
       * collapse the entire runtime surface into one histogram bucket, and
       * that bucket would top the queue forever while saying nothing about
       * what to implement; the member name IS the work item. */
      case "libCall":
        if (this.alsLive) {
          const fam = alsBlockedFamily(e.fn);
          if (fam !== null) {
            this.refuse(`libCall:als:context-through-${fam}`, e.loc);
            code.unreachable();
            return;
          }
        }
        if (e.fn === "island.caughtToJsval") {
          // Board #260: jsval ≡ dyn on this tier, and caughtToDyn is
          // identity-preserving for thrown dyn values and Error instances
          // (the cached crossing), so the snapshot's dyn IS the reason —
          // the jsMarshal(dyn) arm aliases. A TYPE-ERASED payload (a
          // statically thrown record, array, closure or non-Error class)
          // has no such form — caughtToDyn's empty-object approximation
          // would be a silent wrong value here — so it throws the same
          // named Error the native runtime does (scr_caught_to_jsval).
          const exc = this.exc();
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.args[0]!);
          code.localSet(c);
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.i32Const(EXC_OBJ);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 3);
          this.emitErrIntervalTest(code);
          code.i32Eqz();
          code.else_();
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.i32Const(EXC_REF);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          code.refTest(this.dyn.dynT());
          code.i32Eqz();
          code.else_();
          code.i32Const(0);
          this.close();
          this.close();
          this.openIf();
          this.emitFenceFatal(code, (x) => this.pushStrLitInto(x,
            "a statically thrown object read as an 'any' rejection reason or catch value " +
            "(it has no island form that keeps its identity) is not supported yet [SC1063]"), null);
          this.emitUnwind();
          this.close();
          this.releaseScratch(this.caughtRef(), c);
          // The operand is the catch binding's varRef (pure): read again.
          this.walkExpr({ kind: "caughtToDyn", value: e.args[0]!, type: { kind: "dyn" }, loc: e.loc });
          return;
        }
        if (e.fn === "island.eval") {
          // __island_eval through the engine this module carries
          // (phase 2 E1; islandEvalHelper). Source text the compiler can
          // see that names a Node global the engine lacks refuses here,
          // by name — the run-time fence (S103 (b)) is for text it cannot.
          {
            let fenced: string | null = null;
            const scan = (node: unknown): void => {
              if (fenced !== null || node === null || typeof node !== "object") return;
              if (Array.isArray(node)) {
                for (const x of node) scan(x);
                return;
              }
              const rec = node as Record<string, unknown>;
              if (rec["kind"] === "strLit" && typeof rec["value"] === "string") fenced = fencedGlobalIn(rec["value"]);
              for (const v of Object.values(rec)) scan(v);
            };
            scan(e.args[0]);
            if (fenced !== null) {
              this.refuse(`libCall:island.eval:engine-global:${fenced}`, e.loc);
              code.unreachable();
              return;
            }
          }
          this.walkExpr(e.args[0]!);
          code.call(this.islandEvalHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.f64") {
          // util.inspect's one number-ism (scr_insp_f64): JS ToString
          // except -0 prints "-0" — console.log's number formatting,
          // reached through the frontend's per-union format helpers.
          this.walkExpr(e.args[0]!);
          code.call(this.inspF64Helper());
          return;
        }
        if (e.fn === "insp.str") {
          // formatPrimitive's string arm (inspect.ts): the quoting ladder,
          // the 10000-unit cap and the per-line ` +` continuation, which
          // reads the layout engine's indentation global. Never throws.
          this.walkExpr(e.args[0]!);
          if (this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): a string slot's undefined
            // renders unquoted `undefined`.
            const t = this.acquireScratch(this.strRef);
            code.localTee(t);
            code.refIsNull();
            this.openIfResult(this.strRef);
            this.pushStrLit("undefined");
            code.else_();
            code.localGet(t);
            code.call(this.insp.str());
            this.close();
            this.releaseScratch(this.strRef, t);
            return;
          }
          code.call(this.insp.str());
          return;
        }
        if (e.fn === "insp.key") {
          // formatProperty's key arm over a RUNTIME string — bare
          // identifier, `['__proto__']`, or the quoting ladder. Never
          // throws.
          this.walkExpr(e.args[0]!);
          code.call(this.insp.key());
          return;
        }
        if (e.fn === "insp.buffer") {
          // util.inspect/console.log of a STATICALLY-typed Buffer
          // (lower-inspect.ts's isBuffer checker-type gate — only reaches
          // here for a real, u8-elem Buffer): `bufferForm`'s own
          // `<Buffer aa bb ..>` hex renderer, the SAME self-contained
          // helper the dyn walker's BYTES/isBuffer arm calls (inspect.ts).
          // Never throws.
          this.walkExpr(e.args[0]!);
          code.call(this.insp.bufferForm());
          return;
        }
        if (e.fn === "insp.regex") {
          // util.inspect/console.log of a STATICALLY-typed regex value
          // (scr_inspect.c:618-625's own scr_insp_regex): `/source/flags`
          // unconditionally — regexes "never carry extra own properties"
          // (that file's own comment) and render fully at any depth.
          // Never throws.
          this.walkExpr(e.args[0]!);
          code.call(this.regex.inspectHelper());
          return;
        }
        if (e.fn === "insp.dyn" || e.fn === "insp.dynS" || e.fn === "insp.jsval") {
          // The dyn walker (inspect.ts): the one runtime type whose shape
          // lives in the value, so the traversal is emitted code rather
          // than a synthesized helper. `dynS` is format's %s twin — a dyn
          // STRING passes verbatim there and quotes everywhere else.
          // `insp.jsval` (increment 21: jsval ≡ dyn) is the SAME [value,
          // f64, f64] → string shape as insp.dyn (validate.ts:970/972) —
          // console.log of an any-typed value renders the ordinary
          // payload exactly as Node inspects the plain value, so it
          // routes to the identical dyn.dyn() walker, not a new one.
          //
          // All three can throw: a PROMISE anywhere in the tree fences
          // loudly (S030), which is why they are may-throw seeded and why
          // the site checks the cell.
          if (e.fn === "insp.dynS" && e.fmtS === true) {
            // GH #134: Node's %s (the fmtS flag; a plain console argument
            // always inspects) String()s an object whose toString is
            // not a built-in prototype's (hasBuiltInToString) — its own
            // conversion runs (toStrUser, a throw propagates); every
            // other value inspects.
            const vT = this.dyn.dynRef();
            const v = this.acquireScratch(vT);
            const depth = this.acquireScratch(F64);
            this.walkExpr(e.args[0]!);
            code.localSet(v);
            this.walkExpr(e.args[1]!);
            code.localSet(depth);
            code.localGet(v);
            code.call(this.dyn.fmtSUser());
            this.openIfResult(this.strRef);
            code.localGet(v);
            code.call(this.dyn.toStrUser());
            code.else_();
            code.localGet(v);
            code.localGet(depth);
            code.call(this.insp.dynS());
            this.close();
            this.releaseScratch(F64, depth);
            this.releaseScratch(vT, v);
            this.emitPendingCheck();
            return;
          }
          for (const a of e.args) this.walkExpr(a);
          code.call(e.fn === "insp.dynS" ? this.insp.dynS() : this.insp.dyn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.dynHidden") {
          // util.format's %o over a dyn value (board #192): the walker
          // with showHidden on. Throws like insp.dyn, plus the fences for
          // the kinds whose hidden members it does not model.
          for (const a of e.args) this.walkExpr(a);
          code.call(this.insp.dynHidden());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "insp.jsonDyn") {
          // util.format's %j over a dyn value: the stringify walk, with
          // the circular TypeError CAUGHT and answered "[Circular]" the
          // way Node's tryStringify does. A depth RangeError still
          // propagates, so the site checks the cell.
          this.walkExpr(e.args[0]!);
          code.call(this.json.formatJ());
          this.emitPendingCheck();
          return;
        }
        if (
          e.fn === "insp.begin" ||
          e.fn === "insp.entry" ||
          e.fn === "insp.end" ||
          e.fn === "insp.moreItems" ||
          e.fn === "insp.circCheck" ||
          e.fn === "insp.seenPush" ||
          e.fn === "insp.refWrap" ||
          e.fn === "insp.circular" ||
          e.fn === "insp.error"
        ) {
          // The LAYOUT engine (inspect.ts): the frame stack that
          // reduceToSingleString and groupArrayElements run over, the
          // circular quartet, and the error leaf. The frontend's
          // synthesized per-type helpers drive the whole protocol, so
          // these are plain calls with the arguments in IR order. None of
          // them throws.
          //
          // The circular trio takes an `eqref`: every GC struct and array
          // is a subtype, so a record, vector, map or class value passes
          // with no cast — identity is `ref.eq` on the value itself.
          for (const a of e.args) this.walkExpr(a);
          switch (e.fn) {
            case "insp.begin":
              code.call(this.insp.begin());
              return;
            case "insp.entry":
              code.call(this.insp.entry());
              return;
            case "insp.end":
              code.call(this.insp.end());
              return;
            case "insp.moreItems":
              code.call(this.insp.moreItems());
              return;
            case "insp.circCheck":
              code.call(this.insp.circCheck());
              return;
            case "insp.seenPush":
              code.call(this.insp.seenPush());
              return;
            case "insp.refWrap":
              code.call(this.insp.refWrap());
              return;
            case "insp.circular":
              code.call(this.insp.circular());
              return;
            default:
              code.call(this.insp.error());
              return;
          }
        }
        if (e.fn === "error.new") {
          // scr_error_new(kind, message), ported: the builtin instance —
          // class id and name off the static table, the message
          // evaluated, no %code. `new Error("...")`, the frontend's
          // lowering backstops, and throwing setters all mint this.
          const t = e.type;
          if (t.kind !== "object") throw new Error("emitter bug: error.new result is not a class");
          const rec = RUNTIME_ERROR_CLASSES.get(t.className);
          if (rec === undefined) throw new Error(`emitter bug: error.new of ${t.className}`);
          this.pushErrVt(t.className);
          this.pushStrLit(rec.lib);
          this.walkExpr(e.args[0]!);
          code.refNull(this.strType);
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(this.exc().errT);
          return;
        }
        if (e.fn === "error.newCoded") {
          // error.new with the %code slot stamped from args[1] ("" = none):
          // the errno errors the child_process lowering builds.
          const t = e.type;
          if (t.kind !== "object") throw new Error("emitter bug: error.newCoded result is not a class");
          const rec = RUNTIME_ERROR_CLASSES.get(t.className);
          if (rec === undefined) throw new Error(`emitter bug: error.newCoded of ${t.className}`);
          const C = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[1]!);
          code.localSet(C);
          this.pushErrVt(t.className);
          this.pushStrLit(rec.lib);
          this.walkExpr(e.args[0]!);
          code.localGet(C);
          code.arrayLen();
          this.openIfResult(this.strRef);
          code.localGet(C);
          code.else_();
          code.refNull(this.strType);
          this.close();
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(this.exc().errT);
          this.releaseScratch(this.strRef, C);
          return;
        }
        if (e.fn === "error.ctor") {
          // super(message) into the builtin base — scr_error_init, minus
          // the vt stamp: `new` already wrote the DERIVED class's vt, and
          // overwriting it with %Error's would erase the subclass. So
          // this is exactly the two field stores, name off the RECEIVER's
          // static builtin base (Node's rule: the class name is not the
          // name property — "Error" unless the constructor assigns one).
          const recvT = e.args[0]!.type;
          if (recvT.kind !== "object") throw new Error("emitter bug: error.ctor receiver is not a class");
          const info = this.classInfo(recvT.className, e.loc);
          if (info === null) {
            code.unreachable();
            return;
          }
          // The receiver arrives upcast to its builtin base, so that
          // base names which builtin name to stamp (the C emitter reads
          // the same field off the same static type).
          const rec = RUNTIME_ERROR_CLASSES.get(recvT.className);
          if (rec === undefined) throw new Error(`emitter bug: error.ctor on ${recvT.className}`);
          const ref = this.classes.ref(info);
          const o = this.acquireScratch(ref);
          this.walkExpr(e.args[0]!);
          code.localSet(o);
          code.localGet(o);
          this.pushStrLit(rec.lib);
          code.structSet(info.struct, 1);
          code.localGet(o);
          this.walkExpr(e.args[1]!);
          code.structSet(info.struct, 2);
          this.releaseScratch(ref, o);
          return;
        }
        if (e.fn === "class.name") {
          // `X.name` through a class value — the stored string, which is
          // NamedEvaluation's answer (the declared name, the binding name
          // for `const x = class {}`, "" for a truly anonymous one), not
          // the IR's program-qualified class name.
          const ct = e.args[0]!.type;
          if (ct.kind !== "classval") throw new Error("emitter bug: class.name on a non-classval");
          const cv = this.classValInfo(ct.className, e.loc, false);
          if (cv === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(cv.objT, CLASSOBJ_NAME);
          return;
        }
        if (e.fn === "error.toString") {
          this.walkExpr(e.args[0]!);
          // GH #137: an own toString given through a dynamic value.
          code.call(this.dynValuesLive ? this.errToStrLiveHelper("typed") : this.errToStrHelper());
          return;
        }
        // DOMException (INC-27 U5): the constructor, and the three reads
        // the IR's %Error shape has no slot for — see the section above
        // domexT for where each answer lives.
        if (e.fn === "error.newDom") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.domexNewHelper());
          return;
        }
        if (e.fn === "error.domCode") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.exc().errT, ERR_NAME);
          code.call(this.domexCodeHelper());
          return;
        }
        if (e.fn === "error.domHasCause" || e.fn === "error.domCause") {
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const x = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          if (e.fn === "error.domHasCause") this.emitDomexHasCauseInto(code, x);
          else this.emitDomexCauseInto(code, x);
          this.releaseScratch(errRef, x);
          return;
        }
        if (e.fn === "json.parse") {
          // The parser returns normally with the cell set on a syntax
          // error (or the depth cap's RangeError), so the call site owns
          // the pending check — the walkers' discipline.
          this.walkExpr(e.args[0]!);
          code.call(this.json.parse());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.keySet") {
          // `d[k] = v` where the RECEIVER is the dynamic thing. The
          // helper throws Node's TypeErrors on the receivers that cannot
          // take a property, so the site owns a pending check.
          if (this.domexLive) {
            // A DOMException's name, message and code are getter-only in
            // Node (a strict write throws, a sloppy one is ignored). Its
            // dynamic view (a caught `e`, an untyped parameter) would
            // otherwise take the write and read it back (board #198), so
            // in a module that can mint a DOMException the write is the
            // typed arm's named run-time refusal, after the receiver, key
            // and value are evaluated. An ordinary Error's view keeps
            // today's store (board #199).
            const dynRef = this.dyn.dynRef();
            const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
            const d = this.acquireScratch(dynRef);
            const k = this.acquireScratch(this.strRef);
            const v = this.acquireScratch(dynRef);
            const er = this.acquireScratch(errRef);
            this.walkExpr(e.args[0]!);
            code.localSet(d);
            this.walkExpr(e.args[1]!);
            this.guardDynKeyTop(e.args[1]!);
            code.localSet(k);
            this.walkExpr(e.args[2]!);
            code.localSet(v);
            code.localGet(d);
            code.call(this.dyn.toError());
            code.localTee(er);
            code.refIsNull();
            code.ifResult(I32);
            code.i32Const(0);
            code.else_();
            this.emitIsDomexInto(code, er);
            code.end();
            this.openIf();
            for (const field of ["name", "message", "code"]) {
              code.localGet(k);
              this.pushStrLitInto(code, field);
              code.call(this.strEqHelper());
              this.openIf();
              this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, `writing a DOMException's ${field} is not supported yet (Node's ${field} is getter-only)`), null);
              code.call(this.reportUncaughtHelper());
              this.close();
            }
            this.close();
            code.localGet(d);
            code.localGet(k);
            code.localGet(v);
            code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            this.releaseScratch(errRef, er);
            this.releaseScratch(dynRef, v);
            this.releaseScratch(this.strRef, k);
            this.releaseScratch(dynRef, d);
            return;
          }
          const k1 = e.args[1]!;
          if (k1.kind === "strLit" && icCacheableKey(k1.value)) {
            // U8c: a literal-key write through the store cache.
            this.emitIcSet(k1.value, (e as { sloppy?: boolean }).sloppy === true, e.args[0]!, e.args[2]!);
            this.emitPendingCheck();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.hasOwn") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          code.call(this.dyn.hasOwn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.argStr") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.i32Const((e.args[3] as { value: number }).value);
          code.call(this.dynArgStrHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.hasKey") {
          // `k in obj` with a runtime key on a dyn receiver (GH #91). JS
          // evaluates the KEY first (args are [receiver, key]); the
          // presence walk is dyn.ts's hasKey. May throw (the primitive
          // receiver's TypeError, the named refusals) — a wasm-only throw,
          // so the may-throw view reads it as one (spawnSyncMayThrowView).
          const d = this.acquireScratch(this.dyn.dynRef());
          const k = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          code.localSet(k);
          this.walkExpr(e.args[0]!);
          code.localSet(d);
          code.localGet(d);
          code.localGet(k);
          code.call(this.dyn.hasKey());
          this.releaseScratch(this.strRef, k);
          this.releaseScratch(this.dyn.dynRef(), d);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.objKeys" || e.fn === "dyn.objValues" || e.fn === "dyn.objEntries") {
          // One walk, three modes — the runtime's own shape
          // (scr_dyn_objwalk). Nullish receivers throw ToObject's
          // TypeError, so all three carry the pending check.
          this.walkExpr(e.args[0]!);
          code.i32Const(e.fn === "dyn.objKeys" ? 0 : e.fn === "dyn.objValues" ? 1 : 2);
          code.call(this.dyn.objWalkUser());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assign") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.assign());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assignExcept") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.dyn.assignExcept());
          this.emitPendingCheck();
          return;
        }
        /* INC-27 U5: Object.create(null), variadic Object.assign's source
         * pack and structuredClone. */
        if (e.fn.startsWith("om.")) {
          this.emitObjModelLibCall(e);
          return;
        }
        if (e.fn === "dyn.objCreateNullProto") {
          // A fresh object whose payload carries the null-prototype flag
          // (dyn.ts OBJ_PROTO) — the flag every reader already
          // honours (inspect's `[Object: null prototype]` form, deep
          // equality's prototype test).
          this.dyn.boxObj(code, (c) => this.dyn.pushNewObj(c, true));
          return;
        }
        if (e.fn === "dyn.packPush") {
          // A plain source joins the pack (always a fresh dyn array).
          this.dyn.arrPayload(code, () => this.walkExpr(e.args[0]!));
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.arrPush());
          return;
        }
        if (e.fn === "dyn.packPushSpread" || e.fn === "dyn.packPushSpreadIter") {
          // A spread source flattens into the pack: the single last
          // spread takes V8's apply-path texts (the front end passes the
          // source spelling), every other position the iterator path's.
          const iterPath = e.fn === "dyn.packPushSpreadIter";
          this.dyn.arrPayload(code, () => this.walkExpr(e.args[0]!));
          this.walkExpr(e.args[1]!);
          const what = e.args[2];
          if (!iterPath && what?.kind === "strLit" && what.value === "") {
            // No CallPrinter rendering for this source (the front end's
            // v8SpreadSpelling): a nullish one refuses by name.
            const src = this.acquireScratch(this.dyn.dynRef());
            code.localTee(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.UNDEF);
            code.i32Eq();
            code.localGet(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.i32Or();
            code.ifVoid();
            this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into a call is not supported yet"), null);
            code.end();
            this.emitPendingCheck();
            code.localGet(src);
            this.releaseScratch(this.dyn.dynRef(), src);
          }
          if (iterPath) this.pushStrLit("");
          else this.walkExpr(e.args[2]!);
          code.i32Const(iterPath ? 1 : 0);
          code.call(this.dyn.spreadPush());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assignAll") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.assignAll());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.structuredClone") {
          // Both arguments evaluate, then the options validate, then the
          // value clones (section above scValidateHelper).
          const dynRef = this.dyn.dynRef();
          const v = this.acquireScratch(dynRef);
          this.walkExpr(e.args[0]!);
          code.localSet(v);
          this.walkExpr(e.args[1]!);
          code.call(this.scValidateHelper());
          this.emitPendingCheck();
          code.localGet(v);
          code.f64Const(0);
          code.call(this.vecs.newLen(this.dynVecInfo()));
          code.f64Const(0);
          code.call(this.vecs.newLen(this.dynVecInfo()));
          code.call(this.scCloneHelper());
          this.releaseScratch(dynRef, v);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.cloneMissing") {
          // structuredClone() with no argument — Node's message verbatim
          // (its own template wraps the text twice).
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => this.pushStrLitInto(c, 'The "The value argument must be specified" argument must be specified'),
            "ERR_MISSING_ARGS",
          );
          code.refNull(this.dyn.dynT());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.cloneTransferFail") {
          // A transfer list naming a value this tier cannot transfer.
          this.emitSetCellError(
            code,
            "%DOMException",
            "DataCloneError",
            (c) => this.pushStrLitInto(c, "Found invalid value in transferList."),
            null,
          );
          code.refNull(this.dyn.dynT());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "sym.keyStr") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.keyStr());
          return;
        }
        if (e.fn === "dyn.keyGuard") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.keyGuard());
          return;
        }
        if (e.fn === "dyn.ownSymbols") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.ownSymbols());
          return;
        }
        if (e.fn === "error.stackReset") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.errStackReset());
          return;
        }
        if (e.fn === "dyn.errInstanceof" || e.fn === "dyn.errInstanceofClass") {
          // `x instanceof <builtin error class>` on a dyn value: only a
          // value that came from an error (the identity cache) is one,
          // and it is an instance when its class sits inside the tested
          // class's preorder interval. `dyn.errInstanceofClass` names a
          // program's own Error subclass (its IR class name).
          const kindArg = e.args[1]!;
          const entry =
            e.fn === "dyn.errInstanceofClass"
              ? kindArg.kind === "strLit" ? [kindArg.value] : undefined
              : kindArg.kind === "numLit" ? [...RUNTIME_ERROR_CLASSES].find(([, v]) => v.kind === kindArg.value) : undefined;
          const meta = entry === undefined ? undefined : this.classes.meta(entry[0]);
          if (meta === undefined) {
            this.refuse(`libCall:${e.fn}`, e.loc);
            code.unreachable();
            return;
          }
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const er = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          // GH #238 (review): an error prototype object on the left stops.
          if (this.dyn.errProtoLive) {
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'instanceof' with, on its left,");
          }
          code.call(this.dyn.toError());
          code.localTee(er);
          code.refIsNull();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(er);
          code.structGet(this.exc().errT, 0);
          code.structGet(this.classes.ci(), CI_PRE);
          code.i32Const(meta.pre);
          code.i32Sub();
          code.i32Const(meta.post - meta.pre);
          code.i32LeU();
          this.close();
          this.releaseScratch(errRef, er);
          return;
        }
        if (e.fn === "error.domClone") {
          // structuredClone of a statically typed DOMException: the
          // options validate first, then a fresh DOMException with the
          // name and message copied — its code re-derives from the name
          // and its cause does not serialize.
          const exc = this.exc();
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
          const src = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          code.localSet(src);
          this.walkExpr(e.args[1]!);
          code.call(this.scValidateHelper());
          this.emitPendingCheck();
          code.globalGet(this.classes.vtGlobal("%DOMException"));
          code.localGet(src);
          code.structGet(exc.errT, ERR_NAME);
          code.localGet(src);
          code.structGet(exc.errT, ERR_MESSAGE);
          code.refNull(this.strType);
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(exc.errT);
          this.releaseScratch(errRef, src);
          return;
        }
        if (e.fn === "dyn.defineProps") {
          // Object.defineProperties(target, descs) — P4 (board #98). The
          // helper throws Node's TypeErrors (non-object target, nullish
          // descs, a non-object-like descriptor value), the loud
          // not-yet-supported Errors (an accessor descriptor; H-1's
          // non-enumerable OBJ-target write), or answers the target —
          // every path is may-throw, so the site owns the pending check.
          //
          // A descriptor the front end could not hold as a dyn value (an
          // accessor descriptor `{ get() {...} }`, a record with function
          // fields) arrives as a deferred-fence CLOSURE, which only fires
          // when CALLED — read as a descriptor it would define `undefined`
          // silently. Each such descriptor raises its own fence here, at
          // the defineProperties site, after the target and before any
          // member is defined.
          this.walkExpr(e.args[0]!);
          const fenceMessages: { message: string; code: string }[] = [];
          const descs = e.args[1]!;
          if (descs.kind === "dynObjLit") {
            for (const f of descs.fields ?? []) {
              const v = f.value;
              if (v.kind !== "dynFrom" || v.value.kind !== "closure") continue;
              const lifted = this.funcByName.get(v.value.fnName);
              const only = lifted?.body.length === 1 ? lifted.body[0] : undefined;
              if (only?.kind === "runtimeFence" && only.code !== "SC9002") fenceMessages.push({ message: only.message, code: only.code });
            }
          }
          this.walkExpr(e.args[1]!);
          if (fenceMessages.length > 0) {
            const first = fenceMessages[0]!;
            code.drop();
            code.drop();
            this.emitFenceFatalLit(first.message);
            return;
          }
          code.call(this.dyn.defineProps());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.iterPack") {
          // The for-of / rest drain over a dyn source. The second
          // argument is the compile-time refusal text (empty where the
          // value's own kind wording is wanted instead).
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.iterPack());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.iterLive") {
          // GH #119: the for-of source — a dyn array itself, read live.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.iterLive());
          this.emitPendingCheck();
          return;
        }
        if (this.builtinObjLive && (e.fn === "dyn.arrLen" || e.fn === "dyn.arrAt")) {
          // GH #183/#185: the pack may be an untyped Map walked live.
          this.walkExpr(e.args[0]!);
          if (e.fn === "dyn.arrAt") this.walkExpr(e.args[1]!);
          code.call(e.fn === "dyn.arrLen" ? this.dyn.forOfLen() : this.dyn.forOfAt());
          return;
        }
        if (e.fn === "dyn.iterHole") {
          // GH #183/#185: a live Map walk's deleted slot (never otherwise).
          this.walkExpr(e.args[0]!);
          if (this.builtinObjLive) {
            code.call(this.dyn.iterHoleBox());
            code.refEq();
          } else {
            code.drop();
            code.i32Const(0);
          }
          return;
        }
        if (e.fn === "dyn.iterDone") {
          this.walkExpr(e.args[0]!);
          if (this.builtinObjLive) code.call(this.dyn.forOfDone());
          else code.drop();
          return;
        }
        if (e.fn === "dyn.arrLen") {
          // The pack's length and element reads: an ARR by construction
          // (the defensive arms in C cover nothing this lowering reaches).
          // Neither throws.
          this.walkExpr(e.args[0]!);
          // The box is already on the stack, so the payload cast and the
          // length read run over it in place (the no-op pusher).
          this.dyn.arrLen(code, (c) => this.dyn.arrPayload(c, () => {}));
          code.f64ConvertI32U();
          return;
        }
        if (e.fn === "dyn.arrAt") {
          const d = this.acquireScratch(this.dyn.arrRef());
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          this.dyn.arrPayload(code, () => {});
          code.localSet(d);
          this.walkExpr(e.args[1]!);
          code.localSet(x);
          // The RANGE test runs in f64 and the truncation only inside the
          // in-range arm: i32.trunc_f64_s TRAPS on a negative, fractional-
          // past-the-end or NaN index, where C answers the undefined
          // singleton. Both operands are pure compares on a local, so the
          // non-short-circuiting `and` is safe here.
          code.localGet(x);
          code.f64Const(0);
          code.f64Ge();
          code.localGet(x);
          this.dyn.arrLen(code, (c) => c.localGet(d));
          code.f64ConvertI32U();
          code.f64Lt();
          code.i32And();
          this.openIfResult(this.dyn.dynRef());
          this.dyn.arrGet(
            code,
            (c) => c.localGet(d),
            (c) => {
              c.localGet(x);
              c.i32TruncF64S();
            },
          );
          code.else_();
          code.globalGet(this.dyn.undefinedGlobal());
          this.close();
          this.releaseScratch(F64, x);
          this.releaseScratch(this.dyn.arrRef(), d);
          return;
        }
        if (e.fn === "dyn.typeof") {
          // Bare `typeof u` on a dyn value — scr_dyn_typeof's kind→string
          // table. (The COMPARED forms never arrive here: the frontend
          // folds `typeof u === "string"` into a dynTest.)
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.typeOf());
          return;
        }
        if (e.fn === "dyn.this") {
          // The ambient receiver — `scr_dyn_this_get` ported
          // (dyn.ts's thisGet/thisPush/thisPop, wired at the OBJ-method
          // and FUNC apply/call dyn.invoke arms). No arguments: the
          // read is a pure top-of-stack peek.
          code.call(this.dyn.thisGet());
          return;
        }
        if (e.fn === "dyn.toString") {
          // PASS 2 (stream increment 22): a dyn value's `.toString(enc?)`
          // (lower-calls.ts:4352) — the SHARED-prototype method with its
          // own receiver-kind dispatch, "a stream chunk's common
          // consumption" per that file's own comment: a BYTES-kind
          // receiver decodes per the (always compile-time-literal, per
          // bufEncoding) encoding argument; every other kind answers
          // exactly what the general ToString conversion (`dyn.toStr()`,
          // already used everywhere else — template literals, String(),
          // concatenation) already produces. The THIRD argument is the
          // call's source spelling: a null-prototype object has no
          // toString at all, so in a module that can build one (INC-27
          // U5) that receiver throws Node's catchable "<spelling> is not a
          // function" TypeError (C's scr_dyn_to_string_method).
          const encArg = e.args[1]!;
          if (encArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: dyn.toString's encoding argument must be a compile-time literal (lower-calls.ts's own construction)");
          }
          const recvT = this.dyn.dynRef();
          const recv = this.acquireScratch(recvT);
          this.walkExpr(e.args[0]!);
          code.localSet(recv);
          // GH #134: a `toString` member to find on an object or function
          // (own, or inherited through an A2 link) is the one called, with
          // `this` = the receiver (dyn.ts toStrMember). Its STRING answer
          // is the result; anything else comes back as the receiver and
          // takes the kind dispatch below. The encoding literal is ""
          // when the call has no argument (lower-calls.ts).
          const member = this.acquireScratch(recvT);
          code.localGet(recv);
          if (e.args[2] === undefined) this.pushStrLit("toString");
          else this.walkExpr(e.args[2]);
          code.i32Const(encArg.value === "" ? 0 : 1);
          code.call(this.dyn.toStrMember());
          code.localSet(member);
          this.emitPendingCheck();
          code.localGet(member);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.STR);
          code.i32Eq();
          this.openIfResult(this.strRef);
          code.localGet(member);
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          code.else_();
          this.releaseScratch(recvT, member);
          if (this.nullProtoLive) {
            // The spelling evaluates with the call (a literal).
            const spell = this.acquireScratch(this.strRef);
            const spellArg = e.args[2];
            if (spellArg === undefined) this.pushStrLit("toString");
            else this.walkExpr(spellArg);
            code.localSet(spell);
            code.localGet(recv);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.OBJ);
            code.i32Eq();
            this.openIfResult(I32);
            this.dyn.objPayload(code, (c) => c.localGet(recv));
            code.structGet(this.dyn.objT(), OBJ_PROTO);
            this.dyn.protoIsNull(code);
            code.else_();
            code.i32Const(0);
            this.close();
            this.openIf();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                c.localGet(spell);
                this.pushStrLitInto(c, " is not a function");
                c.call(this.concatHelper());
              },
              null,
            );
            this.close();
            this.releaseScratch(this.strRef, spell);
            this.emitPendingCheck();
          }
          code.localGet(recv);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.BYTES);
          code.i32Eq();
          this.openIfResult(this.strRef);
          this.dyn.bytesPayloadBytes(code, (c) => c.localGet(recv));
          code.call(this.bytesB.toStrHelper(encArg.value === "" ? "utf8" : encArg.value));
          code.else_();
          // An array's toString is its join, over each element's own
          // conversion (GH #134); no other kind left here runs user code.
          code.localGet(recv);
          code.call(this.dyn.toStrUser());
          this.emitPendingCheck();
          this.close();
          this.close();
          this.releaseScratch(recvT, recv);
          return;
        }
        if (e.fn === "error.syscall" || e.fn === "error.errno") {
          this.emitErrorSysMember(code, e);
          return;
        }
        if (e.fn === "error.code") {
          // PASS 2 (stream increment 22): `err.code` on an Error-rooted
          // receiver (lower-builtins.ts's lowerErrorCodeProperty) — the
          // `%code` slot every Error-hierarchy struct shares at field
          // index 3 (this.exc()'s own layout comment: "vt, name,
          // message, and the %code slot (null = absent)" — an OPEN
          // struct, so reading field 3 through the %Error base type
          // works for any subclass value too, WasmGC's ordinary
          // open-struct subtyping). 2630's `(e as NodeJS.ErrnoException).
          // code` is the first claim this tier reaches it from. Boxes
          // into the string|undefined union exactly like `readable.
          // flowing`'s own nullable-to-union pattern (this file's
          // established precedent), just a string arm instead of bool.
          if (e.type.kind !== "union") {
            this.refuse("libCall:error.code:non-union-type", e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const undefTag = def.arms.findIndex((a) => a.kind === "undefinedT");
          const strTag = def.arms.findIndex((a) => a.kind === "string");
          if (undefTag < 0 || strTag < 0) {
            this.refuse("libCall:error.code:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const strSt = this.unionArmStruct(unionId, strTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          const errInfo = this.classInfo("%Error", e.loc);
          if (strSt === null || unionVal === null || errInfo === null) {
            code.unreachable();
            return;
          }
          const recvVal = this.classes.ref(errInfo);
          const recv = this.acquireScratch(recvVal);
          this.walkExpr(e.args[0]!);
          code.localSet(recv);
          code.localGet(recv);
          code.structGet(errInfo.struct, 3);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(strTag);
          code.localGet(recv);
          code.structGet(errInfo.struct, 3);
          code.refAsNonNull();
          code.structNew(strSt);
          this.close();
          this.releaseScratch(recvVal, recv);
          return;
        }
        if (e.fn === "error.nodeThrow") {
          // PASS 2 (stream increment 22): an always-throwing Node-parity
          // error expression (lowerer.ts's `nodeThrowExpr` — kind 0/1/2 =
          // Error/TypeError/RangeError, an empty code meaning no code
          // slot). Previously unimplemented on this backend entirely (no
          // corpus program claimed by this tier had reached it yet);
          // 2628's construction-time and push-time ERR_UNKNOWN_ENCODING
          // throws are the first to need it. Mirrors the STATEMENT-level
          // "runtimeFence"/"throw" cases exactly (emitSetCellErrorLit +
          // emitUnwind) — the wasm mechanics (branch to the innermost
          // try-handler, or return a placeholder with no handler) are
          // identical in expression position: nothing pushes a value here
          // because the branch/return makes whatever the caller emits
          // next unreachable code, which wasm's own validator accepts
          // regardless of type (the SAME reasoning this file's `throw`
          // statement case already relies on).
          const kindArg = e.args[0]!;
          const codeArg = e.args[1]!;
          const msgArg = e.args[2]!;
          if (kindArg.kind !== "numLit" || codeArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.nodeThrow kind/code args must be compile-time literals (nodeThrowExpr's own construction)");
          }
          const className = kindArg.value === 0 ? "%Error" : kindArg.value === 1 ? "%TypeError" : "%RangeError";
          const name = kindArg.value === 0 ? "Error" : kindArg.value === 1 ? "TypeError" : "RangeError";
          const codeLit = codeArg.value === "" ? null : codeArg.value;
          if (msgArg.kind === "strLit") {
            this.emitSetCellErrorLit(className, name, msgArg.value, codeLit);
          } else {
            // A RUNTIME-rendered message (board #239: Buffer.alloc's
            // ERR_OUT_OF_RANGE "Received <n>" tail) — the argTypeThrow
            // mechanics just below, the message walked in place.
            this.emitSetCellError(code, className, name, () => this.walkExpr(msgArg), codeLit);
          }
          this.emitUnwind();
          return;
        }
        if (e.fn === "error.argTypeThrow") {
          // PASS 2b (stream increment 22, board #26): the compiler-
          // resolved ERR_INVALID_ARG_TYPE throw with a RUNTIME-rendered
          // "Received" tail — lowerStreamArg's argTypeThrow closure
          // (lower-stream.ts, pipeline/finished's stage-arg ladders) and
          // lower-emitter.ts's EventEmitter target-type check are both
          // reachable here; lower-server.ts's two call sites sit behind
          // Joe's standing net.* deferral and have never reached this
          // arm in practice. Same mechanics as error.nodeThrow just
          // above: the branch/return makes whatever follows unreachable
          // code, which wasm's validator accepts regardless of type.
          // name/expected are compile-time literals (lowerStreamArg's own
          // construction — PIPELINE_STAGE_EXPECTED etc. are fixed per
          // call site); `got` is the one runtime piece, rendered by
          // dyn.ts's specificType(). The C lane's scr_throw_arg_type is
          // the byte-for-byte template this ports: `The "%s" argument
          // must be %s. Received %s` (scr_json.c).
          const nameArg = e.args[0]!;
          const expectedArg = e.args[1]!;
          const gotArg = e.args[2]!;
          if (nameArg.kind !== "strLit" || expectedArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.argTypeThrow's name/expected args must be compile-time literals (lowerStreamArg's own construction)");
          }
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => {
              this.pushStrLitInto(c, `The "${nameArg.value}" argument must be ${expectedArg.value}. Received `);
              this.walkExpr(gotArg);
              c.call(this.dyn.specificType());
              c.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          return;
        }
        if (e.fn === "error.propTypeThrow") {
          // INC-29 U1: the PROPERTY twin of error.argTypeThrow — Node's
          // ERR_INVALID_ARG_TYPE for a dotted name ("The "options.host"
          // property must be ..."), compiler-resolved by lower-server.ts's
          // option-bag ladders (and lower-dgram.ts's), the runtime piece
          // again dyn.ts's specificType().
          const nameArg = e.args[0]!;
          const expectedArg = e.args[1]!;
          const gotArg = e.args[2]!;
          if (nameArg.kind !== "strLit" || expectedArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: error.propTypeThrow's name/expected args must be compile-time literals");
          }
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => {
              this.pushStrLitInto(c, `The "${nameArg.value}" property must be ${expectedArg.value}. Received `);
              this.walkExpr(gotArg);
              c.call(this.dyn.specificType());
              c.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          return;
        }
        if (e.fn === "regex.new") {
          // P5 (design §7.6): THE CONSTANT-FOLDER first — both args are
          // always present and string-typed by construction (lower-
          // classes.ts's own strArg: a missing flags argument becomes an
          // explicit `""` strLit, never "dynamic"; a non-string arg is
          // already refused at LOWERING time via noLowering, never
          // reaches here), but need not be strLit THEMSELVES any more —
          // foldRegexArg additionally resolves strConcat, a provably-
          // const global varRef, and regexp.escape(<foldable>).
          const patternArg = e.args[0]!;
          const flagsArg = e.args[1]!;
          const foldedPattern = this.foldRegexArg(patternArg);
          const foldedFlags = this.foldRegexArg(flagsArg);
          if (!foldedPattern.ok || !foldedFlags.ok) {
            // Unit P1: an argument known only at run time compiles at run
            // time — regex-compiler.ts's %w.rec.compile builds the same
            // %w.re.Regex the folded path embeds, or leaves a V8
            // SyntaxError / a named fence (SEMANTICS.md S102) to throw.
            this.emitRuntimeRegexNew(
              () => this.walkExpr(patternArg),
              () => this.walkExpr(flagsArg),
            );
            return;
          }
          // Both resolved to concrete text: the run-time compiler runs over
          // them at build time (regex-fold.ts / regex-buildtime.ts) and
          // this case turns its outcome into code. Not interned (design
          // §7.5's own named non-requirement) — regexConstruct emits a
          // fresh %w.re.Regex struct on every evaluation, matching `new
          // RegExp("a") !== new RegExp("a")`.
          const folded = foldRegexNew(foldedPattern.value, foldedFlags.value);
          if (folded.kind === "refuse") {
            this.refuse(`libCall:regex.new:${folded.key}`, e.loc);
            code.unreachable();
            return;
          }
          if (folded.kind === "syntax") {
            // §5.5(B): NOT refusable (2284's own assert.throws(...,
            // SyntaxError) requires the throw to actually happen and be
            // caught) — a constant-folded throw of V8's exact message.
            this.emitSetCellError(code, "%SyntaxError", "SyntaxError", (c) => this.pushStrLitInto(c, folded.message), null);
            this.emitUnwind();
            return;
          }
          if (folded.kind === "fence") {
            // A pattern outside the tier throws S102's named fence Error at
            // the call, exactly as the run-time compiler would for the same
            // texts — not a build refusal: Node builds this regex, and a
            // call that never runs must not cost the program its build.
            this.emitSetCellErrorCoded(
              code,
              "%Error",
              "Error",
              (c) => this.pushStrLitInto(c, folded.message),
              (c) => this.pushStrLitInto(c, folded.code),
            );
            this.emitUnwind();
            return;
          }
          this.regex.regexConstruct(code, folded.source, folded.flags, folded.bytes, folded.captureCount, folded.groupNames);
          return;
        }
        if (e.fn === "regexp.escape") {
          // The GENERAL runtime case (design §7.6's own "not a second
          // algorithm"): foldRegexArg's own libCall branch already
          // handles regexp.escape(<foldable string>) at COMPILE TIME
          // (regexp-escape.ts's escapeRegExpText) when it appears as a
          // regex.new argument — this case is the one that actually
          // reaches a DYNAMIC string value at runtime (2367's own `dyn`
          // usage: `RegExp.escape(dyn)` over an array-indexed string,
          // never foldable), via %w.re.escape's own wasm-instruction
          // reimplementation of the identical classification.
          this.walkExpr(e.args[0]!);
          code.call(this.regex.escapeHelper());
          return;
        }
        if (e.fn === "global.tdzCheck") {
          // The module TDZ guard (board #265): args[0] is the binding's
          // i32 init flag, args[1] its name literal. A zero flag throws
          // Node's exact catchable ReferenceError — the boxed-local TDZ
          // site's emitSetCellErrorLit + emitUnwind, inside the branch,
          // so the initialized path is one global.get + br_if-shaped test.
          const nameArg = e.args[1]!;
          if (nameArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: global.tdzCheck's name arg must be a compile-time literal");
          }
          this.walkExpr(e.args[0]!);
          code.i32Eqz();
          this.openIf();
          this.emitSetCellErrorLit("%Error", "ReferenceError", `Cannot access '${nameArg.value}' before initialization`, null);
          this.emitUnwind();
          this.close();
          return;
        }
        if (e.fn.startsWith("console.")) {
          this.consoleSwap.emit(e.fn, e.args, e.loc);
          return;
        }
        if (e.fn === "global.undefRead") {
          // INC-25 rider R0 (design-number-v4.txt f7327c29, §7.2/§6.5): a
          // read of an ambient `declare`d binding NOTHING defines — Node
          // erases the declaration entirely, so the access throws Node's
          // own catchable ReferenceError "<name> is not defined". args[0]
          // is always a compile-time strLit (the four frontend sites
          // that construct this libCall — lower-exprs.ts, lower-
          // namespaces.ts's nsUndefRead, lower-enums.ts's two sites —
          // never build it any other way). Exactly the TDZ site's shape
          // (:9121) at a different message: emitSetCellErrorLit + a
          // literal message, then emitUnwind. Nothing is pushed for the
          // typed-dummy result (nodes.ts:3199-3204, "the value never
          // exists") — the SAME never-materialized precedent as
          // error.nodeThrow (:10969): emitUnwind's branch/return makes
          // whatever the caller emits next unreachable code, which
          // wasm's validator accepts regardless of stack shape. Axis 4
          // (the callee throws before its call's arguments evaluate)
          // needs no special handling here either, but not for the
          // reason a first read of callValue suggests: for a call
          // rooted at an ambient name (`mystery(arg())`), lower-calls.ts
          // ambientUndefVarRootOf's check at the TOP of lowerCall
          // (:2725) fires FIRST and replaces the WHOLE call expression
          // with this libCall directly — `arg()` is never lowered into
          // IR at all, so there is no argument-walking code for the
          // backend to ever run (measured directly: disabling the
          // LATER ambientUndefinedFnSymbolOf shortcut at lower-calls.ts
          // :3698 changes nothing, because ambientUndefVarRootOf already
          // claimed the call before that point is ever reached).
          const nameArg = e.args[0]!;
          if (nameArg.kind !== "strLit") {
            throw new Error(
              "wasm emitter bug: global.undefRead's name arg must be a compile-time literal (the frontend's own construction)",
            );
          }
          this.emitSetCellErrorLit("%Error", "ReferenceError", `${nameArg.value} is not defined`, null);
          this.emitUnwind();
          return;
        }
        // ── INC-25 pass P1: the scalar unit (design-number-v6.txt §2.1-
        // §2.3/§2.6/§7.3) ─────────────────────────────────────────────
        // f64.abs/ceil/floor/trunc ARE the JS operations — no helper, one
        // instruction each (§2.1: "the instructions ARE the operations").
        if (MATH_LIB_FNS.has(e.fn)) {
          this.emitMath(e.fn.slice("math.".length), e.args);
          return;
        }
        if (e.fn === "dyn.toNumber") {
          // ToNumber over a dyn value (board #263): may run an own
          // valueOf/toString, whose throw propagates.
          this.walkExpr(e.args[0]!);
          if (this.bigModule) {
            // Number(5n) is 5 (the Number constructor converts a BigInt;
            // only ToNumber itself — unary +, arithmetic — throws)
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.BIGINT);
            code.i32Eq();
            this.openIfResult(F64);
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_REF);
            code.refCast(this.big.bigType);
            code.call(this.big.toF64());
            code.else_();
            code.localGet(d);
            code.call(this.dynToNumberFn());
            this.close();
            this.releaseScratch(this.dyn.dynRef(), d);
            this.emitPendingCheck();
            return;
          }
          code.call(this.dynToNumberFn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "math.abs") {
          this.walkExpr(e.args[0]!);
          code.f64Abs();
          return;
        }
        if (e.fn === "math.ceil") {
          this.walkExpr(e.args[0]!);
          code.f64Ceil();
          return;
        }
        if (e.fn === "math.floor") {
          this.walkExpr(e.args[0]!);
          code.f64Floor();
          return;
        }
        if (e.fn === "math.trunc") {
          this.walkExpr(e.args[0]!);
          code.f64Trunc();
          return;
        }
        // f64.min/f64.max are ALSO direct — measured (§2.1, 198 rows) to
        // propagate NaN and order ±0 the JS way already, the OPPOSITE of
        // C's fmin/fmax (which drop NaN and leave ±0 unspecified — the
        // negative control this key's pin exists to redden). The
        // frontend already desugars n-ary Math.max/min into nested
        // BINARY math.max/math.min libCalls (lower-island.ts's fold, one
        // per pair, left to right), so this arm's only job is the two-
        // operand instruction; argument evaluation ORDER (args[0] before
        // args[1], the axis 2445's pin discriminates) is exactly the
        // order these two walkExpr calls run in.
        if (e.fn === "math.max") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Max();
          return;
        }
        if (e.fn === "math.min") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Min();
          return;
        }
        if (e.fn === "math.maxArr" || e.fn === "math.minArr") {
          // The runtime fold over a number[], seeded with -Infinity
          // (max) / +Infinity (min) UNCONDITIONALLY — never the first
          // element as a seed-avoiding "optimization": that shortcut is
          // wrong on the empty array, which is exactly the case the seed
          // exists to answer for free (1435's own empty-array pin).
          const isMax = e.fn === "math.maxArr";
          const arrType = e.args[0]!.type as IrType & { kind: "array" };
          const vecInfo = this.vecInfoFor(arrType, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const structRef = this.acquireScratch(this.vecs.vecRef(vecInfo));
          const bufRef = this.acquireScratch({ kind: "ref", nullable: false, typeIndex: vecInfo.bufType });
          const idxLocal = this.acquireScratch(I32);
          const lenLocal = this.acquireScratch(I32);
          const acc = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(structRef);
          code.localGet(structRef);
          code.structGet(vecInfo.struct, LEN);
          code.localSet(lenLocal);
          code.localGet(structRef);
          code.structGet(vecInfo.struct, BUF);
          code.localSet(bufRef);
          code.f64Const(isMax ? -Infinity : Infinity);
          code.localSet(acc);
          code.i32Const(0);
          code.localSet(idxLocal);
          code.block();
          code.loop();
          code.localGet(idxLocal);
          code.localGet(lenLocal);
          code.i32GeS();
          code.brIf(1);
          code.localGet(acc);
          code.localGet(bufRef);
          code.localGet(idxLocal);
          this.vecs.emitElemRead(code, vecInfo);
          if (isMax) code.f64Max();
          else code.f64Min();
          code.localSet(acc);
          code.localGet(idxLocal);
          code.i32Const(1);
          code.i32Add();
          code.localSet(idxLocal);
          code.br(0);
          code.end();
          code.end();
          code.localGet(acc);
          this.releaseScratch(this.vecs.vecRef(vecInfo), structRef);
          this.releaseScratch({ kind: "ref", nullable: false, typeIndex: vecInfo.bufType }, bufRef);
          this.releaseScratch(I32, idxLocal);
          this.releaseScratch(I32, lenLocal);
          this.releaseScratch(F64, acc);
          return;
        }
        if (e.fn === "math.round") {
          // Port of scr_math_round (packages/runtime/src/scr_lib.c:2505,
          // SEMANTICS.md S068's registered sibling text): NaN/Infinity/
          // zero pass through; f = floor(x); the fraction compare
          // `x - f < 0.5` decides the arm; results in (-0.5, 0] keep the
          // sign (Math.round(-0.3) is -0, pinned by the -0 row).
          // NOT "exact by Sterbenz" on x in (-0.5, 0) — rev-25's finding
          // (CP1 ack R3): at x = -0.49999999999999994 the TRUE fraction
          // x - f is 0.5 + 2^-54 (f = -1 there) while the STORED double
          // result of the subtraction rounds to exactly 0.5; the port is
          // still correct because BOTH values are compared against 0.5
          // with the same `<` and land in the SAME (else) arm — the
          // guard doesn't need the subtraction to be exact, only that
          // rounding error can't cross the 0.5 threshold it's compared
          // against, which holds because the true and stored fractions
          // differ by at most one ULP here and 0.5 is not on that ULP's
          // boundary for this magnitude.
          const x = this.acquireScratch(F64);
          const f = this.acquireScratch(F64);
          const r = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          // cond = isNaN(x) || x==+Inf || x==-Inf || x==0
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.localGet(x);
          code.f64Const(Infinity);
          code.f64Eq();
          code.i32Or();
          code.localGet(x);
          code.f64Const(-Infinity);
          code.f64Eq();
          code.i32Or();
          code.localGet(x);
          code.f64Const(0);
          code.f64Eq();
          code.i32Or();
          code.ifResult(F64);
          // a NaN comes back quieted (x + x), as V8's Math.round answers a
          // signaling one in every tier (SEMANTICS.md S100); ±Infinity and
          // ±0 are themselves
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.ifResult(F64);
          code.localGet(x);
          code.localGet(x);
          code.f64Add();
          code.else_();
          code.localGet(x);
          code.end();
          code.else_();
          code.localGet(x);
          code.f64Floor();
          code.localSet(f);
          code.localGet(x);
          code.localGet(f);
          code.f64Sub();
          code.f64Const(0.5);
          code.f64Lt();
          code.ifResult(F64);
          code.localGet(f);
          code.else_();
          code.localGet(f);
          code.f64Const(1);
          code.f64Add();
          code.end();
          code.localSet(r);
          code.localGet(r);
          code.f64Const(0);
          code.f64Eq();
          code.localGet(x);
          code.f64Const(0);
          code.f64Lt();
          code.i32And();
          code.ifResult(F64);
          code.f64Const(-0);
          code.else_();
          code.localGet(r);
          code.end();
          code.end();
          this.releaseScratch(F64, x);
          this.releaseScratch(F64, f);
          this.releaseScratch(F64, r);
          return;
        }
        if (e.fn === "math.random") {
          code.call(this.randomHelper());
          return;
        }
        if (e.fn === "num.isNaN" || e.fn === "number.isNaN") {
          // Already a number by construction (IR doc contract, ir/nodes.
          // ts): no ToNumber. NaN is the only f64 unequal to itself.
          this.walkExpr(e.args[0]!);
          const x = this.acquireScratch(F64);
          code.localSet(x);
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          if (e.fn === "number.isNaN" && this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): Number.isNaN(undefined) is false
            // (no ToNumber); the global isNaN's ToNumber makes it NaN.
            code.localGet(x);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Ne();
            code.i32And();
          }
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isFinite") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isInteger") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          code.localGet(x);
          code.f64Floor();
          code.localGet(x);
          code.f64Eq();
          code.i32And();
          this.releaseScratch(F64, x);
          return;
        }
        if (e.fn === "number.isSafeInteger") {
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.emitIsFiniteCheck(code, x);
          code.localGet(x);
          code.f64Floor();
          code.localGet(x);
          code.f64Eq();
          code.i32And();
          code.localGet(x);
          code.f64Abs();
          code.f64Const(9007199254740991); // 2^53 - 1
          code.f64Le();
          code.i32And();
          this.releaseScratch(F64, x);
          return;
        }
        // ── end INC-25 P1 ────────────────────────────────────────────
        // ── INC-25 pass P2: num.sameValue, the F64 SameValue (design-
        // number-v6.txt §2.6/§7.3) ───────────────────────────────────
        // A direct port of the existing, already-tested union-payload
        // SameValue shape (unions.ts's own "f64"+sameValue arm):
        // (x!=x && y!=y) | (bits(x)==bits(y)) — the NaN clause first
        // (NaN payloads can differ in bits, e.g. a folded 0/0's
        // canonical 0x7ff8... vs an unfolded Infinity-Infinity's
        // sign-bit 0xfff8... — SEMANTICS.md not touched, this key
        // closes the tier's last Object.is divergence, nothing to
        // register), bits second (splits +0 from -0, which compare
        // equal under f64.eq but differ under i64.reinterpret_f64).
        // Only ever reached for a statically-both-f64 pair
        // (lower-calls.ts's lowerObjectStaticCall, `lk==="f64" &&
        // rk==="f64"`); every other operand-kind pair is a DIFFERENT
        // IR node and never reaches here.
        if (e.fn === "num.sameValue") {
          const x = this.acquireScratch(F64);
          const y = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(x);
          this.walkExpr(e.args[1]!);
          code.localSet(y);
          code.localGet(x);
          code.localGet(x);
          code.f64Ne();
          code.localGet(y);
          code.localGet(y);
          code.f64Ne();
          code.i32And();
          if (this.undefSlots) {
            // Unit U (SEMANTICS.md S119): the f64 undefined is a NaN
            // pattern but not NaN — "both NaN" only when neither or both
            // are undefined (both undefined: equal bits, below).
            code.localGet(x);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Eq();
            code.localGet(y);
            code.i64ReinterpretF64();
            code.i64Const(UNDEF_F64_BITS);
            code.i64Eq();
            code.i32Or();
            code.i32Eqz();
            code.i32And();
          }
          code.localGet(x);
          code.i64ReinterpretF64();
          code.localGet(y);
          code.i64ReinterpretF64();
          code.i64Eq();
          code.i32Or();
          this.releaseScratch(F64, x);
          this.releaseScratch(F64, y);
          return;
        }
        // ── end INC-25 P2 ────────────────────────────────────────────
        // ── INC-25 pass P3: the parsers (design-number-v6.txt §2.4/
        // §7.4) — each arm calls the EXISTING helper the island path
        // already reaches, now fixed on every radix (board #123/#123b).
        // F-1 (the alphabet sweep's own transfer condition): these are
        // the ONLY three call sites, verified by this very source read. */
        if (e.fn === "num.parseInt") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.parseIntHelper());
          return;
        }
        if (e.fn === "num.parseFloat") {
          this.walkExpr(e.args[0]!);
          code.call(this.parseFloatHelper());
          return;
        }
        if (e.fn === "num.fromString") {
          this.walkExpr(e.args[0]!);
          if (this.undefSlots && mayBeSlotUndef(e.args[0] as WExpr)) {
            // Unit U (SEMANTICS.md S119): ToNumber(undefined) is NaN.
            const t = this.acquireScratch(this.strRef);
            code.localTee(t);
            code.refIsNull();
            this.openIfResult(F64);
            code.f64Const(CANONICAL_NAN);
            code.else_();
            code.localGet(t);
            code.call(this.strToNumHelper());
            this.close();
            this.releaseScratch(this.strRef, t);
            return;
          }
          code.call(this.strToNumHelper());
          return;
        }
        // ── end INC-25 P3 ────────────────────────────────────────────
        // ── INC-25 pass P4: the formatters (design-number-v6.txt §2.5/
        // §7.5) — toFixed/toFixed0 REUSE json.ts's exact sdc expansion
        // (ASSIGN+ROUND-AT(mode 1, ties away)+READER, CP1 §2); toExponential
        // is digit-free-only (v6 §7.8: `toExponential(d)` would widen the
        // key, not built) and reuses numfmt.ts's Ryū digits directly. ── */
        if (e.fn === "num.toFixed0") {
          // toFixed0(f=0) can still RangeError (it cannot here, in fact,
          // since 0 is always in [0,100] — but it calls the SAME shared
          // toFixed() that can, for f != 0, so the site owns the check
          // uniformly, exactly json.parse's own precedent above).
          this.walkExpr(e.args[0]!);
          code.call(this.json.toFixed0());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "num.toFixed") {
          // The digits RangeError sets the exception cell and returns
          // null (json.ts's own throwError shape) — the call site owns
          // the pending check, json.parse's own precedent above.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.json.toFixed());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "num.toExponential") {
          this.walkExpr(e.args[0]!);
          code.call(this.toExponentialHelper());
          return;
        }
        if (e.fn === "num.toRadix") {
          // The dyn toString arm's own transcription of V8's
          // DoubleToRadixStringView; its preconditions (x finite and
          // nonzero, radix integral in [2, 36]) are the frontend's.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.i32TruncF64S();
          code.call(this.toRadixHelper());
          return;
        }
        // ── end INC-25 P4 ────────────────────────────────────────────
        // ── INC-25 pass P5 (design-number-v6.txt §5.4/§7.6, CP1
        // §1/§5-§12; CP2 not yet reached). The "string.*" family's three
        // mechanical siblings of matchAt/indexOf/etc (strings.ts) below,
        // both of string.fromCharCode's argument shapes (validate.ts's
        // own special check — a packed `array<f64>` or a typed-array/
        // Buffer `bytes<u8/u32/i32/f32>` spread, CP1 §10's four elem
        // kinds), and the "str.*" URI-codec/base64 family (uri.ts, a
        // structurally new subsystem, CP1 §8) further below. */
        if (e.fn === "string.fromCharCode" && e.args[0]!.type.kind === "array") {
          this.walkExpr(e.args[0]!);
          code.call(this.strs.fromCharCode());
          return;
        }
        if (e.fn === "string.fromCharCode" && e.args[0]!.type.kind === "bytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.strs.fromCharCodeBytes(e.args[0]!.type.elem));
          return;
        }
        if (e.fn === "string.lastIndexOf") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strs.lastIndexOf());
          return;
        }
        if (e.fn === "string.raw") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strs.raw());
          return;
        }
        // Both throw on a lone surrogate (CP1 §3.2's own headline
        // finding: URIError "URI malformed", identical both directions)
        // by setting the pending-exception cell inside percentEncode —
        // the call site owns the unwind uniformly, exactly as toFixed's
        // RangeError does (P4's own precedent above), regardless of
        // whether THIS call's own argument happens to contain one.
        if (e.fn === "str.encodeUriComponent") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.encodeUriComponentHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.encodeUri") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.encodeUriHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.decodeUriComponent") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.decodeUriComponentHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.atob") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.atobHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "str.btoa") {
          this.walkExpr(e.args[0]!);
          code.call(this.uri.btoaHelper());
          this.emitPendingCheck();
          return;
        }
        // ── INC-25 pass P6 (design-number-v6.txt §5.5/§6.6/§7.6; CP1
        // cp1-plan-p6.txt e365032f + addendum bd77f800; CP1 ACK GO WITH
        // DELTA, five deltas folded). date.now/perf.now are pure ABI
        // reads (C-1/C-2); date.utc is pure (D-2); date.toISOString's
        // RangeError is duplicated at THIS call site rather than inside
        // date.ts's own helper (its own header comment says why); date.
        // parseGetTime's S069 fence is likewise emitter-owned, via
        // `fencedFlag()`, never nodes.ts's may-throw set (§1's own
        // constraint — six keys checked against validate.ts, none
        // widened).
        if (e.fn === "date.now") {
          code.call(this.wallClockFuncOrThrow());
          code.f64Floor();
          return;
        }
        if (e.fn === "perf.now") {
          code.call(this.nowFuncOrThrow());
          code.globalGet(this.perfT0Global());
          code.f64Sub();
          return;
        }
        if (e.fn === "date.utc") {
          for (const arg of e.args) this.walkExpr(arg);
          code.call(this.date.utcHelper());
          return;
        }
        if (e.fn === "date.toISOString") {
          this.walkExpr(e.args[0]!);
          const msLocal = this.acquireScratch(F64);
          code.localSet(msLocal);
          // Invalid time value: |ms| > 8.64e15, OR ms is NaN — the C's
          // own `!(fabs(ms) <= 8.64e15)` shape, which catches NaN
          // without an explicit isnan (a plain `>` would NOT: any
          // comparison against NaN is false, so `fabs(NaN) > X` is
          // false — the negated-<= form is required).
          code.localGet(msLocal);
          code.f64Abs();
          code.f64Const(8640000000000000);
          code.f64Le();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellErrorLit("%RangeError", "RangeError", "Invalid time value", null);
          this.emitUnwind();
          this.close();
          code.localGet(msLocal);
          code.call(this.date.toISOHelper());
          this.releaseScratch(F64, msLocal);
          return;
        }
        // Item 10, PR 2: a typed-array constructor as a value, and a typed
        // array built from a dynamic value (dyn-typed-ctor.ts).
        if (e.fn === "typed.ctor") {
          const a = e.args[0]!;
          if (a.kind !== "strLit" || typedCtorElem(a.value) === undefined) throw new Error("emitter bug: typed.ctor without its name");
          code.call(this.dyn.bytesCtorFn(a.value, 3));
          return;
        }
        if (e.fn === "bytes.mark") {
          const k = e.args[1]!;
          if (k.kind !== "strLit" || (k.value !== "Buffer" && k.value !== "DataView")) throw new Error("emitter bug: bytes.mark without its kind");
          this.walkExpr(e.args[0]!);
          code.call(this.bytesMarks.markFn(k.value as BytesMarkKind));
          return;
        }
        if (e.fn === "typed.newFromDyn") {
          if (e.type.kind !== "bytes") throw new Error("emitter bug: typed.newFromDyn result is not a typed array");
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.typedCtor.newFromDyn(e.type.elem));
          this.emitPendingCheck();
          return;
        }
        // ArrayBuffer values (docs/design/arraybuffer.md).
        if (e.fn === "ab.new") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abNewHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "ab.byteLength") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abByteLengthHelper());
          return;
        }
        if (e.fn === "ab.slice") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.bytesB.abSliceHelper());
          return;
        }
        if (e.fn === "ab.view" || e.fn === "ab.bufferFrom") {
          for (const a of e.args) this.walkExpr(a);
          if (e.fn === "ab.bufferFrom") {
            code.call(this.bytesB.abBufferFromHelper());
          } else {
            if (e.type.kind !== "bytes") throw new Error("emitter bug: ab.view result is not a typed array");
            code.call(this.bytesB.abViewHelper(e.type.elem));
          }
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "ab.asView") {
          this.walkExpr(e.args[0]!);
          code.call(this.bytesB.abAsViewHelper());
          return;
        }
        if (e.fn === "date.tzOffsetMin") {
          this.walkExpr(e.args[0]!);
          code.call(this.date.tzOffsetMinHelper());
          return;
        }
        if (e.fn === "date.parseGetTime") {
          this.walkExpr(e.args[0]!);
          code.call(this.date.parseGetTimeHelper());
          code.globalGet(this.date.fencedFlag());
          this.openIf();
          this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, 'date.parseGetTime: this string is not one of the two modelled date formats (SEMANTICS.md S069) — the certificate-validity form ("Mon D HH:MM:SS YYYY GMT") or the strict ECMA date-time string format ("YYYY[-MM[-DD]][THH:mm[:ss[.sss]][Z|±HH:MM]]")'), "SC1090");
          this.emitUnwind();
          this.close();
          return;
        }
        if (e.fn === "intl.numFormatEnUs") {
          this.walkExpr(e.args[0]!);
          code.call(this.intlNumFormatEnUsHelper());
          return;
        }
        // ── end INC-25 P6 — all six keys wired ────────────────────────
        // ── end INC-25 P5 — all eight keys wired ──────────────────────
        // ── INC-26 P1 — the process host contract (design-host-v7.txt
        // §2.2-§2.5/§3.2, DECISIONS.md D2/D3, cp1-plan-p1.txt 70a46350) ──
        if (e.fn === "process.argv") {
          code.call(this.proc.ensureArgv());
          code.globalGet(this.proc.argvGlobalForRead());
          return;
        }
        if (e.fn === "process.cwd") {
          code.i32Const(HOST_STR_KIND_CWD);
          code.i32Const(0); // index is ignored for this kind
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.platform") {
          code.i32Const(HOST_STR_KIND_PLATFORM);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.envSet") {
          if (this.tzCallFunc !== null) {
            this.emitEnvWriteWithZone(code, e.args[0]!, e.args[1]!);
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.proc.envSet());
          return;
        }
        if (e.fn === "process.envUnset") {
          if (this.tzCallFunc !== null) {
            this.emitEnvWriteWithZone(code, e.args[0]!, null);
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.proc.envUnset());
          return;
        }
        if (e.fn === "process.envPairs") {
          code.call(this.proc.envPairs());
          return;
        }
        if (e.fn === "process.envGet") {
          // Result is the module's interned `string | undefined` union
          // (validate.ts's own comment: a documented PLACEHOLDER row, the
          // real check is the arm shape below) — the union-wrap decision
          // is made HERE, at the call site, exactly `error.code`'s own
          // precedent (this file, ~line 11395's shape): the lookup helper
          // (process.ts) only ever answers a NULLABLE string, never a
          // union, because the union's arm tags are a per-call-site fact
          // it has no business knowing.
          const unionId = e.type.kind === "union" ? e.type.unionId : null;
          if (unionId === null) {
            this.refuse("libCall:process.envGet:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const undefTag = this.undefinedArmTag(unionId);
          const strTag = this.unionArmTag(unionId, STRING);
          if (undefTag < 0 || strTag < 0) {
            this.refuse("libCall:process.envGet:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const strSt = this.unionArmStruct(unionId, strTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (strSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.proc.envGetLookup());
          const tmp = this.acquireScratch(this.strRef);
          code.localSet(tmp);
          code.localGet(tmp);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(strTag);
          code.localGet(tmp);
          code.refAsNonNull();
          code.structNew(strSt);
          this.close();
          this.releaseScratch(this.strRef, tmp);
          return;
        }
        if (e.fn === "procStream.write") {
          // The stream value IS its fd: stage the text, flush to that fd
          // (the process.stdoutWrite/stderrWrite path), Node's constant
          // `true` for this synchronous runtime.
          this.walkExpr(e.args[1]!);
          const helpers = this.ensureHelpers();
          code.call(helpers.stage);
          this.walkExpr(e.args[0]!);
          code.i32TruncF64S();
          code.call(helpers.flush);
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.stdoutWrite" || e.fn === "process.stderrWrite") {
          const fd = e.fn === "process.stdoutWrite" ? FD_STDOUT : FD_STDERR;
          this.walkExpr(e.args[0]!);
          const helpers = this.ensureHelpers();
          code.call(helpers.stage);
          code.i32Const(fd);
          code.call(helpers.flush);
          // Node's constant backpressure answer for this synchronous
          // runtime — scr_lib.c's own stance, nodes.ts:3049's doc comment.
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.stdoutWriteBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.stageBytesHelper());
          code.i32Const(FD_STDOUT);
          code.call(this.ensureHelpers().flush);
          code.i32Const(1);
          return;
        }
        if (e.fn === "process.exit") {
          this.walkExpr(e.args[0]!); // f64 code
          code.call(this.toInt32Helper()); // ECMA ToInt32 — matches the
          // native lanes' own (int) cast on every in-range value the
          // corpus exercises; see cp1-plan-p1.txt §9's own note.
          const codeLocal = this.acquireScratch(I32);
          code.localSet(codeLocal);
          if (this.usesExitCode) {
            // Node's process.exit(code): exitCode = code first (a bare
            // exit() passes the held code, the same value), the 'exit'
            // listeners run, then the exit status is the exitCode they
            // leave (0 when one cleared it).
            const g = this.exitCodeGlobals();
            code.localGet(codeLocal);
            code.globalSet(g.val);
            code.i32Const(1);
            code.globalSet(g.set);
          }
          code.localGet(codeLocal);
          code.call(this.proc.exitDrainHelper());
          if (this.usesExitCode) {
            const g = this.exitCodeGlobals();
            code.globalGet(g.set);
            code.ifResult(I32);
            code.globalGet(g.val);
            code.else_();
            code.i32Const(0);
            code.end();
            code.localSet(codeLocal);
          }
          // P1-R2: this is the one drain site whose CODE is EXPLICIT —
          // Node's measured rule keeps it unchanged even when a listener
          // threw (process.exit(3) + throwing listener -> exit 3, the
          // listener's error still printed). exitDrainHelper's non-fatal
          // branch left that error in the cell rather than restoring
          // "nothing pending" over it; render it (no trap — a trap has no
          // code to hand the `exit` import) and still exit with codeLocal.
          const exc = this.exc();
          code.globalGet(exc.kindG);
          code.i32Const(0);
          code.i32Ne();
          code.ifVoid();
          code.call(this.renderUncaughtHelper());
          code.end();
          code.localGet(codeLocal);
          code.call(this.exitFuncOrThrow());
          code.unreachable(); // defensive: exit must not return (abi.ts §2.5)
          this.releaseScratch(I32, codeLocal);
          return;
        }
        if (e.fn === "process.onExit") {
          const cbType = e.args[0]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:process.onExit:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          // This arm reads cbType.params.length directly and dispatches
          // through TWO FIXED, non-rest synthetic shapes (process.ts's
          // oneArgClosPair/zeroArgClosPair) — never through closSigFor. A
          // rest-marked callback here used to fall through to an illegal-
          // cast trap with no diagnostic; refused by name now, before
          // `shape` is ever computed.
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const shape = cbType.params.length; // 0 or 1 (validate.ts's own <= 1 check)
          this.walkExpr(e.args[0]!); // cb — upcasts to the shared eq field on call
          code.i32Const(shape);
          this.walkExpr(e.args[1]!); // once
          code.call(this.proc.onExitAppend());
          return;
        }
        if (e.fn === "process.offExit") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offExitRemove());
          return;
        }
        // ── INC-26 P1, §3F — the DYN-typed rejection listeners. MAY_THROW
        // (nodes.ts's own seed list): a non-function `listener` argument
        // throws Node's own message shape, measured directly against
        // this session's Node (mtEnqueueDynHelper's own precedent, "the
        // callback" -> "the listener" is the only difference). ──────────
        if (e.fn === "process.onUnhandledRejection" || e.fn === "process.onRejectionHandled") {
          this.walkExpr(e.args[0]!); // the dyn callback
          const cbLocal = this.acquireScratch(this.dyn.dynRef());
          code.localSet(cbLocal);
          code.localGet(cbLocal);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.FUNC);
          code.i32Ne();
          this.openIf();
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (cc) => {
              this.pushStrLitInto(cc, 'The "listener" argument must be of type function. Received ');
              cc.localGet(cbLocal);
              cc.call(this.dyn.specificType());
              cc.call(this.concatHelper());
            },
            "ERR_INVALID_ARG_TYPE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(cbLocal);
          this.walkExpr(e.args[1]!); // once
          if (e.fn === "process.onUnhandledRejection") code.call(this.proc.onUnhandledRejectionAppend());
          else code.call(this.proc.onRejectionHandledAppend());
          this.releaseScratch(this.dyn.dynRef(), cbLocal);
          return;
        }
        if (e.fn === "process.offUnhandledRejection") {
          // NOT MAY_THROW (nodes.ts's own doc comment: "removal by
          // identity, no callable check needed on remove") — a
          // non-function argument simply matches nothing and no-ops,
          // exactly `offExit`'s own stance.
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offUnhandledRejectionRemove());
          return;
        }
        // ── end INC-26 P1 ──────────────────────────────────────────────
        // ── INC-26 pass P2 (brief-p2-v2.md 89fd68aa; design-host-v7.txt
        // cccf7d6e §3.1/§5) — the path family: the nine posix keys and
        // their nine win32 twins, transcribed from scr_path.c. NO new
        // import, NO register entry; resolve/win32Resolve read the cwd
        // through P1's process.ts readHostStr accessor via PathBuilder's
        // own snapshot cache (path.ts, NEW). Dispatch arms land here,
        // between P1's block and the cross-file libCall fallbacks below.
        // 871 -> 880.
        if (e.fn === "path.join") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.joinHelper());
          return;
        }
        if (e.fn === "path.resolve") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.resolveHelper());
          return;
        }
        if (e.fn === "path.normalize") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.normalizeHelper());
          return;
        }
        if (e.fn === "path.dirname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.dirnameHelper());
          return;
        }
        if (e.fn === "path.basename") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.basenameHelper());
          return;
        }
        if (e.fn === "path.extname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.extnameHelper());
          return;
        }
        if (e.fn === "path.isAbsolute") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.isAbsoluteHelper());
          return;
        }
        if (e.fn === "path.relative") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.relativeHelper());
          return;
        }
        if (e.fn === "path.toNamespacedPath") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.toNamespacedPathHelper());
          return;
        }
        if (e.fn === "path.win32Join") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32JoinHelper());
          return;
        }
        // SEMANTICS.md S118: the bare module on a "host" build — the posix
        // or the win32 member by the host's OS at run time
        if (e.fn.startsWith("path.host")) {
          const m = e.fn.slice("path.host".length);
          const member = (m[0]!.toLowerCase() + m.slice(1)) as PathHostMember;
          for (const a of e.args) this.walkExpr(a);
          if (this.undefSlots && (member === "join" || member === "resolve")) {
            code.call(this.pathArgsCheckHelper(member === "resolve"));
            this.emitPendingCheck();
          }
          code.call(this.path.hostHelper(member));
          return;
        }
        // S118: path.sep / path.delimiter / os.EOL — [posix, win32]
        if (e.fn === "fs.oFlag") {
          const val = (i: number): number => {
            const a = e.args[i]!;
            if (a.kind !== "numLit") throw new Error("emitter bug: fs.oFlag args");
            return a.value;
          };
          this.os.emitPlatformIs(code, PLATFORM_ID_DARWIN);
          code.ifResult(F64);
          code.f64Const(val(1));
          code.else_();
          this.os.emitPlatformIs(code, PLATFORM_ID_WIN32);
          code.ifResult(F64);
          if (val(2) < 0) {
            this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, "this fs.constants O_ flag is undefined on win32"), null);
            code.f64Const(0);
          } else code.f64Const(val(2));
          code.else_();
          code.f64Const(val(0));
          code.end();
          code.end();
          return;
        }
        if (e.fn === "os.hostChoice") {
          this.os.emitPlatformIs(code, PLATFORM_ID_WIN32);
          code.ifResult(this.strRef);
          this.walkExpr(e.args[1]!);
          code.else_();
          this.walkExpr(e.args[0]!);
          code.end();
          return;
        }
        // S118: stream.getDefaultHighWaterMark(false), the host OS's
        if (e.fn === "stream.hostDefaultHwm") {
          this.os.emitDefaultHwmF64(code);
          return;
        }
        if (e.fn === "path.win32Resolve") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ResolveHelper());
          return;
        }
        if (e.fn === "path.win32Normalize") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32NormalizeHelper());
          return;
        }
        if (e.fn === "path.win32Dirname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32DirnameHelper());
          return;
        }
        if (e.fn === "path.win32Basename") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.win32BasenameHelper());
          return;
        }
        if (e.fn === "path.win32Extname") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ExtnameHelper());
          return;
        }
        if (e.fn === "path.win32IsAbsolute") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32IsAbsoluteHelper());
          return;
        }
        if (e.fn === "path.win32Relative") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.path.win32RelativeHelper());
          return;
        }
        if (e.fn === "path.win32ToNamespacedPath") {
          this.walkExpr(e.args[0]!);
          code.call(this.path.win32ToNamespacedPathHelper());
          return;
        }
        // ── end INC-26 P2 ──────────────────────────────────────────────
        // ── INC-26 pass P3 — the process tail (brief-p3-v2.md ffbf2fdf/
        // 371; design-host-v7.txt cccf7d6e §2.7/§3.2/§4.3/§9 P3;
        // DECISIONS.md P3-J1..J4, CP1 delta D-1/D-2/D-3). Host-fact reads,
        // kill/killNum (D4's own errno enumeration), cpuPrevValidate,
        // activeResources (timers.ts's REFFED counts, no host), stdin's
        // two keys, the warning surface, and Joe's five widened #138
        // keys. 880 -> 891.
        if (
          e.fn === "process.arch" ||
          e.fn === "process.execPath" ||
          e.fn === "process.versionsNode" ||
          e.fn === "process.versionsOpenssl"
        ) {
          const kind =
            e.fn === "process.arch"
              ? HOST_STR_KIND_ARCH
              : e.fn === "process.execPath"
                ? HOST_STR_KIND_EXEC_PATH
                : e.fn === "process.versionsNode"
                  ? HOST_STR_KIND_VERSIONS_NODE
                  : HOST_STR_KIND_VERSIONS_OPENSSL;
          code.i32Const(kind);
          code.i32Const(0); // index is ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "process.pid" || e.fn === "process.getuid" || e.fn === "process.getgid") {
          const kind = e.fn === "process.pid" ? HOST_NUM_KIND_PID : e.fn === "process.getuid" ? HOST_NUM_KIND_UID : HOST_NUM_KIND_GID;
          code.i32Const(kind);
          code.i32Const(0); // arg ignored for these kinds
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "undef.fieldAbsent") {
          if (!this.undefMarksLive) {
            code.i32Const(0); // no value can lack a key: the plain answer
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.fieldAbsentHelper());
          return;
        }
        if (e.fn === "process.isTTY") {
          code.i32Const(HOST_NUM_KIND_IS_TTY);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          code.f64Const(0);
          code.f64Ne();
          // GH #88: Node's non-TTY stream has no isTTY property — the read
          // is `undefined`, the bool slot's undefined (2) under Unit U
          // (SEMANTICS.md S119): 1 stays 1, 0 becomes 2.
          if (this.undefSlots) {
            code.i32Const(1);
            code.i32Xor();
            code.i32Const(1);
            code.i32Add();
          }
          return;
        }
        if (e.fn === "process.columns") {
          // R-2/envGet's own precedent: the result is the module's
          // interned `number | undefined` union. -1 is the host's "no
          // width" sentinel (abi.ts §2.3).
          const unionId = e.type.kind === "union" ? e.type.unionId : null;
          if (unionId === null) {
            this.refuse("libCall:process.columns:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const undefTag = this.undefinedArmTag(unionId);
          // R-A (INC-26 P4, cp1-plan-p4.txt §4): the aliased IR F64 —
          // module.ts's own `F64` (the WASM ValType) shadows the IMPORTED
          // `ir/nodes.js` one at this call site, and `unionArmTag` expects
          // the IR type. P3 sidestepped the collision with an inline
          // `{ kind: "f64" }` literal (identical value, annotation-only
          // difference from the real IR_F64 const); this pass names the
          // alias explicitly instead.
          const f64Tag = this.unionArmTag(unionId, IR_F64);
          if (undefTag < 0 || f64Tag < 0) {
            this.refuse("libCall:process.columns:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const f64St = this.unionArmStruct(unionId, f64Tag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (f64St === null || unionVal === null) {
            code.unreachable();
            return;
          }
          code.i32Const(HOST_NUM_KIND_COLUMNS);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          const tmp = this.acquireScratch(F64);
          code.localSet(tmp);
          code.localGet(tmp);
          code.f64Const(-1);
          code.f64Eq();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(f64Tag);
          code.localGet(tmp);
          code.structNew(f64St);
          this.close();
          this.releaseScratch(F64, tmp);
          return;
        }
        if (
          e.fn === "process.uptime" ||
          e.fn === "process.availableMemory" ||
          e.fn === "process.constrainedMemory" ||
          e.fn === "process.cpuUser" ||
          e.fn === "process.cpuSystem" ||
          e.fn === "process.threadCpuUser" ||
          e.fn === "process.threadCpuSystem"
        ) {
          const kind =
            e.fn === "process.uptime"
              ? HOST_NUM_KIND_UPTIME
              : e.fn === "process.availableMemory"
                ? HOST_NUM_KIND_AVAILABLE_MEMORY
                : e.fn === "process.constrainedMemory"
                  ? HOST_NUM_KIND_CONSTRAINED_MEMORY
                  : e.fn === "process.cpuUser"
                    ? HOST_NUM_KIND_CPU_USER
                    : e.fn === "process.cpuSystem"
                      ? HOST_NUM_KIND_CPU_SYSTEM
                      : e.fn === "process.threadCpuUser"
                        ? HOST_NUM_KIND_THREAD_CPU_USER
                        : HOST_NUM_KIND_THREAD_CPU_SYSTEM;
          code.i32Const(kind);
          code.i32Const(0); // arg ignored for these kinds
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (
          e.fn === "process.cpuUserDiff" ||
          e.fn === "process.cpuSystemDiff" ||
          e.fn === "process.threadCpuUserDiff" ||
          e.fn === "process.threadCpuSystemDiff"
        ) {
          // IN-MODULE subtraction (design §3.2): only the raw counters
          // cross the ABI; `fresh - prev` mirrors scr_lib.c's own
          // scr_cpu_user_diff etc. exactly.
          const kind =
            e.fn === "process.cpuUserDiff"
              ? HOST_NUM_KIND_CPU_USER
              : e.fn === "process.cpuSystemDiff"
                ? HOST_NUM_KIND_CPU_SYSTEM
                : e.fn === "process.threadCpuUserDiff"
                  ? HOST_NUM_KIND_THREAD_CPU_USER
                  : HOST_NUM_KIND_THREAD_CPU_SYSTEM;
          code.i32Const(kind);
          code.i32Const(0);
          code.call(this.hostNumFuncOrThrow());
          this.walkExpr(e.args[0]!);
          code.f64Sub();
          return;
        }
        if (e.fn === "process.rusage") {
          code.i32Const(HOST_NUM_KIND_RUSAGE);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "process.cpuPrevValidate") {
          // Pure validation, VOID result (design §3.2): user checked
          // BEFORE system (scr_cpu_prev_check_field's own two-call
          // order, scr_lib.c:1184-1196), RangeError ERR_INVALID_ARG_VALUE
          // "The property 'prevValue.<name>' is invalid. Received <n>"
          // for a non-finite or negative value (NaN/negative/+Infinity
          // all fail the SAME two-comparison test the C uses).
          const user = this.acquireScratch(F64);
          const system = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(user);
          this.walkExpr(e.args[1]!);
          code.localSet(system);
          this.emitCpuPrevFieldCheck(code, user, "user");
          this.emitCpuPrevFieldCheck(code, system, "system");
          this.releaseScratch(F64, system);
          this.releaseScratch(F64, user);
          return;
        }
        if (e.fn === "process.activeResources") {
          const arrType = arrayOf(STRING) as IrType & { kind: "array" };
          const vecInfo = this.vecInfoFor(arrType, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const counters = this.timers.reffedCounters();
          const TIMEOUT_N = this.acquireScratch(I32);
          const IMMEDIATE_N = this.acquireScratch(I32);
          // heap.reffed (armed, ref'd, off the currently-firing one) PLUS
          // the firing entry IF it is currently firing, was ref'd, and
          // has not been cleared from inside its own callback (R-3(b),
          // timers.ts's own reffedCounters() doc comment on why firingId
          // must gate the other two, which are otherwise stale).
          code.globalGet(counters.firingIdG);
          code.f64Const(0);
          code.f64Ne();
          code.globalGet(counters.firingReffedG);
          code.i32And();
          code.globalGet(counters.firingClearedG);
          code.i32Eqz();
          code.i32And();
          code.globalGet(counters.timeoutReffedG);
          code.i32Add();
          code.localSet(TIMEOUT_N);
          code.globalGet(counters.immediateReffedG);
          code.localSet(IMMEDIATE_N);
          const vecRefT = this.vecs.vecRef(vecInfo);
          const VEC = this.acquireScratch(vecRefT);
          code.f64Const(0);
          code.call(this.vecs.newLen(vecInfo));
          code.localSet(VEC);
          // Node groups BY KIND — every Timeout, then every Immediate,
          // regardless of arming order (rev-26 CP1 ruling (b),
          // rev-activeres-order.out f7036bd0 — measured, not guessed;
          // matches scr_active_resources's own two-loop shape,
          // scr_async.c:614-621).
          code.block();
          code.loop();
          code.localGet(TIMEOUT_N);
          code.i32Eqz();
          code.brIf(1);
          code.localGet(VEC);
          this.pushStrLit("Timeout");
          code.call(this.vecs.pushOne(vecInfo));
          code.localGet(TIMEOUT_N);
          code.i32Const(1);
          code.i32Sub();
          code.localSet(TIMEOUT_N);
          code.br(0);
          code.end();
          code.end();
          code.block();
          code.loop();
          code.localGet(IMMEDIATE_N);
          code.i32Eqz();
          code.brIf(1);
          code.localGet(VEC);
          this.pushStrLit("Immediate");
          code.call(this.vecs.pushOne(vecInfo));
          code.localGet(IMMEDIATE_N);
          code.i32Const(1);
          code.i32Sub();
          code.localSet(IMMEDIATE_N);
          code.br(0);
          code.end();
          code.end();
          code.localGet(VEC);
          this.releaseScratch(vecRefT, VEC);
          this.releaseScratch(I32, IMMEDIATE_N);
          this.releaseScratch(I32, TIMEOUT_N);
          return;
        }
        if (e.fn === "process.stdinDestroy") {
          // A no-op (design §3.2) — Node's stdin.destroy() on the
          // piped/non-TTY stream this tier always presents has nothing
          // observable to do.
          return;
        }
        if (e.fn === "process.stdinSetRawMode") {
          // Gated on isTTY(0) (design §3.2/§11): under a non-TTY stdin
          // (every corpus/differential run) the property is ABSENT on
          // Node's own Socket-shaped stdin (R-11, measured), so the tier
          // produces the exact TypeError text FROM THE GATE, with no
          // `.code`. The bool argument is only meaningful on the TTY arm.
          this.walkExpr(e.args[0]!);
          code.drop();
          code.i32Const(HOST_NUM_KIND_IS_TTY);
          code.i32Const(0);
          code.call(this.hostNumFuncOrThrow());
          code.f64Const(0);
          code.f64Eq();
          this.openIf();
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => this.pushStrLitInto(c, "process.stdin.setRawMode is not a function"),
            null,
          );
          this.emitUnwind();
          this.close();
          // TTY arm (A-3/D-P3-7): unreachable by design (§11 serves
          // isTTY false for fds 0/1/2) — the module cannot change
          // termios, so it TRAPS with a named stderr line rather than
          // silently no-opping (rule 1's loudness contract).
          this.pushStrLit("process.stdinSetRawMode: no TTY control in this tier\n");
          {
            const helpers = this.ensureHelpers();
            code.call(helpers.stage);
            code.i32Const(FD_STDERR);
            code.call(helpers.flush);
          }
          code.unreachable();
          return;
        }
        if (e.fn === "process.kill" || e.fn === "process.killNum") {
          const PID = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(PID);
          this.emitKillPidCheck(code, PID);
          const SIG = this.acquireScratch(I32);
          if (e.fn === "process.kill") {
            // The string arm: D-2's falsy-then-lookup, entirely inside
            // killSignalByNameHelper (Node's own `sig = sig || 'SIGTERM'`
            // BEFORE the table — an empty string sends SIGTERM, never
            // "Unknown signal: "). Unknown -> TypeError ERR_UNKNOWN_SIGNAL
            // BEFORE any host call (B-2/R-7).
            const NAMELOCAL = this.acquireScratch(this.strRef);
            this.walkExpr(e.args[1]!);
            code.localSet(NAMELOCAL);
            code.localGet(NAMELOCAL);
            code.call(this.proc.killSignalByNameHelper());
            const RESOLVED = this.acquireScratch(F64);
            code.localSet(RESOLVED);
            code.localGet(RESOLVED);
            code.f64Const(-1);
            code.f64Eq();
            this.openIf();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                this.pushStrLitInto(c, "Unknown signal: ");
                c.localGet(NAMELOCAL);
                c.call(this.concatHelper());
              },
              "ERR_UNKNOWN_SIGNAL",
            );
            this.emitUnwind();
            this.close();
            code.localGet(RESOLVED);
            code.call(this.toInt32Helper());
            code.localSet(SIG);
            this.releaseScratch(F64, RESOLVED);
            this.releaseScratch(this.strRef, NAMELOCAL);
          } else {
            // killNum (B-2, independently re-measured CP1 §0
            // killgate.mjs): the gate is Node's INT32 ROUND-TRIP
            // `sig === (sig|0)`, NOT Number.isInteger (M-17's own
            // target). Inside int32: pass RAW. Outside: NaN (the only
            // FALSY non-int32 number) resolves to SIGTERM(15); every
            // OTHER value throws "Unknown signal: <the tier's own
            // Number->string>". THERE IS NO THIRD ARM (delta-3e E-5,
            // rev-26 F-2): a value reaching this point already failed
            // the int32 round-trip, so it can NEVER be an integer in
            // [1,31] — every such value round-trips through ToInt32 by
            // construction and would already have taken the RAW branch
            // above. A "is it an in-range integer after all" check here
            // is unreachable dead code that encodes a false model (that
            // a non-int32 number could equal a table value); deleted,
            // not built. The only two outcomes past the int32 test are
            // NaN -> SIGTERM and everything else -> the TypeError.
            const RAWSIG = this.acquireScratch(F64);
            this.walkExpr(e.args[1]!);
            code.localSet(RAWSIG);
            const SIGI32 = this.acquireScratch(I32);
            code.localGet(RAWSIG);
            code.call(this.toInt32Helper());
            code.localSet(SIGI32);
            code.localGet(RAWSIG);
            code.localGet(SIGI32);
            code.f64ConvertI32S();
            code.f64Eq();
            this.openIfResult(I32);
            code.localGet(SIGI32);
            code.else_();
            code.localGet(RAWSIG);
            code.localGet(RAWSIG);
            code.f64Ne(); // true iff RAWSIG is NaN (self-inequality)
            this.openIfResult(I32);
            code.i32Const(15); // SIGTERM
            code.else_();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                this.pushStrLitInto(c, "Unknown signal: ");
                c.localGet(RAWSIG);
                c.call(this.f64ToStrHelper());
                c.call(this.concatHelper());
              },
              "ERR_UNKNOWN_SIGNAL",
            );
            this.emitUnwind();
            code.i32Const(0); // unreachable after unwind; keeps the if typed
            this.close();
            this.close();
            code.localSet(SIG);
            this.releaseScratch(I32, SIGI32);
            this.releaseScratch(F64, RAWSIG);
          }
          const PIDI32 = this.acquireScratch(I32);
          code.localGet(PID);
          code.call(this.toInt32Helper());
          code.localSet(PIDI32);
          code.localGet(PIDI32);
          code.localGet(SIG);
          code.call(this.killFuncOrThrow());
          this.emitKillResultRender(code);
          this.releaseScratch(I32, SIG);
          this.releaseScratch(I32, PIDI32);
          this.releaseScratch(F64, PID);
          return;
        }
        if (e.fn === "process.chdir") {
          // THE FIRST PATH is the cwd BEFORE the call (design §0.5 W5),
          // read DIRECTLY via readHostStr — never through path.ts's
          // cwdSnapshotHelper, which may be stale/absent.
          const BEFORE = this.acquireScratch(this.strRef);
          code.i32Const(HOST_STR_KIND_CWD);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          code.localSet(BEFORE);
          const DIR = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(DIR);
          code.localGet(DIR);
          code.call(this.stageStrUtf16Helper());
          const LEN = this.acquireScratch(I32);
          code.localSet(LEN);
          code.globalGet(this.cursorGlobal); // ptr — the cursor is 0 by
          // construction at every libCall dispatch (M-17's own invariant)
          code.localGet(LEN);
          code.call(this.chdirFuncOrThrow());
          const STATUS = this.acquireScratch(I32);
          code.localSet(STATUS);
          code.localGet(STATUS);
          code.i32Const(0);
          code.i32Ne();
          this.openIf();
          this.emitChdirErrorRender(code, STATUS, BEFORE, DIR);
          this.close();
          // Success: process.cwd() reads fresh (no cache of its own), but
          // path.ts's memo MUST be invalidated (§0.5's own text) or
          // path.resolve() answers the OLD directory.
          this.path.invalidateCwdSnapshot(code);
          this.releaseScratch(I32, STATUS);
          this.releaseScratch(I32, LEN);
          this.releaseScratch(this.strRef, DIR);
          this.releaseScratch(this.strRef, BEFORE);
          return;
        }
        if (e.fn === "process.umaskRead") {
          // board #142: the 0-ary READ form, now its OWN IrLibFn — always
          // isRead=1, mask ignored. No collision possible: this arm is
          // reached ONLY by an actual 0-ary `process.umask()` call; an
          // explicit `process.umask(-1)` lowers to the SET arm below and
          // reaches its own RangeError, matching Node exactly.
          code.i32Const(1); // isRead
          code.i32Const(0); // mask ignored
          code.call(this.umaskFuncOrThrow());
          code.f64ConvertI32S();
          return;
        }
        if (e.fn === "process.umask") {
          // board #142: the SET form ONLY — the -1 read-sentinel branch
          // is GONE (it lived here through P3; process.umaskRead above is
          // its replacement). A user-written `process.umask(-1)` now
          // reaches Node's own ERR_OUT_OF_RANGE below, on every lane.
          const MASK = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(MASK);
          // Node's own check ORDER (measured): INTEGER FIRST, RANGE
          // SECOND — a non-integer mask throws even when ALSO out of
          // range.
          code.localGet(MASK);
          code.localGet(MASK);
          code.f64Trunc();
          code.f64Eq();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "mask" is out of range. It must be an integer. Received ');
              c.localGet(MASK);
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(MASK);
          code.f64Const(0);
          code.f64Ge();
          code.localGet(MASK);
          code.f64Const(4294967295);
          code.f64Le();
          code.i32And();
          code.i32Eqz();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "mask" is out of range. It must be >= 0 && <= 4294967295. Received ');
              c.localGet(MASK);
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.i32Const(0); // isRead=0, SET mask
          code.localGet(MASK);
          code.i32TruncF64U();
          code.call(this.umaskFuncOrThrow());
          code.f64ConvertI32S();
          this.releaseScratch(F64, MASK);
          return;
        }
        if (e.fn === "process.setExitCode") {
          // The lowering validated the code (validateInteger); the held
          // value is its ToInt32, the exit status the host truncates.
          const g = this.exitCodeGlobals();
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.globalSet(g.val);
          code.i32Const(1);
          code.globalSet(g.set);
          return;
        }
        if (e.fn === "process.clearExitCode") {
          code.i32Const(0);
          code.globalSet(this.exitCodeGlobals().set);
          return;
        }
        if (e.fn === "process.exitCodeOr0") {
          if (!this.usesExitCode) {
            code.f64Const(0);
            return;
          }
          const g = this.exitCodeGlobals();
          code.globalGet(g.set);
          this.openIfResult(F64);
          code.globalGet(g.val);
          code.f64ConvertI32S();
          code.else_();
          code.f64Const(0);
          this.close();
          return;
        }
        if (e.fn === "process.exiting") {
          // W3: the SAME flag exitDrainHelper sets at its own top on ALL
          // THREE reported exit paths (design §4.3) — zero new host.
          code.globalGet(this.proc.exitingFlagGlobal());
          return;
        }
        if (e.fn === "process.stderrWriteBytes") {
          // W1: stdoutWriteBytes's own MIRROR, FD_STDERR substituted.
          this.walkExpr(e.args[0]!);
          code.call(this.stageBytesHelper());
          code.i32Const(FD_STDERR);
          code.call(this.ensureHelpers().flush);
          code.i32Const(1); // Node's constant backpressure answer
          return;
        }
        if (e.fn === "process.offRejectionHandled") {
          // W2: offUnhandledRejectionRemove's own MIRROR (process.ts),
          // scoped to the rejectionHandled list.
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offRejectionHandledRemove());
          return;
        }
        if (e.fn === "process.onWarning") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.onWarningAppend());
          return;
        }
        if (e.fn === "process.offWarning") {
          this.walkExpr(e.args[0]!);
          code.call(this.proc.offWarningRemove());
          return;
        }
        if (e.fn === "process.emitWarning") {
          this.emitProcessEmitWarning(code, e.args[0]!);
          return;
        }
        // ── INC-26 pass P4 — the fs core (brief-p4-v2.md eac927bd/304;
        // design-host-v7.txt cccf7d6e §2.6/§6.1-§6.4/§9 P4). 13 fs.* keys +
        // os.tmpdir/os.homedir. Every arm below calls into fs.ts's own
        // FsBuilder wrapper (a standalone %w.fs.* function) and, unless the
        // key is PROBE-shaped (existsSync), follows it with
        // `emitPendingCheck()` — EXACTLY `json.parse()`'s own existing
        // call-site shape (the wrapper writes the pending cell on failure
        // and returns a placeholder; it never unwinds itself). 891 -> 908.
        if (e.fn === "os.tmpdir" || e.fn === "os.homedir") {
          const kind = e.fn === "os.tmpdir" ? HOST_STR_KIND_OS_TMPDIR : HOST_STR_KIND_OS_HOMEDIR;
          code.i32Const(kind);
          code.i32Const(0); // index is ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        // ── INC-26 P6 (the fs argument-validation ladders, CHECKPOINT-1:
        // fs.toUnixTimestamp + fs.existsChk only — fs-ladders.ts's own
        // builder, PathBuilder's shape). Both arms are STANDALONE
        // functions that never call `emitUnwind()` themselves (fs.ts's
        // own documented contract): `emitPendingCheck()` right after the
        // call is what actually propagates a throw. ──────────────────
        if (e.fn === "fs.toUnixTimestamp") {
          this.walkExpr(e.args[0]!);
          code.call(this.fsl.toUnixTimestamp());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.existsChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fsl.existsChk());
          this.emitPendingCheck();
          return;
        }
        // ── end INC-26 P6 CHECKPOINT-1; CHECKPOINT-2: the remaining ten
        // keys, in the C's transcription order per the CP1 plan. SEVEN of
        // these ten (every VOID-declared key: validate.ts:714-725 marks
        // mkdtempChk/readFileChk/opendirChk/watchFileChk/streamOptsChk/
        // readChk/lchmodChk VOID, but their OWN lowering passes `resultT`
        // — the call SITE's inferred type — as the libCall node's `.type`,
        // and the generic expression-statement wrapper unconditionally
        // drops ONE value after evaluating any expression for effect
        // (JS's own "every expression statement produces `undefined`"
        // rule) — exactly the C lane's `(scr_fs_..._chk(...), 0)` comma-
        // expression tail (emit-exprs.ts), ported: `code.call(...)`
        // alone leaves NOTHING (my fs-ladders.ts arms are TRUE void
        // internally), so this pushes the `undefined` singleton AFTER
        // the call and BEFORE `emitPendingCheck()` — safe on the
        // exception path too, since both `emitUnwind()`'s `br` and its
        // `return_()` truncate the operand stack to the target's own
        // declared type regardless of what sits above it (measured:
        // "not enough arguments on the stack for drop" without this,
        // isolated to exactly these seven keys). ────────────────────────
        if (e.fn === "fs.mkdtempChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.mkdtempChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdtempSyncChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.mkdtempSyncChk());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readFileChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.fsl.readFileChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.opendirChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.opendirChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.watchFileChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.watchFileChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.streamOptsChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fsl.streamOptsChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          this.walkExpr(e.args[4]!);
          this.walkExpr(e.args[5]!);
          code.call(this.fsl.readChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lchmodChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.fsl.lchmodChk());
          code.globalGet(this.dyn.undefinedGlobal());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lchmodSyncChk") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fsl.lchmodSyncChk());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fsp.lchmodChk") {
          // *** D3: LINUX ARM ONLY *** — scr_fsp_lchmod_chk, :537: rejects
          // ERR_METHOD_NOT_IMPLEMENTED unconditionally, before any
          // validation of either argument (both are still WALKED, for
          // JS's own argument-evaluation-order side effects, then
          // dropped — the C's own `(void)path; (void)mode;`). Built HERE
          // (not fs-ladders.ts): emitFspSettled needs `this.fn`'s own
          // scratch-local pool, correctly bound only while walking the
          // ACTUAL enclosing function, exactly P5's own fsp twins'
          // reason for living beside their dispatch cases too. The ONE
          // new renderer this pass needs (genuinely absent per §0.5/
          // R-13): an Error (not TypeError) with the code set, into the
          // cell WITHOUT unwinding — emitFspSettled's own outer check
          // does the settle-vs-unwind branching.
          this.walkExpr(e.args[0]!);
          code.drop();
          this.walkExpr(e.args[1]!);
          code.drop();
          this.emitFspSettled(code, null, () => {
            this.emitSetCellError(
              code,
              "%Error",
              "Error",
              (cc) => this.pushStrLitInto(cc, "The lchmod() method is not implemented"),
              "ERR_METHOD_NOT_IMPLEMENTED",
            );
          });
          return;
        }
        // ── end INC-26 P6 CHECKPOINT-2 ────────────────────────────────
        if (e.fn === "fs.existsSync") {
          // PROBE-SHAPED (design §6.2): NEVER builds an error on any
          // answer. The helper's own result IS the boolean.
          this.walkExpr(e.args[0]!);
          code.call(this.fs.existsSyncHelper());
          return;
        }
        if (e.fn === "fs.readFileSync") {
          // args[1] is the (always-"utf8") encoding — evaluated for
          // JS-exact side-effect order, ignored by the runtime (emit-
          // exprs.ts's own native-lane precedent, verbatim: "args[1] is
          // the (always-'utf8') encoding: evaluated for JS-exact
          // side-effect order, ignored by the runtime").
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          this.walkExpr(e.args[1]!);
          code.drop();
          code.localGet(PATH);
          code.call(this.fs.readFileSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.mkdtempSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdtempSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readdirSync") {
          // op 2's RAW JSON string, parsed here (never inside fs.ts —
          // A-9's own rule: the parser is FORBID, used as-is, and the
          // dyn/vec integration is an EMITTER-level concern, matching
          // every other dyn-array walk in this file) into a `string[]`
          // vec Node's own key order preserves (JSON arrays are ordered).
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readdirSyncRawHelper());
          this.emitPendingCheck();
          const RAWJSON = this.acquireScratch(this.strRef);
          code.localSet(RAWJSON);
          code.localGet(RAWJSON);
          code.call(this.json.parse());
          this.emitPendingCheck();
          const dynRefT = this.dyn.dynRef();
          const ARR = this.acquireScratch(dynRefT);
          code.localSet(ARR);
          this.dyn.arrPayload(code, (c) => c.localGet(ARR));
          const arrRefT = this.dyn.arrRef();
          const DVEC = this.acquireScratch(arrRefT);
          code.localSet(DVEC);
          this.dyn.arrLen(code, (c) => c.localGet(DVEC));
          const N = this.acquireScratch(I32);
          code.localSet(N);
          const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
          const stringVecInfo = this.vecInfoFor(stringVecKey, undefined)!;
          const stringVecRefT = this.vecs.vecRef(stringVecInfo);
          code.localGet(N);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(stringVecInfo));
          const RESULTVEC = this.acquireScratch(stringVecRefT);
          code.localSet(RESULTVEC);
          const I_ = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I_);
          code.block();
          code.loop();
          code.localGet(I_);
          code.localGet(N);
          code.i32GeU();
          code.brIf(1);
          this.dyn.arrOwn(code, (c) => c.localGet(DVEC), (c) => c.localGet(I_), "built");
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          const ELEM = this.acquireScratch(this.strRef);
          code.localSet(ELEM);
          code.localGet(RESULTVEC);
          code.localGet(I_);
          code.f64ConvertI32S();
          code.localGet(ELEM);
          code.call(this.vecs.set(stringVecInfo));
          this.releaseScratch(this.strRef, ELEM);
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(RESULTVEC);
          this.releaseScratch(I32, I_);
          this.releaseScratch(stringVecRefT, RESULTVEC);
          this.releaseScratch(I32, N);
          this.releaseScratch(arrRefT, DVEC);
          this.releaseScratch(dynRefT, ARR);
          this.releaseScratch(this.strRef, RAWJSON);
          return;
        }
        if (e.fn === "fs.writeFileSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.writeFileSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.appendFileSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.appendFileSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdirSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirRecursiveSync") {
          // K-3/S073's second sentence: Node's own first-created-path
          // return is FENCED to statement position — VOID here, by the
          // frontend's own lowering (ir/nodes.ts:3907's comment), not a
          // choice this arm makes.
          this.walkExpr(e.args[0]!);
          code.call(this.fs.mkdirRecursiveSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmdirSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.rmdirSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.unlinkSync") {
          // S-1 (D10-shaped): BUILT here, reached by no P4 program — its
          // forced-host row is mandatory (§9 P4's own text).
          this.walkExpr(e.args[0]!);
          code.call(this.fs.unlinkSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.rmSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmOptsSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.fs.rmOptsSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.accessSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.accessCheckedHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        // ── INC-26 pass P5 — the fs tail + the fsp twins + the os tail +
        // the stats surface (brief-p5-v3.md a8dc6daa/303; CP1 delta
        // 29286fa4 + cp1b f7f2f8d1; design-host-v7.txt cccf7d6e §2.6/
        // §3.3-§3.6/§6.2-§6.6/§9 P5). 908 -> 920.
        // ── INC-28 U1 — child_process's synchronous surface (childproc.ts,
        // abi.ts cpCall). Every cp.* arm can throw (Node's own argument
        // validation), so each is followed by the pending check.
        if (e.fn === "cp.spawnSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.f64Const(0);
          this.pushStrLitInto(code, "");
          code.i32Const(0);
          code.i32Const(0);
          code.i32Const(0);
          code.call(this.cp.spawnSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawnSyncOpts") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          for (const k of [4, 5, 6]) {
            this.walkExpr(e.args[k]!);
            code.i32TruncF64S();
          }
          code.call(this.cp.spawnSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawnSyncStdioStr") {
          for (const k of [0, 1, 2, 3, 4]) this.walkExpr(e.args[k]!);
          code.call(this.cp.spawnSyncStdioStrHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execSync") {
          // (cmd, argv, shell, input, hasInput, cwd, hasEnv, envPairs,
          // timeout, stdoutMode, stderrMode) — validate.ts's row.
          for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8]) this.walkExpr(e.args[k]!);
          this.walkExpr(e.args[9]!);
          code.i32TruncF64S();
          this.walkExpr(e.args[10]!);
          code.i32TruncF64S();
          code.call(this.cp.execSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execCapture") {
          // (cmd, argv, cwd, hasEnv, envPairs, timeout).
          for (const k of [0, 1, 2, 3, 4, 5]) this.walkExpr(e.args[k]!);
          code.call(this.cp.execCaptureHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.execFileRun") {
          // (cmd, argv, cwd, hasEnv, envPairs, timeout, killName, killNum,
          // raw) — lower-child-options.ts builds the rejection.
          for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8]) this.walkExpr(e.args[k]!);
          code.call(this.cp.execFileRunHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "spawnRes.errName") {
          this.walkExpr(e.args[0]!);
          code.call(this.cp.errNameHelper());
          return;
        }
        if (e.fn === "spawnRes.errno") {
          // Node's (negative, libuv) errno for the result's code: a
          // CP_CODES index names it (the host OS's number, S118); a code
          // outside the table carries -(256 + n) for host errno -n.
          const R = this.acquireScratch(I32);
          const N = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.structGet(this.cp.spawnResType(), SR_ERR_CODE);
          code.localSet(R);
          code.i32Const(0);
          code.localSet(N);
          code.localGet(R);
          code.i32Const(0);
          code.i32LtS();
          code.ifVoid();
          code.localGet(R);
          code.i32Const(256);
          code.i32Add();
          code.localSet(N);
          code.end();
          CP_CODES.forEach((name, i) => {
            code.localGet(R);
            code.i32Const(i + 1);
            code.i32Eq();
            code.ifVoid();
            code.i32Const(errnoIndex(name));
            code.call(this.os.errnoNumHelper());
            code.localSet(N);
            code.end();
          });
          code.localGet(N);
          code.f64ConvertI32S();
          this.releaseScratch(I32, N);
          this.releaseScratch(I32, R);
          return;
        }
        if (e.fn === "spawnRes.stdout" || e.fn === "spawnRes.stderr") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.cp.spawnResType(), e.fn === "spawnRes.stdout" ? SR_STDOUT : SR_STDERR);
          return;
        }
        if (e.fn === "spawnRes.status" || e.fn === "spawnRes.signal" || e.fn === "spawnRes.error") {
          // The result is the call site's interned union (validate.ts):
          // `number | null`, `string | null` (the signal's name) or
          // `Error | undefined` (a FRESH error per read, S085) — built
          // here, process.envGet's union-wrap shape.
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyKind = e.fn === "spawnRes.error" ? "undefinedT" : "nullT";
          const valueKind = e.fn === "spawnRes.status" ? "f64" : e.fn === "spawnRes.signal" ? "string" : "object";
          const emptyTag = def.arms.findIndex((a) => a.kind === emptyKind);
          const valueTag = def.arms.findIndex((a) => a.kind === valueKind);
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const resT = this.cp.spawnResType();
          const R = this.acquireScratch(this.cp.spawnResRef());
          this.walkExpr(e.args[0]!);
          code.localSet(R);
          code.localGet(R);
          code.structGet(resT, e.fn === "spawnRes.status" ? SR_HAS_STATUS : e.fn === "spawnRes.signal" ? SR_SIGNAL : SR_ERR_CODE);
          code.i32Eqz();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(emptyTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(R);
          if (e.fn === "spawnRes.status") {
            code.structGet(resT, SR_STATUS);
          } else if (e.fn === "spawnRes.signal") {
            code.structGet(resT, SR_SIGNAL);
            code.call(this.cp.signalNameHelper());
          } else {
            code.call(this.cp.errorHelper());
          }
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.cp.spawnResRef(), R);
          return;
        }
        // ── INC-28 U3 — node:string_decoder's pure steps (strdec.ts): the
        // front end's interned %strdec helpers thread the packed state.
        if (e.fn === "strdec.write" || e.fn === "strdec.next") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(e.fn === "strdec.write" ? this.strdec.writeHelper() : this.strdec.nextHelper());
          return;
        }
        if (e.fn === "strdec.end") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.strdec.endHelper());
          return;
        }
        // ── INC-28 U2 — spawn's asynchronous surface (childasync.ts; abi.ts
        // cpCall ops 5-8, evPoll). spawn validates and can throw (Node's
        // own argument checks, and the spawn failures Node throws at once),
        // so it is followed by the pending check.
        if (e.fn === "cp.spawnOptsRt") {
          // cp.spawnOpts over RUN-TIME modes, each 0 (ignore), 1 (inherit)
          // or 2 (fd): the front end's option-value reader
          // (lower-child-options.ts) fences "pipe", so none of the
          // static pipe checks below apply.
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          for (const k of [2, 3, 4, 5, 6]) {
            this.walkExpr(e.args[k]!);
            code.call(this.toInt32Helper());
          }
          for (const k of [7, 8, 9, 10]) this.walkExpr(e.args[k]!);
          code.call(this.cpa.spawnHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "cp.spawn" || e.fn === "cp.spawnOpts") {
          const opts = e.fn === "cp.spawnOpts";
          const modes = opts ? [e.args[2]!, e.args[3]!, e.args[4]!] : [];
          for (const m of modes) {
            if (m.kind !== "numLit") {
              this.refuse("libCall:cp.spawnOpts:mode-shape", e.loc);
              code.unreachable();
              return;
            }
          }
          const mv = modes.map((m) => (m.kind === "numLit" ? m.value : -1));
          // Inherited and fd outputs are routed by the host (abi.ts: SPAWN's
          // modes, evPoll's kinds 2 and 3); INC-28 U3: a piped output slot
          // is child.stdout / child.stderr's stream (evPoll's kinds 4 and 5).
          // The front end fences a piped stdin.
          if (mv[0] === 3 || (mv.includes(3) && !this.pipeModule)) {
            this.refuse("libCall:cp.spawnOpts:pipe", e.loc);
            code.unreachable();
            return;
          }
          // A piped output beside an inherited or fd output: the host would
          // have to hold the exit for the captured stream, which reorders it
          // against the piped stream's events (Node emits 'exit' when the
          // child is reaped) — refused by name; no corpus program needs it.
          if ((mv[1] === 3 && mv[2] !== 3 && mv[2] !== 0) || (mv[2] === 3 && mv[1] !== 3 && mv[1] !== 0)) {
            this.refuse("libCall:cp.spawnOpts:pipeMixed", e.loc);
            code.unreachable();
            return;
          }
          const vecT = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, e.loc);
          if (vecT === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          if (opts) {
            for (const v of mv) code.i32Const(v);
            this.walkExpr(e.args[5]!);
            code.call(this.toInt32Helper());
            this.walkExpr(e.args[6]!);
            code.call(this.toInt32Helper());
            this.walkExpr(e.args[7]!);
            this.walkExpr(e.args[8]!);
            this.walkExpr(e.args[9]!);
            this.walkExpr(e.args[10]!);
          } else {
            for (let k = 0; k < 7; k++) code.i32Const(0);
            code.refNull(vecT.struct);
            this.pushStrLitInto(code, "");
          }
          code.call(this.cpa.spawnHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "child.onExit") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:child.onExit:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.exitAdapterFor(cbType, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          code.call(this.cpa.addExitHelper());
          return;
        }
        if (e.fn === "child.unref") {
          // INC-28 U3: Node unrefs only the process handle — a piped stream
          // keeps the loop alive while it reads and stops holding it when it
          // pauses, which this tier does not model; a module that pipes a
          // child's output refuses unref by name.
          if (this.pipeModule) {
            this.refuse("libCall:child.unref:pipe", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(this.cpa.unrefHelper());
          return;
        }
        // ── INC-28 U3 — child output streams (childasync.ts). child.stdout /
        // child.stderr build the call site's `Readable | null` union: the
        // stream for a piped slot, null otherwise (Node's own answer for
        // "ignore", "inherit" and fd slots).
        if (e.fn === "child.stdout" || e.fn === "child.stderr") {
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyTag = def.arms.findIndex((a) => a.kind === "nullT");
          const valueTag = def.arms.findIndex((a) => a.kind === "childStream");
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const ST = this.acquireScratch(this.cpa.streamRef());
          this.walkExpr(e.args[0]!);
          code.structGet(this.cpa.childType(), e.fn === "child.stdout" ? CH_OUT : CH_ERR);
          code.localTee(ST);
          code.refIsNull();
          this.openIfResult(unionVal);
          code.globalGet(this.unions.unitGlobal(emptyTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(ST);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.cpa.streamRef(), ST);
          return;
        }
        if (e.fn === "stream.onData" || e.fn === "stream.onEnd") {
          const data = e.fn === "stream.onData";
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.streamAdapterFor(cbType, data, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          this.walkExpr(e.args[2]!);
          code.call(data ? this.cpa.onDataHelper() : this.cpa.onEndHelper());
          return;
        }
        if (e.fn === "child.onError") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func") {
            this.refuse("libCall:child.onError:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          if (cbType.rest === true) {
            this.refuse(cbType.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest", e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.errorAdapterFor(cbType, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[1]!);
          code.structNew(adapter.env);
          code.call(this.cpa.addErrorHelper());
          return;
        }
        // kill validates its signal (Node's ERR_UNKNOWN_SIGNAL) and can
        // throw "kill EINVAL" or emit 'error' at once, so it is followed by
        // the pending check.
        if (e.fn === "child.kill" || e.fn === "child.killNum") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(e.fn === "child.kill" ? this.cpa.killHelper() : this.cpa.killNumHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "child.killed") {
          this.walkExpr(e.args[0]!);
          code.structGet(this.cpa.childType(), CH_KILLED);
          return;
        }
        if (e.fn === "child.signalCode") {
          // `Signals | null`: the terminating signal's name once a signal
          // death was delivered (state 2), null otherwise: Node's
          // signalCode, set in the same exit handling that fires 'exit'.
          if (e.type.kind !== "union") {
            this.refuse("libCall:child.signalCode:unexpected-result-shape", e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
          const valueTag = def.arms.findIndex((a) => a.kind === "string");
          if (nullTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse("libCall:child.signalCode:unexpected-union-shape", e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const childT = this.cpa.childType();
          const CH = this.acquireScratch(this.cpa.childRef());
          this.walkExpr(e.args[0]!);
          code.localSet(CH);
          code.localGet(CH);
          code.structGet(childT, CH_STATE);
          code.i32Const(2);
          code.i32Eq();
          this.openIfResult(unionVal);
          code.i32Const(valueTag);
          code.localGet(CH);
          code.structGet(childT, CH_SIGNAL);
          code.call(this.cp.signalNameHelper());
          code.structNew(armSt);
          code.else_();
          code.globalGet(this.unions.unitGlobal(nullTag));
          this.close();
          this.releaseScratch(this.cpa.childRef(), CH);
          return;
        }
        if (e.fn === "child.pid" || e.fn === "child.exitCode") {
          // The call site's interned union (validate.ts): `number |
          // undefined` for pid, `number | null` for exitCode — built here,
          // spawnRes.status's shape. exitCode is the code once an exit was
          // delivered (state 1), the negative errno once a failed spawn's
          // 'error' fired (state 3), null otherwise (running, or a signal).
          if (e.type.kind !== "union") {
            this.refuse(`libCall:${e.fn}:unexpected-result-shape`, e.loc);
            code.unreachable();
            return;
          }
          const unionId = e.type.unionId;
          const def = this.unionDef(unionId);
          const emptyTag = def.arms.findIndex((a) => a.kind === (e.fn === "child.pid" ? "undefinedT" : "nullT"));
          const valueTag = def.arms.findIndex((a) => a.kind === "f64");
          if (emptyTag < 0 || valueTag < 0 || def.arms.length !== 2) {
            this.refuse(`libCall:${e.fn}:unexpected-union-shape`, e.loc);
            code.unreachable();
            return;
          }
          const armSt = this.unionArmStruct(unionId, valueTag, e.loc);
          const unionVal = this.mapType(e.type, e.loc);
          if (armSt === null || unionVal === null) {
            code.unreachable();
            return;
          }
          const childT = this.cpa.childType();
          const CH = this.acquireScratch(this.cpa.childRef());
          this.walkExpr(e.args[0]!);
          code.localSet(CH);
          if (e.fn === "child.pid") {
            code.localGet(CH);
            code.structGet(childT, CH_HAS_PID);
          } else {
            code.localGet(CH);
            code.structGet(childT, CH_STATE);
            code.i32Const(1);
            code.i32Eq();
            code.localGet(CH);
            code.structGet(childT, CH_STATE);
            code.i32Const(3);
            code.i32Eq();
            code.i32Or();
          }
          this.openIfResult(unionVal);
          code.i32Const(valueTag);
          code.localGet(CH);
          code.structGet(childT, e.fn === "child.pid" ? CH_PID : CH_CODE);
          code.structNew(armSt);
          code.else_();
          code.globalGet(this.unions.unitGlobal(emptyTag));
          this.close();
          this.releaseScratch(this.cpa.childRef(), CH);
          return;
        }
        if (e.fn === "fs.statSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.lstatSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.lstatSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "stats.isFile") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsFileHelper());
          return;
        }
        if (e.fn === "stats.isDirectory") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsDirectoryHelper());
          return;
        }
        if (e.fn === "stats.isSymbolicLink") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsIsSymbolicLinkHelper());
          return;
        }
        if (e.fn === "stats.size") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsSizeHelper());
          return;
        }
        if (e.fn === "stats.mtimeMs") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.statsMtimeMsHelper());
          return;
        }
        if (e.fn === "fs.realpathSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.realpathSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.chmodSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.chmodSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.chownSync") {
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.chownSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        if (e.fn === "fs.copyFileSync" || e.fn === "fs.copyFileExclSync" || e.fn === "fs.renameSync" || e.fn === "fs.linkSync" || e.fn === "fs.symlinkSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(
            e.fn === "fs.copyFileSync" ? this.fs.copyFileSyncHelper()
              : e.fn === "fs.copyFileExclSync" ? this.fs.copyFileExclSyncHelper()
              : e.fn === "fs.renameSync" ? this.fs.renameSyncHelper()
                : e.fn === "fs.linkSync" ? this.fs.linkSyncHelper()
                  : this.fs.symlinkSyncHelper(),
          );
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readlinkSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readlinkSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.fsyncSync") {
          // Node's getValidatedFd: an integer in [0, 2^31 - 1]
          const fdl = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(fdl);
          this.emitNetInt32Check(code, () => code.localGet(fdl), "fd", 0);
          code.localGet(fdl);
          this.releaseScratch(F64, fdl);
          code.call(this.toInt32Helper());
          code.call(this.fs.fsyncSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.writeFileModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileExclModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.writeFileExclModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.mkdirModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.mkdirRecursiveModeSync") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.mkdirRecursiveModeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.rmRetrySync") {
          // [STRING, BOOL, BOOL, F64, F64] = path, recursive, force,
          // maxRetries, retryDelay — the bools are already I32 at the IR
          // boundary (matching rmOptsSync's own args[1]/args[2] walk);
          // maxRetries/retryDelay are F64 -> toInt32 (CP1 delta cp1b).
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          this.walkExpr(e.args[3]!);
          code.call(this.toInt32Helper());
          this.walkExpr(e.args[4]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.rmRetrySyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.closeSync") {
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.closeSyncHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.openSync" || e.fn === "fs.openSyncMode") {
          // args[1] (flags) MUST be a compile-time STRING LITERAL — Node's
          // own flag strings map to a SMALL FIXED ENUM this tier's host
          // contract shares with 3D's adapter (never raw POSIX bits, which
          // would tie this ABI to one platform's own O_* values for no
          // reason — the host already calls Node's OWN fs.openSync(path,
          // flagString), so the enum only needs to name WHICH string,
          // round-tripped by the adapter/forced host, never decoded here).
          // An unrecognized (but still literal) flags string is 1640's own
          // ERR_INVALID_ARG_VALUE — a call-site compile-time throw, since
          // the argument is already fully known.
          const flagsArg = e.args[1]!;
          if (flagsArg.kind !== "strLit") {
            this.refuse("libCall:fs.openSync:non-literal-flags", e.loc);
            code.unreachable();
            return;
          }
          const FLAGS_ENUM: Record<string, number> = OPEN_FLAG_CODES;
          const flagCode = FLAGS_ENUM[flagsArg.value];
          this.walkExpr(e.args[0]!);
          if (flagCode === undefined) {
            // ERR_INVALID_ARG_VALUE, Node's exact text — a compile-time-
            // known throw (1640's own row): "The argument 'flags' is
            // invalid. Received '<value>'".
            code.drop();
            this.emitSetCellErrorCoded(
              code,
              "%TypeError",
              "TypeError",
              (cc) => {
                this.pushStrLitInto(cc, `The argument 'flags' is invalid. Received '${flagsArg.value}'`);
              },
              (cc) => this.pushStrLitInto(cc, "ERR_INVALID_ARG_VALUE"),
            );
            this.emitPendingCheck();
            code.f64Const(0);
            return;
          }
          code.i32Const(flagCode);
          if (e.fn === "fs.openSyncMode") {
            this.walkExpr(e.args[2]!);
            code.call(this.toInt32Helper());
          }
          code.call(this.fs.openSyncHelper(e.fn === "fs.openSyncMode"));
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readSync") {
          // [F64, BYTES_U8, F64, F64] = fd, buffer, offset, length ->
          // bytes read. fs.ts's own readSyncHelper stages the read bytes
          // at `stageCursor()` and returns the COUNT; THIS call site does
          // the copy into the caller's OWN buffer at `offset` (fs.ts has
          // no `this.bytesB` access — the split this file's own header
          // comment states, mirrored from readFileSyncBytesHelper's).
          const BUF = this.acquireScratch(this.bytesB.bytesRef());
          const OFFSET = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          const FD = this.acquireScratch(I32);
          code.localSet(FD);
          this.walkExpr(e.args[1]!);
          code.localSet(BUF);
          this.walkExpr(e.args[2]!);
          code.call(this.toInt32Helper());
          code.localSet(OFFSET);
          this.walkExpr(e.args[3]!);
          code.call(this.toInt32Helper());
          const LEN = this.acquireScratch(I32);
          code.localSet(LEN);
          // P5 (brief §3B/§2, M-17, POST-ACK #11): Node's own readSync
          // bounds validation, reproduced HERE so a violation throws
          // Node's own CATCHABLE RangeError (ERR_OUT_OF_RANGE) through
          // `emitSetCellError`/`emitPendingCheck`'s existing exception
          // protocol, never the uncatchable WasmGC array-bounds TRAP an
          // unchecked copy loop below would otherwise hit (1640's own
          // failure before this fix). Exact texts + check order (offset,
          // then length, then the DERIVED bound) from rev's own oracle
          // (rev/probes/p5/p5-readsync-range.out, sha256 1b7f7ac249d6):
          // the upper bound for `offset` alone is Node's own fixed
          // 2^53-1 constant, never buffer-relative; `length`'s own upper
          // bound (the THIRD check) is DERIVED — `BUF`'s own length minus
          // `offset` — never a hard-coded literal (M-17's own row).
          code.localGet(OFFSET);
          code.i32Const(0);
          code.i32LtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "offset" is out of range. It must be >= 0 && <= 9007199254740991. Received ');
              c.localGet(OFFSET);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          code.localGet(LEN);
          code.i32Const(0);
          code.i32LtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "length" is out of range. It must be >= 0. Received ');
              c.localGet(LEN);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          const BUFLEN = this.acquireScratch(I32);
          code.localGet(BUF);
          code.call(this.bytesB.length());
          code.i32TruncF64U();
          code.localSet(BUFLEN);
          code.localGet(LEN);
          code.localGet(BUFLEN);
          code.localGet(OFFSET);
          code.i32Sub();
          code.i32GtS();
          this.openIf();
          this.emitSetCellError(
            code,
            "%RangeError",
            "RangeError",
            (c) => {
              this.pushStrLitInto(c, 'The value of "length" is out of range. It must be <= ');
              c.localGet(BUFLEN);
              c.localGet(OFFSET);
              c.i32Sub();
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
              this.pushStrLitInto(c, ". Received ");
              c.call(this.concatHelper());
              c.localGet(LEN);
              c.f64ConvertI32S();
              c.call(this.f64ToStrHelper());
              c.call(this.concatHelper());
            },
            "ERR_OUT_OF_RANGE",
          );
          this.emitUnwind();
          this.close();
          this.releaseScratch(I32, BUFLEN);
          code.localGet(FD);
          code.localGet(LEN);
          code.call(this.fs.readSyncHelper());
          this.emitPendingCheck();
          const COUNT = this.acquireScratch(I32);
          code.i32TruncF64S();
          code.localSet(COUNT);
          // Copy COUNT bytes from stageCursor() into BUF at OFFSET.
          const I_ = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I_);
          code.block();
          code.loop();
          code.localGet(I_);
          code.localGet(COUNT);
          code.i32GeS();
          code.brIf(1);
          code.localGet(BUF);
          code.localGet(OFFSET);
          code.localGet(I_);
          code.i32Add();
          code.f64ConvertI32S();
          code.globalGet(this.cursorGlobal);
          code.localGet(I_);
          code.i32Add();
          // i32.load8_u — a single RAW BYTE, never i32Load16U's 16-bit
          // read (INC-26 P5 3C-1, brief-p5-delta-3c.txt 0c29d591: `Code`'s
          // own named method, code.ts's PERMIT-HUNK — never a hand-
          // encoded opcode through `Code.w`).
          code.i32Load8U();
          code.f64ConvertI32S();
          code.call(this.bytesB.setElem("u8"));
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(COUNT);
          code.f64ConvertI32S();
          this.releaseScratch(I32, I_);
          this.releaseScratch(I32, COUNT);
          this.releaseScratch(I32, LEN);
          this.releaseScratch(I32, OFFSET);
          this.releaseScratch(I32, FD);
          this.releaseScratch(this.bytesB.bytesRef(), BUF);
          return;
        }
        if (e.fn === "fs.readFdSync") {
          const FD = this.acquireScratch(I32);
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.localSet(FD);
          this.walkExpr(e.args[1]!); // enc — JS-exact side-effect order only
          code.drop();
          code.localGet(FD);
          code.call(this.fs.readFdSyncHelper());
          this.emitPendingCheck();
          this.releaseScratch(I32, FD);
          return;
        }
        if (e.fn === "fs.readFdSyncBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.toInt32Helper());
          code.call(this.fs.readFdSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readFileSyncBytes") {
          this.walkExpr(e.args[0]!);
          code.call(this.fs.readFileSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.writeFileSyncBytes") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.fs.writeFileSyncBytesHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.readdirTypesSync") {
          // INC-26 P5 3C-3 (brief-p5-delta-3c.txt 0c29d591): op 2's x=1
          // form (D-6/D-8), raw JSON parsed HERE exactly like
          // fs.readdirSync's own arm above — the ENTRY HELPER, named for
          // the 3D report: `readdirTypesSyncRowsHelper`. Each JSON array
          // element is an object carrying `%dtype`/`name` (the host's own
          // per-entry pair); `parentPath` is NEVER read from JSON — this
          // arm supplies it itself from the SAME already-known `path`
          // argument for every row, mirroring the LLVM lane's own
          // construction exactly (`retainValue(path.name, STRING)` there
          // — the vendored reference for field order: %dtype, name,
          // parentPath, validate.ts:3907-3924's own canonical order).
          if (e.type.kind !== "array" || e.type.elem.kind !== "record") {
            throw new Error("wasm emitter bug: fs.readdirTypesSync result is not a record array");
          }
          const recT = e.type.elem;
          const recInfo = this.recordInfo(recT.shapeId, e.loc, false);
          if (recInfo === null) {
            code.unreachable();
            return;
          }
          const dtypeIdx = recInfo.fieldIndex.get("%dtype");
          const nameIdx = recInfo.fieldIndex.get("name");
          const parentPathIdx = recInfo.fieldIndex.get("parentPath");
          if (dtypeIdx === undefined || nameIdx === undefined || parentPathIdx === undefined) {
            throw new Error("wasm emitter bug: fs.readdirTypesSync record shape missing a canonical field");
          }
          const vecInfo = this.vecInfoFor(e.type, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const vecRefT = this.vecs.vecRef(vecInfo);
          const PATH = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[0]!);
          code.localSet(PATH);
          code.localGet(PATH);
          code.call(this.fs.readdirTypesSyncRawHelper());
          this.emitPendingCheck();
          const RAWJSON = this.acquireScratch(this.strRef);
          code.localSet(RAWJSON);
          code.localGet(RAWJSON);
          code.call(this.json.parse());
          this.emitPendingCheck();
          const dynRefT = this.dyn.dynRef();
          const ARR = this.acquireScratch(dynRefT);
          code.localSet(ARR);
          this.dyn.arrPayload(code, (c) => c.localGet(ARR));
          const arrRefT = this.dyn.arrRef();
          const DVEC = this.acquireScratch(arrRefT);
          code.localSet(DVEC);
          this.dyn.arrLen(code, (c) => c.localGet(DVEC));
          const N = this.acquireScratch(I32);
          code.localSet(N);
          code.localGet(N);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(vecInfo));
          const RESULTVEC = this.acquireScratch(vecRefT);
          code.localSet(RESULTVEC);
          const I_ = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I_);
          code.block();
          code.loop();
          code.localGet(I_);
          code.localGet(N);
          code.i32GeU();
          code.brIf(1);
          // The element: a dyn OBJECT carrying "%dtype" (number) and
          // "name" (string).
          this.dyn.arrOwn(code, (c) => c.localGet(DVEC), (c) => c.localGet(I_), "built");
          const ELEMDYN = this.acquireScratch(dynRefT);
          code.localSet(ELEMDYN);
          const objRefT = this.dyn.objRef();
          const OBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(ELEMDYN));
          code.localSet(OBJ);
          const recRef: ValType = { kind: "ref", nullable: true, typeIndex: recInfo.struct };
          const ROW = this.acquireScratch(recRef);
          code.structNewDefault(recInfo.struct);
          code.localSet(ROW);
          // %dtype: objGet -> dynRef, structGet(DYN_NUM) -> f64.
          code.localGet(ROW);
          code.localGet(OBJ);
          this.pushStrLit("%dtype");
          code.call(this.dyn.objGet());
          code.structGet(this.dyn.dynT(), DYN_NUM);
          code.structSet(recInfo.struct, dtypeIdx);
          // name: objGet -> dynRef, structGet(DYN_REF) + refCast(strType).
          code.localGet(ROW);
          code.localGet(OBJ);
          this.pushStrLit("name");
          code.call(this.dyn.objGet());
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          code.structSet(recInfo.struct, nameIdx);
          // parentPath: the CALL's own path argument, every row (never
          // read from JSON — the LLVM lane's own precedent).
          code.localGet(ROW);
          code.localGet(PATH);
          code.structSet(recInfo.struct, parentPathIdx);
          code.localGet(RESULTVEC);
          code.localGet(I_);
          code.f64ConvertI32S();
          code.localGet(ROW);
          code.call(this.vecs.set(vecInfo));
          this.releaseScratch(recRef, ROW);
          this.releaseScratch(objRefT, OBJ);
          this.releaseScratch(dynRefT, ELEMDYN);
          code.localGet(I_);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I_);
          code.br(0);
          code.end();
          code.end();
          code.localGet(RESULTVEC);
          this.releaseScratch(I32, I_);
          this.releaseScratch(vecRefT, RESULTVEC);
          this.releaseScratch(I32, N);
          this.releaseScratch(arrRefT, DVEC);
          this.releaseScratch(dynRefT, ARR);
          this.releaseScratch(this.strRef, RAWJSON);
          this.releaseScratch(this.strRef, PATH);
          return;
        }
        // ── end INC-26 P5 (fs tail) ──────────────────────────────────────
        // ── INC-26 P5 — os tail (6 hostStr + 1 hostNum keys) ─────────────
        if (e.fn === "os.type" || e.fn === "os.release" || e.fn === "os.userName" || e.fn === "os.userHomedir" || e.fn === "os.userShell") {
          const kind =
            e.fn === "os.type" ? HOST_STR_KIND_OS_TYPE
            : e.fn === "os.release" ? HOST_STR_KIND_OS_RELEASE
            : e.fn === "os.userName" ? HOST_STR_KIND_OS_USERINFO_USERNAME
            : e.fn === "os.userHomedir" ? HOST_STR_KIND_OS_USERINFO_HOMEDIR
            : HOST_STR_KIND_OS_USERINFO_SHELL;
          code.i32Const(kind);
          code.i32Const(0); // index ignored for these kinds
          code.call(this.proc.readHostStr());
          return;
        }
        if (e.fn === "os.totalmem") {
          code.i32Const(HOST_NUM_KIND_OS_TOTALMEM);
          code.i32Const(0); // arg ignored for this kind
          code.call(this.hostNumFuncOrThrow());
          return;
        }
        if (e.fn === "os.networkInterfaces") {
          // INC-26 P5 3C-3 (brief-p5-delta-3c.txt 0c29d591, POST-ACK #5):
          // the entry point is this inline dispatch arm — no separate
          // helper, matching readdirTypesSync's own precedent. Walks the
          // CALL's own result type exactly as ir/validate.ts:3928-3941
          // checks it (never validate.ts's own maps — the union ids live
          // ON the IR types themselves, ir/nodes.ts:273): e.type (a pure
          // index-signature record, 0 declared fields) -> indexValue is
          // {kind:"union", unionId:U1} (`Info[] | undefined`) -> U1's
          // array arm's elem is {kind:"union", unionId:U2} (the two Info
          // record arms) -> each arm's OWN "scopeid" field distinguishes
          // IPv6 (f64 directly) from IPv4 (a THIRD union, U3, whose
          // undefinedT arm is what M-14 wants: the tier's OWN "omitted
          // optional field" representation — the SAME unit singleton
          // `unionWrap` uses for a unit-typed value, `this.unions.
          // unitGlobal(tag)`, never a materialized runtime undefined).
          // Field order (address, netmask, family, mac, internal, cidr,
          // [scopeid]) and the whole tag-by-scopeid-shape discriminator
          // are the LLVM lane's own vendored reference (emitter.ts
          // ~10638-10829), read for structure only — no C, no manual
          // retain/release (this tier's GC needs none).
          if (e.type.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces result is not a record");
          const dictShape = this.recordShapes.get(e.type.shapeId);
          if (dictShape === undefined || dictShape.indexValue === undefined) {
            throw new Error("wasm emitter bug: os.networkInterfaces dict shape missing indexValue");
          }
          const ivType = dictShape.indexValue;
          if (ivType.kind !== "union") throw new Error("wasm emitter bug: os.networkInterfaces indexValue is not a union");
          const u1Def = this.unionDef(ivType.unionId);
          const arrTag = u1Def.arms.findIndex((a) => a.kind === "array");
          const arrArm = u1Def.arms[arrTag];
          if (arrTag < 0 || arrArm === undefined || arrArm.kind !== "array" || arrArm.elem.kind !== "union") {
            throw new Error("wasm emitter bug: os.networkInterfaces bucket union shape");
          }
          const infoUnionId = arrArm.elem.unionId;
          const u2Def = this.unionDef(infoUnionId);
          if (u2Def.arms.length !== 2) throw new Error("wasm emitter bug: os.networkInterfaces Info union arity");
          let ipv6Tag = -1;
          let ipv4Tag = -1;
          for (let i = 0; i < u2Def.arms.length; i++) {
            const arm = u2Def.arms[i]!;
            if (arm.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces Info arm not a record");
            const armShape = this.recordShapes.get(arm.shapeId);
            const scopeidType = armShape?.fields.find((f) => f.name === "scopeid")?.type;
            if (scopeidType?.kind === "f64") ipv6Tag = i;
            else if (scopeidType?.kind === "union") ipv4Tag = i;
          }
          if (ipv6Tag < 0 || ipv4Tag < 0) throw new Error("wasm emitter bug: os.networkInterfaces Info arms not distinguishable by scopeid");
          const ipv6Arm = u2Def.arms[ipv6Tag]!;
          const ipv4Arm = u2Def.arms[ipv4Tag]!;
          if (ipv6Arm.kind !== "record" || ipv4Arm.kind !== "record") throw new Error("wasm emitter bug: os.networkInterfaces Info arms");
          const ipv6Info = this.recordInfo(ipv6Arm.shapeId, e.loc, false);
          const ipv4Info = this.recordInfo(ipv4Arm.shapeId, e.loc, false);
          if (ipv6Info === null || ipv4Info === null) {
            code.unreachable();
            return;
          }
          const ipv4Shape = this.recordShapes.get(ipv4Arm.shapeId)!;
          const ipv4ScopeidType = ipv4Shape.fields.find((f) => f.name === "scopeid")!.type;
          if (ipv4ScopeidType.kind !== "union") throw new Error("wasm emitter bug: os.networkInterfaces IPv4 scopeid type");
          const u3Def = this.unionDef(ipv4ScopeidType.unionId);
          const undefTag3 = u3Def.arms.findIndex((a) => a.kind === "undefinedT");
          if (undefTag3 < 0) throw new Error("wasm emitter bug: os.networkInterfaces IPv4 scopeid union has no undefined arm");
          const cidrType6 = this.recordShapes.get(ipv6Arm.shapeId)!.fields.find((f) => f.name === "cidr")?.type;
          const cidrType4 = ipv4Shape.fields.find((f) => f.name === "cidr")?.type;
          if (cidrType6?.kind !== "union" || cidrType4?.kind !== "union" || cidrType6.unionId !== cidrType4.unionId) {
            throw new Error("wasm emitter bug: os.networkInterfaces cidr union shape");
          }
          const cidrDef = this.unionDef(cidrType6.unionId);
          const cidrStrTag = cidrDef.arms.findIndex((a) => a.kind === "string");
          const cidrNullTag = cidrDef.arms.findIndex((a) => a.kind === "nullT");
          if (cidrStrTag < 0 || cidrNullTag < 0) throw new Error("wasm emitter bug: os.networkInterfaces cidr union arms");

          const dictInfo = this.recordInfo(e.type.shapeId, e.loc, false);
          if (dictInfo === null || dictInfo.overflow === null) {
            code.unreachable();
            return;
          }
          const vecInfo = this.vecInfoFor(arrArm as IrType & { kind: "array" }, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const vecRefT = this.vecs.vecRef(vecInfo);
          const u1ArrStruct = this.unionArmStruct(ivType.unionId, arrTag, e.loc);
          const u2Ipv6Struct = this.unionArmStruct(infoUnionId, ipv6Tag, e.loc);
          const u2Ipv4Struct = this.unionArmStruct(infoUnionId, ipv4Tag, e.loc);
          const cidrStrStruct = this.unionArmStruct(cidrType6.unionId, cidrStrTag, e.loc);
          if (u1ArrStruct === null || u2Ipv6Struct === null || u2Ipv4Struct === null || cidrStrStruct === null) {
            code.unreachable();
            return;
          }
          const cidrNullGlobal = this.unions.unitGlobal(cidrNullTag);
          const scopeidUndefGlobal = this.unions.unitGlobal(undefTag3);

          code.i32Const(HOST_STR_KIND_OS_NETWORK_INTERFACES_JSON);
          code.i32Const(0);
          code.call(this.proc.readHostStr());
          const RAWJSON = this.acquireScratch(this.strRef);
          code.localSet(RAWJSON);
          code.localGet(RAWJSON);
          code.call(this.json.parse());
          this.emitPendingCheck();
          const dynRefT = this.dyn.dynRef();
          const objRefT = this.dyn.objRef();
          const arrRefT = this.dyn.arrRef();
          const objT = this.dyn.objT();
          const entryT = this.dyn.entryT();
          const entriesArrT = this.dyn.entriesArrayType();
          const entryRefT: ValType = { kind: "ref", nullable: true, typeIndex: entryT };
          const TOPDYN = this.acquireScratch(dynRefT);
          code.localSet(TOPDYN);
          const TOPOBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(TOPDYN));
          code.localSet(TOPOBJ);

          const dictRecRefT: ValType = { kind: "ref", nullable: true, typeIndex: dictInfo.struct };
          const DICT = this.acquireScratch(dictRecRefT);
          code.structNewDefault(dictInfo.struct);
          code.localSet(DICT);
          code.localGet(DICT);
          code.call(this.maps.new_(dictInfo.overflow));
          code.structSet(dictInfo.struct, 0); // 0 declared fields -> the overflow slot is field 0

          // Reads ONE address-entry's own common fields (address, netmask,
          // family, mac, internal, cidr) into a fresh record of `struct`,
          // returning the record local — shared by both the IPv4 and
          // IPv6 branches, which differ ONLY in the scopeid field.
          const buildCommonFields = (struct: number, fieldIndex: Map<string, number>, addrObj: number): number => {
            const recRefT: ValType = { kind: "ref", nullable: true, typeIndex: struct };
            const REC = this.acquireScratch(recRefT);
            code.structNewDefault(struct);
            code.localSet(REC);
            for (const name of ["address", "netmask", "family", "mac"]) {
              const idx = fieldIndex.get(name)!;
              code.localGet(REC);
              code.localGet(addrObj);
              this.pushStrLit(name);
              code.call(this.dyn.objGet());
              code.structGet(this.dyn.dynT(), DYN_REF);
              emitFlatCast(code, this.strType);
              code.structSet(struct, idx);
            }
            const internalIdx = fieldIndex.get("internal")!;
            // dyn's own bool representation: {kind:DK.BOOL, num:0|1} —
            // the SAME "read DYN_NUM, compare to 0" pattern
            // emitSettledPayload's own bool fast path uses.
            code.localGet(REC);
            code.localGet(addrObj);
            this.pushStrLit("internal");
            code.call(this.dyn.objGet());
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.f64Const(0);
            code.f64Ne();
            code.structSet(struct, internalIdx);
            // cidr: string | null — the dyn KIND decides the arm (JSON
            // `null` parses to DK.NULL; a real cidr string to DK.STR).
            const cidrIdx = fieldIndex.get("cidr")!;
            const CIDRDYN = this.acquireScratch(dynRefT);
            code.localGet(addrObj);
            this.pushStrLit("cidr");
            code.call(this.dyn.objGet());
            code.localSet(CIDRDYN);
            code.localGet(REC);
            code.localGet(CIDRDYN);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.ifResult({ kind: "ref", nullable: true, typeIndex: this.unions.base() });
            code.globalGet(cidrNullGlobal);
            code.else_();
            code.i32Const(cidrStrTag);
            code.localGet(CIDRDYN);
            code.structGet(this.dyn.dynT(), DYN_REF);
            emitFlatCast(code, this.strType);
            code.structNew(cidrStrStruct);
            code.end();
            code.structSet(struct, cidrIdx);
            this.releaseScratch(dynRefT, CIDRDYN);
            return REC;
          };

          const N1 = this.acquireScratch(I32);
          code.localGet(TOPOBJ);
          code.structGet(objT, OBJ_LEN);
          code.localSet(N1);
          const I1 = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I1);
          code.block();
          code.loop();
          code.localGet(I1);
          code.localGet(N1);
          code.i32GeU();
          code.brIf(1);
          const ENTRY = this.acquireScratch(entryRefT);
          code.localGet(TOPOBJ);
          code.structGet(objT, OBJ_ENTRIES);
          code.localGet(I1);
          code.arrayGet(entriesArrT);
          code.localSet(ENTRY);
          const IFNAME = this.acquireScratch(this.strRef);
          code.localGet(ENTRY);
          code.structGet(entryT, ENTRY_KEY);
          code.localSet(IFNAME);
          const ENTRIESDYN = this.acquireScratch(dynRefT);
          code.localGet(ENTRY);
          code.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(code);
          code.localSet(ENTRIESDYN);
          this.releaseScratch(entryRefT, ENTRY);

          const ADDRARR = this.acquireScratch(arrRefT);
          this.dyn.arrPayload(code, (c) => c.localGet(ENTRIESDYN));
          code.localSet(ADDRARR);
          this.releaseScratch(dynRefT, ENTRIESDYN);
          const N2 = this.acquireScratch(I32);
          this.dyn.arrLen(code, (c) => c.localGet(ADDRARR));
          code.localSet(N2);
          code.localGet(N2);
          code.f64ConvertI32S();
          code.call(this.vecs.newLen(vecInfo));
          const IFVEC = this.acquireScratch(vecRefT);
          code.localSet(IFVEC);
          const I2 = this.acquireScratch(I32);
          code.i32Const(0);
          code.localSet(I2);
          code.block();
          code.loop();
          code.localGet(I2);
          code.localGet(N2);
          code.i32GeU();
          code.brIf(1);
          this.dyn.arrOwn(code, (c) => c.localGet(ADDRARR), (c) => c.localGet(I2), "built");
          const ADDRDYN = this.acquireScratch(dynRefT);
          code.localSet(ADDRDYN);
          const ADDROBJ = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(ADDRDYN));
          code.localSet(ADDROBJ);
          this.releaseScratch(dynRefT, ADDRDYN);
          // M-14: presence of "scopeid" (never a fixed field list) picks
          // the arm — IPv6 rows carry it, IPv4 rows never do (the host's
          // own JSON.stringify already omits an undefined-valued key).
          code.localGet(ADDROBJ);
          this.pushStrLit("scopeid");
          code.call(this.dyn.objGet());
          const SCOPEIDDYN = this.acquireScratch(dynRefT);
          code.localTee(SCOPEIDDYN);
          code.refIsNull();
          const infoUnionRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.unions.base() };
          code.ifResult(infoUnionRefT);
          // IPv4: no scopeid key -> the always-undefined arm.
          {
            const REC = buildCommonFields(ipv4Info.struct, ipv4Info.fieldIndex, ADDROBJ);
            const scopeidIdx = ipv4Info.fieldIndex.get("scopeid")!;
            // The union's own INTERNED unit instance IS the complete
            // value — no wrapping structNew (unitGlobal already answers
            // the {tag} struct itself, matching unionWrap's own unit-type
            // arm exactly).
            code.localGet(REC);
            code.globalGet(scopeidUndefGlobal);
            code.structSet(ipv4Info.struct, scopeidIdx);
            code.i32Const(ipv4Tag);
            code.localGet(REC);
            code.structNew(u2Ipv4Struct);
            this.releaseScratch({ kind: "ref", nullable: true, typeIndex: ipv4Info.struct }, REC);
          }
          code.else_();
          // IPv6: scopeid is a real number.
          {
            const REC = buildCommonFields(ipv6Info.struct, ipv6Info.fieldIndex, ADDROBJ);
            const scopeidIdx = ipv6Info.fieldIndex.get("scopeid")!;
            code.localGet(REC);
            code.localGet(SCOPEIDDYN);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.structSet(ipv6Info.struct, scopeidIdx);
            code.i32Const(ipv6Tag);
            code.localGet(REC);
            code.structNew(u2Ipv6Struct);
            this.releaseScratch({ kind: "ref", nullable: true, typeIndex: ipv6Info.struct }, REC);
          }
          code.end();
          this.releaseScratch(dynRefT, SCOPEIDDYN);
          this.releaseScratch(objRefT, ADDROBJ);
          const ROWU = this.acquireScratch(infoUnionRefT);
          code.localSet(ROWU);
          code.localGet(IFVEC);
          code.localGet(I2);
          code.f64ConvertI32S();
          code.localGet(ROWU);
          code.call(this.vecs.set(vecInfo));
          this.releaseScratch(infoUnionRefT, ROWU);
          code.localGet(I2);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I2);
          code.br(0);
          code.end();
          code.end();
          this.releaseScratch(I32, I2);
          this.releaseScratch(arrRefT, ADDRARR);

          // Wrap this interface's own vec into the U1 array arm, insert
          // into the dict's overflow map under its own name.
          code.localGet(DICT);
          code.structGet(dictInfo.struct, 0);
          code.localGet(IFNAME);
          code.i32Const(arrTag);
          code.localGet(IFVEC);
          code.structNew(u1ArrStruct);
          code.call(this.maps.set(dictInfo.overflow));
          this.releaseScratch(vecRefT, IFVEC);
          this.releaseScratch(I32, N2);
          this.releaseScratch(this.strRef, IFNAME);

          code.localGet(I1);
          code.i32Const(1);
          code.i32Add();
          code.localSet(I1);
          code.br(0);
          code.end();
          code.end();
          this.releaseScratch(I32, I1);
          this.releaseScratch(I32, N1);
          this.releaseScratch(objRefT, TOPOBJ);
          this.releaseScratch(dynRefT, TOPDYN);
          this.releaseScratch(this.strRef, RAWJSON);
          code.localGet(DICT);
          this.releaseScratch(dictRecRefT, DICT);
          return;
        }
        // ── end INC-26 P5 (os tail) ───────────────────────────────────────
        // ── INC-26 P5 — the fsp twins (design §6.5, S074: SYNCHRONOUS
        // syscall + an already-settled promise, NO new async machinery) ──
        if (e.fn === "fsp.readFile") {
          this.emitFspSettled(code, this.strRef, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.readFileBytes") {
          this.emitFspSettled(code, this.bytesB.bytesRef(), () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readFileSyncBytesHelper());
          });
          return;
        }
        if (e.fn === "fsp.writeFile") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.writeFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.writeFileMode" || e.fn === "fsp.writeFileExclMode") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(this.toInt32Helper());
            code.call(e.fn === "fsp.writeFileMode" ? this.fs.writeFileModeSyncHelper() : this.fs.writeFileExclModeSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.rm") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.i32Const(0);
            code.i32Const(0);
            code.call(this.fs.rmPromiseHelper());
          });
          return;
        }
        if (e.fn === "fsp.stat") {
          this.emitFspSettled(code, this.fs.statsRef(), () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.statSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.open" || e.fn === "fsp.openNum" || e.fn.startsWith("fh.")) {
          this.emitFileHandleCall(code, e);
          return;
        }
        // The full stat record (fs.ts statFullHelper, op 24).
        if (e.fn === "fs.statBig" || e.fn === "fsp.statBig") {
          const k = e.args[1];
          if (k?.kind !== "strLit" || (k.value !== "stat" && k.value !== "lstat")) throw new Error(`emitter bug: ${e.fn} kind`);
          const helper = this.fs.statFullHelper(k.value);
          if (e.fn === "fsp.statBig") {
            this.emitFspSettled(code, this.fs.statsRef(), () => {
              this.walkExpr(e.args[0]!);
              code.call(helper);
            });
            return;
          }
          this.walkExpr(e.args[0]!);
          code.call(helper);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "fs.fstatBig") {
          // Node's getValidatedFd: an integer in [0, 2^31 - 1]
          const fdl = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          code.localSet(fdl);
          this.emitNetInt32Check(code, () => code.localGet(fdl), "fd", 0);
          code.localGet(fdl);
          this.releaseScratch(F64, fdl);
          code.call(this.toInt32Helper());
          code.call(this.fs.statFullHelper("fstat"));
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "stats.big") {
          const f = e.args[1];
          const slot = f?.kind === "strLit" ? STAT_RAW.indexOf(f.value) : -1;
          if (slot < 0) throw new Error("emitter bug: stats.big field");
          this.walkExpr(e.args[0]!);
          code.i32Const(slot);
          code.call(this.fs.statsRawHelper());
          // BigInt64Array: signed
          code.call(this.big.fromBits(true));
          return;
        }
        if (e.fn === "stats.num") {
          const f = e.args[1];
          const slot = f?.kind === "strLit" ? STAT_RAW.indexOf(f.value) : -1;
          if (slot < 0) throw new Error("emitter bug: stats.num field");
          this.walkExpr(e.args[0]!);
          code.i32Const(slot);
          code.call(this.fs.statsRawHelper());
          code.f64ConvertI64S();
          return;
        }
        if (e.fn === "stats.isKind") {
          const f = e.args[1];
          const want = f?.kind === "strLit" ? ({ block: 0o060000n, char: 0o020000n, fifo: 0o010000n, socket: 0o140000n } as Record<string, bigint>)[f.value] : undefined;
          if (want === undefined) throw new Error("emitter bug: stats.isKind kind");
          this.walkExpr(e.args[0]!);
          code.i32Const(STAT_RAW.indexOf("mode"));
          code.call(this.fs.statsRawHelper());
          code.i64Const(0o170000n);
          code.i64And();
          code.i64Const(want);
          code.i64Eq();
          return;
        }
        if (e.fn === "fsp.mkdir") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.mkdirSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.mkdirRecursive") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.mkdirRecursiveSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.mkdirRecursiveMode") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.toInt32Helper());
            code.call(this.fs.mkdirRecursiveModeSyncHelper());
          });
          return;
        }
        // paperclip's stdlib batch: each over its sync sibling's helper,
        // a failure rejecting at the await (emitFspSettled).
        if (e.fn === "fsp.realpath" || e.fn === "fsp.mkdtemp") {
          this.emitFspSettled(code, this.strRef, () => {
            this.walkExpr(e.args[0]!);
            code.call(e.fn === "fsp.realpath" ? this.fs.realpathNativeHelper() : this.fs.mkdtempSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.copyFile") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.copyFileSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.access") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.fs.accessCheckedHelper());
          });
          return;
        }
        if (e.fn === "fsp.rmOpts") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(this.fs.rmPromiseHelper());
          });
          return;
        }
        if (e.fn === "fsp.unlink") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.unlinkSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.chmod") {
          this.emitFspSettled(code, null, () => {
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.toInt32Helper());
            code.call(this.fs.chmodSyncHelper());
          });
          return;
        }
        if (e.fn === "fsp.readdir") {
          // Mirrors fs.readdirSync's OWN JSON-parse walk exactly (A-9's
          // rule: the parser is FORBID, used as-is) — but CANNOT reuse
          // that arm's own `emitPendingCheck()` calls verbatim: those
          // UNWIND the enclosing function, which is wrong for an fsp
          // twin (a failure here is a REJECTION, settled by
          // `emitFspSettled`'s own outer check, never a propagating
          // throw). Instead: check the pending cell EXPLICITLY after the
          // raw op, and skip `json.parse()` entirely on failure — calling
          // it on the raw helper's own null PLACEHOLDER would trap (a
          // null string ref), not fail gracefully.
          const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
          const stringVecInfo = this.vecInfoFor(stringVecKey, undefined)!;
          const stringVecRefT = this.vecs.vecRef(stringVecInfo);
          this.emitFspSettled(code, stringVecRefT, () => {
            this.walkExpr(e.args[0]!);
            code.call(this.fs.readdirSyncRawHelper());
            const RAWJSON = this.acquireScratch(this.strRef);
            code.localSet(RAWJSON);
            code.globalGet(this.exc().kindG);
            code.ifResult(stringVecRefT);
            code.refNull(stringVecInfo.struct); // pending already — unread placeholder, emitFspSettled's own outer check settles the rejection
            code.else_();
            code.localGet(RAWJSON);
            code.call(this.json.parse());
            // json.parse() failing here (malformed host JSON) is not
            // reachable in practice (the host only ever returns valid
            // JSON on a successful raw read) but is still SAFE if it
            // somehow did: the vec-building code below runs on a
            // placeholder dyn value, and emitFspSettled's own outer
            // kindG check (now set BY json.parse()'s own failure) still
            // wins, settling the rejection correctly regardless of what
            // this branch computes.
            const dynRefT = this.dyn.dynRef();
            const ARR = this.acquireScratch(dynRefT);
            code.localSet(ARR);
            this.dyn.arrPayload(code, (c) => c.localGet(ARR));
            const arrRefT = this.dyn.arrRef();
            const DVEC = this.acquireScratch(arrRefT);
            code.localSet(DVEC);
            this.dyn.arrLen(code, (c) => c.localGet(DVEC));
            const N = this.acquireScratch(I32);
            code.localSet(N);
            code.localGet(N);
            code.f64ConvertI32S();
            code.call(this.vecs.newLen(stringVecInfo));
            const RESULTVEC = this.acquireScratch(stringVecRefT);
            code.localSet(RESULTVEC);
            const I_ = this.acquireScratch(I32);
            code.i32Const(0);
            code.localSet(I_);
            code.block();
            code.loop();
            code.localGet(I_);
            code.localGet(N);
            code.i32GeU();
            code.brIf(1);
            this.dyn.arrOwn(code, (c) => c.localGet(DVEC), (c) => c.localGet(I_), "built");
            code.structGet(this.dyn.dynT(), DYN_REF);
            emitFlatCast(code, this.strType);
            const ELEM = this.acquireScratch(this.strRef);
            code.localSet(ELEM);
            code.localGet(RESULTVEC);
            code.localGet(I_);
            code.f64ConvertI32S();
            code.localGet(ELEM);
            code.call(this.vecs.set(stringVecInfo));
            this.releaseScratch(this.strRef, ELEM);
            code.localGet(I_);
            code.i32Const(1);
            code.i32Add();
            code.localSet(I_);
            code.br(0);
            code.end();
            code.end();
            code.localGet(RESULTVEC);
            this.releaseScratch(I32, I_);
            this.releaseScratch(stringVecRefT, RESULTVEC);
            this.releaseScratch(I32, N);
            this.releaseScratch(arrRefT, DVEC);
            this.releaseScratch(dynRefT, ARR);
            code.end();
            this.releaseScratch(this.strRef, RAWJSON);
          });
          return;
        }
        // ── end INC-26 P5 (fsp twins, all 10) ─────────────────────────────
        // ── end INC-26 P4 ──────────────────────────────────────────────
        if (e.fn === "process.onSignal" || e.fn === "process.offSignal") {
          // Unit G1 (hostev.ts; abi.ts sigCall, evPoll source 3) lifts
          // INC-26 P3's D5 refusal (Joe, 2026-10-25): delivery rides the
          // host's signal subscription. The listener is a `() => void`
          // closure, kept by identity for off.
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func" || cbType.params.length !== 0 || cbType.rest === true) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          const pair = this.closSigFor(cbType, e.loc);
          const want = this.closPairFor([], []);
          if (pair === null || pair.clos !== want.clos) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          if (e.fn === "process.onSignal") {
            this.walkExpr(e.args[2]!);
            code.call(this.hev.sigOnHelper());
          } else {
            code.call(this.hev.sigOffHelper());
          }
          return;
        }
        // Unit G3 (hostev.ts; abi.ts watchCall, evPoll source 4): fs.watch
        // starts now and throws Node's fs error on failure (pending check);
        // the listener is kept with its shape (none, (), (eventType)).
        if (e.fn === "fs.watch" || e.fn === "fs.watchCb") {
          let shape = 0;
          if (e.fn === "fs.watchCb") {
            const cbType = e.args[1]!.type;
            if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length > 1) {
              this.refuse("libCall:fs.watchCb:unexpected-callback-shape", e.loc);
              code.unreachable();
              return;
            }
            shape = cbType.params.length === 0 ? 1 : 2;
            const pair = this.closSigFor(cbType, e.loc);
            const want = shape === 1 ? this.closPairFor([], []) : this.closPairFor([this.strVal], []);
            if (pair === null || pair.clos !== want.clos) {
              this.refuse("libCall:fs.watchCb:unexpected-callback-shape", e.loc);
              code.unreachable();
              return;
            }
          }
          this.walkExpr(e.args[0]!);
          if (shape === 0) code.refNull(-0x13);
          else this.walkExpr(e.args[1]!);
          code.i32Const(shape);
          code.call(this.hev.watchHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "watcher.close") {
          this.walkExpr(e.args[0]!);
          code.call(this.hev.watchCloseHelper());
          return;
        }
        // Unit G2 (hostev.ts; abi.ts stdinCall, evPoll source 5):
        // process.stdin's events, its for-await chunk source, and
        // node:readline's question / close slice.
        if (e.fn === "stdin.onData" || e.fn === "stdin.onEnd") {
          const data = e.fn === "stdin.onData";
          const cbType = e.args[0]!.type;
          if (cbType.kind !== "func" || cbType.rest === true) {
            this.refuse(`libCall:${e.fn}:unexpected-callback-shape`, e.loc);
            code.unreachable();
            return;
          }
          const adapter = this.streamAdapterFor(cbType, data, e.loc);
          if (adapter === null) {
            code.unreachable();
            return;
          }
          this.mb.declareFuncRef(adapter.fn);
          code.refFunc(adapter.fn);
          this.walkExpr(e.args[0]!);
          code.structNew(adapter.env);
          this.walkExpr(e.args[1]!);
          code.call(data ? this.hev.stdinOnDataHelper() : this.hev.stdinOnEndHelper());
          return;
        }
        if (e.fn === "stdin.onError") {
          // The listener is accepted and never called: a host read error is
          // a named trap on this tier (SEMANTICS.md S097).
          this.walkExpr(e.args[0]!);
          code.drop();
          this.walkExpr(e.args[1]!);
          code.drop();
          return;
        }
        if (e.fn === "stdin.nextChunk") {
          code.call(this.hev.stdinNextChunkHelper());
          return;
        }
        if (e.fn === "rl.create") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.hev.rlCreateHelper());
          return;
        }
        if (e.fn === "rl.question") {
          const cbType = e.args[2]!.type;
          if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length > 1) {
            this.refuse("libCall:rl.question:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          const shape = cbType.params.length === 0 ? 1 : 2;
          const pair = this.closSigFor(cbType, e.loc);
          const want = shape === 1 ? this.closPairFor([], []) : this.closPairFor([this.strVal], []);
          if (pair === null || pair.clos !== want.clos) {
            this.refuse("libCall:rl.question:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.i32Const(shape);
          code.call(this.hev.rlQuestionHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "rl.close") {
          this.walkExpr(e.args[0]!);
          code.call(this.hev.rlCloseHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "rl.onClose") {
          const cbType = e.args[1]!.type;
          if (cbType.kind !== "func" || cbType.rest === true || cbType.params.length !== 0) {
            this.refuse("libCall:rl.onClose:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          const pair = this.closSigFor(cbType, e.loc);
          if (pair === null || pair.clos !== this.closPairFor([], []).clos) {
            this.refuse("libCall:rl.onClose:unexpected-callback-shape", e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.hev.rlOnCloseHelper());
          return;
        }
        if (this.emitBigLibCall(e)) return;
        if (this.emitCryptoLibCall(e)) return;
        if (this.emitZlibLibCall(e)) return;
        if (this.emitTlsLibCall(e)) return;
        if (this.emitDgramLibCall(e)) return;
        if (this.emitHttpLibCall(e)) return;
        if (this.emitNetLibCall(e)) return;
        if (this.emitBufferLibCall(e)) return;
        if (this.emitTailLibCall(e)) return;
        if (this.emitTimerCall(e)) return;
        if (this.emitDcLibCall(e)) return;
        if (this.emitEmitterLibCall(e)) return;
        if (this.emitStreamLibCall(e)) return;
        if (this.emitAssertLibCall(e)) return;
        if (this.emitUrlLibCall(e)) return;
        if (this.emitQsLibCall(e)) return;
        // INC-27 U1: symbol construction, toString, the description
        // accessor, and the Symbol.for registry (sym.for / sym.keyFor).
        if (e.fn === "sym.new") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.newNamed());
          return;
        }
        if (e.fn === "sym.newAnon") {
          code.call(this.syms.newAnon());
          return;
        }
        if (e.fn === "sym.toString") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.toStringHelper());
          return;
        }
        if (e.fn === "sym.desc") {
          // Result is the interned `string | undefined` union (ir/
          // validate.ts's own comment on this signature) — built INLINE
          // here, the map `get` intrinsic's own precedent
          // (emitMapIntrinsic's "get" case), never through a helper
          // function: structGet the DESC field directly, then wrap null
          // -> the union's undefined arm, non-null -> its string arm.
          if (e.type.kind !== "union") throw new Error("emitter bug: sym.desc result is not a union");
          const undefTag = this.undefinedArmTag(e.type.unionId);
          if (undefTag < 0) throw new Error("emitter bug: sym.desc union lacks its undefined arm");
          const valueTag = this.unionArmTag(e.type.unionId, STRING);
          if (valueTag < 0) throw new Error("emitter bug: sym.desc union lacks its string arm");
          const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
          if (armSt === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(this.syms.structType(), this.syms.descField());
          const d = this.acquireScratch(this.strRef);
          code.localSet(d);
          code.localGet(d);
          code.refIsNull();
          this.openIfResult(this.unions.baseRef());
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(d);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.strRef, d);
          return;
        }
        if (e.fn === "sym.for") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.forHelper());
          return;
        }
        if (e.fn === "sym.keyFor") {
          // The IDENTICAL shape as sym.desc just above, over the KEY
          // field instead of DESC: a registered symbol's `key` is set
          // once, at `Symbol.for`'s own miss-path construction, and never
          // read back through the registry itself — the struct already
          // carries its own answer.
          if (e.type.kind !== "union") throw new Error("emitter bug: sym.keyFor result is not a union");
          const undefTag = this.undefinedArmTag(e.type.unionId);
          if (undefTag < 0) throw new Error("emitter bug: sym.keyFor union lacks its undefined arm");
          const valueTag = this.unionArmTag(e.type.unionId, STRING);
          if (valueTag < 0) throw new Error("emitter bug: sym.keyFor union lacks its string arm");
          const armSt = this.unionArmStruct(e.type.unionId, valueTag, e.loc);
          if (armSt === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.args[0]!);
          code.structGet(this.syms.structType(), this.syms.keyField());
          const k = this.acquireScratch(this.strRef);
          code.localSet(k);
          code.localGet(k);
          code.refIsNull();
          this.openIfResult(this.unions.baseRef());
          code.globalGet(this.unions.unitGlobal(undefTag));
          code.else_();
          code.i32Const(valueTag);
          code.localGet(k);
          code.structNew(armSt);
          this.close();
          this.releaseScratch(this.strRef, k);
          return;
        }
        this.refuse(`libCall:${e.fn}`, e.loc);
        code.unreachable();
        return;

      /* The UTF-16-exact string method surface, direct over the faithful
       * (array i16) storage (strings.ts — scr_string.c's clamps with the
       * UTF-8 walking deleted). toLowerCase/toUpperCase route through
       * casing.ts — ECMA Default Case Conversion via the ported libunicode
       * tables (increment 20 stage B; stage A landed the builder gated
       * behind this same refusal, closed until the full surface's pin
       * suite was green). */
      case "strIntrinsic": {
        if (e.undefOob !== undefined && this.undefSlots) {
          // Unit U (SEMANTICS.md S119): s[i] / s.at(i) past the end.
          const { undefOob: mode, ...plain } = e;
          this.walkExpr(plain as WExpr);
          const r = this.acquireScratch(this.strRef);
          code.localTee(r);
          code.arrayLen();
          code.i32Eqz();
          if (mode === "index") {
            const x = this.acquireScratch(F64);
            this.walkExpr(e.args[0]! as WExpr);
            code.localTee(x);
            code.localGet(x);
            code.f64Trunc();
            code.f64Ne();
            code.i32Or();
            this.releaseScratch(F64, x);
          }
          this.openIfResult(this.strRef);
          code.refNull(this.strType);
          code.else_();
          code.localGet(r);
          this.close();
          this.releaseScratch(this.strRef, r);
          return;
        }
        const m = e.method;
        // Captured before the switch: with every `m` member now handled
        // by an explicit case (toLowerCase/toUpperCase joined the rest
        // this stage), the switch is fully exhaustive over `e`'s
        // discriminated-union type too, so `e` itself narrows to `never`
        // in the default arm below — `e.loc` there would not typecheck.
        const loc = e.loc;
        if (m === "length") {
          // O(1) on either shape (strings unit S2): never flattens.
          this.emitStrValueLength(e.receiver);
          code.f64ConvertI32S();
          return;
        }
        if (this.strViewsLive && VIEW_PRODUCER_METHODS.has(m)) {
          // VALUE position (walkExpr took the flat form): a view at 13
          // units or more (strings unit S3, slices.ts).
          this.emitSliceOp(e, true);
          return;
        }
        // The window readers take the receiver's value when it may be a
        // view (strings unit S3): read in place, never materialised.
        const recv = this.strViewsLive && VIEW_READER_METHODS.has(m) ? this.walkWindowOperand(e.receiver) : (this.walkExpr(e.receiver), "flat" as const);
        const v = recv === "value";
        const wf: WinForm = recv === "window" ? "W" : "V";
        const argOr = (i: number, dflt: number): void => {
          const a = e.args[i];
          if (a !== undefined) this.walkExpr(a);
          else code.f64Const(dflt);
        };
        switch (m) {
          case "charCodeAt":
          case "charAt":
          case "cpAt": {
            const flatH = m === "charCodeAt" ? this.strs.charCodeAt() : m === "charAt" ? this.strs.charAt() : this.strs.cpAt();
            if (recv === "window") {
              this.walkExpr(e.args[0]!);
              code.call(m === "charCodeAt" ? this.slices.charCodeAt("W") : m === "charAt" ? this.slices.charAt("W") : this.slices.cpAt("W"));
              return;
            }
            if (!v) {
              this.walkExpr(e.args[0]!);
              code.call(flatH);
              return;
            }
            // A value receiver (strings unit S3): the flat test inlined —
            // a flat array takes the flat helper, only a view or a rope
            // the window helper (a lexer's charCodeAt loop pays a test,
            // not a call into the dispatch).
            const viewH = m === "charCodeAt" ? this.slices.charCodeAt() : m === "charAt" ? this.slices.charAt() : this.slices.cpAt();
            const r = this.acquireScratch(STR_VAL);
            code.localSet(r);
            const x = this.acquireScratch(F64);
            this.walkExpr(e.args[0]!);
            code.localSet(x);
            emitIfFlat(
              code,
              this.strType,
              r,
              m === "charCodeAt" ? F64 : this.strRef,
              () => {
                code.localGet(x);
                code.call(flatH);
              },
              () => {
                code.localGet(x);
                code.call(viewH);
              },
            );
            this.releaseScratch(F64, x);
            this.releaseScratch(STR_VAL, r);
            return;
          }
          case "indexOf":
            this.walkExpr(e.args[0]!);
            argOr(1, 0);
            code.call(recv !== "flat" ? this.slices.indexOf(wf) : this.strs.indexOf());
            return;
          case "includes":
            // The position form is indexOf's clamp exactly (the spec
            // routes both through StringIndexOf): found ⇔ index != -1.
            this.walkExpr(e.args[0]!);
            argOr(1, 0);
            code.call(recv !== "flat" ? this.slices.indexOf(wf) : this.strs.indexOf());
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "startsWith":
            // The prefix match IS matchAt anchored at 0.
            this.walkExpr(e.args[0]!);
            code.i32Const(0);
            code.call(recv !== "flat" ? this.slices.matchAt(wf) : this.strs.matchAt());
            return;
          case "endsWith":
            this.walkExpr(e.args[0]!);
            code.call(recv !== "flat" ? this.slices.endsWith(wf) : this.strs.endsWith());
            return;
          case "slice":
            argOr(0, 0);
            argOr(1, Number.POSITIVE_INFINITY);
            code.call(this.strs.slice());
            return;
          case "substring":
            this.walkExpr(e.args[0]!);
            argOr(1, Number.POSITIVE_INFINITY);
            code.call(this.strs.substring());
            return;
          case "repeat":
            this.walkExpr(e.args[0]!);
            code.call(this.strs.repeat());
            this.emitPendingCheck();
            return;
          case "trim":
            code.call(this.strs.trim("both"));
            return;
          case "trimStart":
            code.call(this.strs.trim("start"));
            return;
          case "trimEnd":
            code.call(this.strs.trim("end"));
            return;
          case "split":
            this.walkExpr(e.args[0]!);
            code.call(this.strs.split());
            return;
          case "padStart":
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.i32Const(1);
            code.call(this.strs.pad());
            return;
          case "padEnd":
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.i32Const(0);
            code.call(this.strs.pad());
            return;
          case "isWellFormed":
            code.call(this.strs.isWellFormed());
            return;
          case "toWellFormed":
            code.call(this.strs.toWellFormed());
            return;
          case "localeCompare":
            // ICU's root collation (collation.ts, SEMANTICS.md S120)
            this.walkExpr(e.args[0]!);
            code.call(this.collation.compare());
            code.f64ConvertI32S();
            return;
          case "localeCompareBase":
            // the same collation at primary strength ({ sensitivity: "base" })
            this.walkExpr(e.args[0]!);
            code.call(this.collation.compare(true));
            code.f64ConvertI32S();
            return;
          case "toLowerCase":
            code.call(this.casing.toLowerCase());
            return;
          case "toUpperCase":
            code.call(this.casing.toUpperCase());
            return;
          default: {
            const rest: never = m;
            void rest;
            this.refuse(`strIntrinsic:${String(m)}`, loc);
            code.unreachable();
            return;
          }
        }
      }

      /* Runtime tests on a catch binding: the primitive tests compare the
       * snapshot's kind tag (exactly what typeof observes); instanceof
       * tests an OBJ payload's class id against the BUILTIN error table —
       * the throw:class gate keeps every other class out of the cell, so
       * the id space is closed and %Error is simply "any OBJ". */
      case "caughtTest": {
        const exc = this.exc();
        if (e.test === "instanceof") {
          // ANY class: the test reads the interval the CELL recorded, so
          // it needs no struct and no vt — a standalone class answers
          // here exactly as a hierarchy member does.
          const meta = this.classes.meta(e.className ?? "");
          if (meta === undefined) {
            this.refuse(`caughtTest:instanceof:${e.className ?? "?"}`, e.loc);
            code.unreachable();
            return;
          }
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.value);
          code.localSet(c);
          this.emitCaughtIsClass(meta, c);
          this.releaseScratch(this.caughtRef(), c);
          if (e.negated === true) code.i32Eqz();
          return;
        }
        this.walkExpr(e.value);
        code.structGet(exc.caughtT, 0);
        code.i32Const(e.test === "number" ? EXC_F64 : e.test === "boolean" ? EXC_BOOL : EXC_STR);
        if (e.negated === true) code.i32Ne();
        else code.i32Eq();
        return;
      }

      /* Checker-trusted payload extraction (the frontend emits it only
       * under a proven test, so the read is kind-unchecked — the caught
       * analog of unionNarrow). Any class extracts as its OWN struct: the
       * builtin errors share errT, everything else casts to its own, and
       * the guard that proved the class is what makes the cast honest. */
      case "caughtNarrow": {
        const exc = this.exc();
        const t = e.type;
        if (t.kind === "f64") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 1);
          return;
        }
        if (t.kind === "bool") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 1);
          code.f64Const(0);
          code.f64Ne();
          return;
        }
        if (t.kind === "string") {
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 2);
          emitFlatCast(code, this.strType);
          return;
        }
        if (t.kind === "object") {
          const info = this.classInfo(t.className, e.loc);
          if (info === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.value);
          code.structGet(exc.caughtT, 2);
          code.refCast(info.struct);
          return;
        }
        // Every OBJECT narrowing is handled above, so what reaches here
        // is a payload kind with no catch-side representation at all.
        this.refuse(`caughtNarrow:${t.kind}`, e.loc);
        code.unreachable();
        return;
      }

      /* CHECKED payload extraction (`e as Error` — the `(e as Error).message`
       * idiom): the instanceof guard passes the payload through, every
       * other payload throws the catchable TypeError naming the class,
       * scr_caught_check_obj's message exactly (SEMANTICS.md S009 — Node
       * erases the cast). may-throw.ts seeds this node like a `throw`, so
       * the callers' pending checks come free. */
      case "caughtCheck": {
        const meta = this.classes.meta(e.className);
        const checked = this.classInfo(e.className, e.loc);
        if (meta === undefined || checked === null) {
          this.refuse("caughtCheck:class", e.loc);
          code.unreachable();
          return;
        }
        const exc = this.exc();
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(e.value);
        code.localSet(c);
        this.emitCaughtIsClass(meta, c);
        this.openIfResult({ kind: "ref", nullable: true, typeIndex: checked.struct });
        // The interval guard just proved the class, so the cast is honest.
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refCast(checked.struct);
        code.else_();
        // GH #86 review (SEMANTICS.md S009, S122): Node erases `as`, so a
        // failed checked cast is a check Node never makes — it ENDS the
        // program. The '%' prefix is on RUNTIME class names only — a user
        // class keeps its own spelling (the C emitter's conditional strip).
        const castMsg = `caught value is not an instance of ${e.className.startsWith("%") ? e.className.slice(1) : e.className} (checked cast)`;
        this.emitFenceFatal(code, (x) => this.pushStrLitInto(x, castMsg), "SC1100");
        this.close();
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /* Static → checked-dynamic conversion: the C emitter's per-type
       * to-dyn walkers (sc_td_N, emit-walkers.ts), SCALAR arms. C
       * allocates a node per conversion; here the box is a `struct.new`
       * and the two unit conversions are the interned immortals, so
       * `dynFrom(undefined)` — by far the commonest form, since every
       * uninitialized implicit-any `let` lowers to one — costs a single
       * `global.get`. Composite sources need the deep walkers and
       * function sources the per-signature call thunks; each refuses
       * under its OWN name so the census names the shape that is missing,
       * not just "dynFrom". */
      case "dynFrom": {
        const vt = e.value.type;
        if (this.undefSlots && (vt.kind === "f64" || vt.kind === "bool" || vt.kind === "string") && mayBeSlotUndef(e.value as WExpr)) {
          // Unit U (SEMANTICS.md S119): the slot's undefined crosses as the
          // dynamic undefined — through the helper, which tests for it.
          const h = this.dynFromHelper(vt, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          if (vt.kind === "string") this.walkValue(e.value);
          else this.walkExpr(e.value);
          code.call(h);
          return;
        }
        switch (vt.kind) {
          case "f64":
            this.dyn.boxNum(code, () => this.walkExpr(e.value));
            return;
          case "symbol":
            // a symbol boxes by reference (DK.SYMBOL: identity is the $sym)
            this.dyn.boxSym(code, () => this.walkExpr(e.value));
            return;
          case "bool":
            // A literal boxes to the interned instance: BOOL identity is
            // by VALUE (scr_dyn_strict_eq), so sharing is unobservable.
            if (e.value.kind === "boolLit") {
              code.globalGet(this.dyn.boolGlobal(e.value.value));
              return;
            }
            this.dyn.boxBool(code, () => this.walkExpr(e.value));
            return;
          case "string":
            this.dyn.boxStr(code, () => this.walkExpr(e.value));
            return;
          case "undefinedT":
          case "nullT": {
            // A unit VALUE is the literal and nothing else (nodes.ts: the
            // unit kinds live in union arms, and bare they are unitLit),
            // so there is no operand to evaluate — the conversion IS the
            // interned box. A unit-typed expression of any other shape
            // would have effects to run first, so it stays refused.
            if (e.value.kind !== "unitLit") {
              this.refuse(`dynFrom:${vt.kind}-expr`, e.loc);
              code.unreachable();
              return;
            }
            code.globalGet(vt.kind === "nullT" ? this.dyn.nullGlobal() : this.dyn.undefinedGlobal());
            return;
          }
          case "dyn":
            // Already dyn — the walkers' identity arm (a retain in C).
            this.walkExpr(e.value);
            return;
          case "object":
          case "record":
          case "array":
          case "union":
          case "promise":
          case "bytes":
          case "bigint":
          // INC-29 U1: a node:net Socket / Server, boxed by reference
          // (emitDynFromBody's own arm; refused outside a net module).
          case "netSocket":
          case "netServer":
          case "httpReq":
          case "httpRes":
          case "httpClientReq":
          case "procStream": {
            // The composite conversion is a per-typeKey WALKER (the C
            // emitter's sc_td_N): a deep copy for the structured kinds, a
            // reference box for a promise, the `%error` encoding for an
            // error instance — and, for bytes<u8> specifically, an ALIAS
            // rather than a copy (SEMANTICS.md S014's registered
            // exception; emitDynFromBody's own case has the full story).
            if (e.isBuffer === true && vt.kind === "bytes" && vt.elem === "u8") {
              this.emitBufferDynBox(e.value);
              return;
            }
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "func": {
            // The function boundary, IN direction. The closure comes from
            // walking the VALUE — the interned per-function global, or a
            // capturing env's struct.new — and never from the calling
            // ABI's dead ref.null argument (the boundary section's
            // hazard: two boxes over a null closure compare EQUAL).
            const box = this.dynFnBox(vt, e.loc);
            if (box === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            // The name for `f.name` and the error texts. SEMANTICS.md
            // S020: `fnName` is the spelling of the BINDING this box is
            // built from, not the function's defined name, so an ALIAS or
            // a factory result carries the wrong one — Node fixes a name
            // at definition and never re-infers it. An anonymous value
            // stores NULL rather than "" — keyGet is where the empty
            // string appears, at read time.
            if (e.fnName !== undefined && e.fnName !== "") this.pushStrLitInto(code, e.fnName);
            else code.refNull(this.strType);
            if (e.srcText !== undefined) this.pushStrLitInto(code, e.srcText);
            else code.refNull(this.strType);
            code.i32Const(e.fnProto ?? 0);
            code.i32Const(e.fnLength ?? this.declaredArity(vt));
            code.call(box);
            return;
          }
          default:
            this.refuse(`dynFrom:${vt.kind}`, e.loc);
            code.unreachable();
            return;
        }
      }

      /* CHECKED extraction from a dyn value (`u as number`): the C
       * emitter's per-type check walkers (sc_dc_N), SCALAR arms. The kind
       * must match EXACTLY — no coercions — and a mismatch renders
       * "expected <want> at <path>, got <kind>" and throws the catchable
       * TypeError (SEMANTICS.md S009: `as` erases in Node and validates on
       * every tsinter backend, so the failure texts have no oracle but the
       * C emitter's). may-throw.ts seeds this node like a `throw`, so the
       * callers' pending checks come free. */
      case "dynCheck": {
        const t = e.type;
        if (t.kind === "dyn") {
          // An `unknown` target (a dyn record field): the subtree passes
          // through unvalidated — nothing to check, nothing to build.
          this.walkExpr(e.value);
          return;
        }
        const want =
          t.kind === "f64" ? { desc: "number", kind: DK.NUM, val: F64 }
          : t.kind === "bool" ? { desc: "boolean", kind: DK.BOOL, val: I32 }
          : t.kind === "string" ? { desc: "string", kind: DK.STR, val: this.strRef }
          : null;
        if (want === null) {
          if (
            t.kind === "record" ||
            t.kind === "array" ||
            t.kind === "union" ||
            t.kind === "func" ||
            t.kind === "bytes" ||
            t.kind === "bigint" ||
            // a symbol unwraps by reference (DK.SYMBOL's payload)
            t.kind === "symbol" ||
            // The %Error extraction after an `instanceof Error` narrow
            // (INC-27 U5); no other class reaches here from the frontend
            // (TypeError/RangeError narrows are board #189's front-end
            // error, user classes a named front-end refusal), and any
            // that did keeps refusing below.
            (t.kind === "object" && t.className === "%Error")
          ) {
            // The composite extraction is a per-typeKey WALKER (the C
            // emitter's sc_dc_N). It returns normally with the cell set on
            // failure — unlike the scalar path, which unwinds inline — so
            // the call site owns the pending check. A FUNC target rides
            // the same walker: it either unwraps the identical signature's
            // closure or mints the adapter, and only the kind guard throws.
            // A bytes<u8> target ALIASES rather than copies (SEMANTICS.md
            // S014's registered exception; emitDynCheckBody's own case has
            // the full story).
            const h = this.dynCheckHelper(t, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.refNull(this.dyn.pathT()); // the ROOT path: `$`
            code.call(h);
            this.emitPendingCheck();
            return;
          }
          this.refuse(`dynCheck:${t.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynT = this.dyn.dynT();
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        code.localSet(d);
        code.localGet(d);
        code.structGet(dynT, DYN_KIND);
        code.i32Const(want.kind);
        code.i32Eq();
        this.openIfResult(want.val);
        code.localGet(d);
        if (t.kind === "string") {
          code.structGet(dynT, DYN_REF);
          emitFlatCast(code, this.strType);
        } else {
          code.structGet(dynT, DYN_NUM);
          if (t.kind === "bool") {
            code.f64Const(0);
            code.f64Ne();
          }
        }
        code.else_();
        // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
        if (this.undefSlots) {
          code.localGet(d);
          code.structGet(dynT, DYN_KIND);
          code.i32Const(DK.UNDEF);
          code.i32Eq();
          this.openIfResult(want.val);
          if (t.kind === "string") code.refNull(this.strType);
          else this.emitSlotUndef(t, e.loc);
          code.else_();
        }
        // The ROOT path (`$`): a scalar target names the whole value.
        // Nested walkers push real path nodes (stage 2) — the type and
        // its renderer exist now so that the message grammar is settled
        // before anything builds one.
        code.refNull(this.dyn.pathT());
        this.pushStrLit(want.desc);
        code.localGet(d);
        code.call(this.dyn.checkFail());
        // The unwind leaves the arm unreachable — wasm's polymorphic
        // stack supplies the block's result type from here.
        this.emitUnwind();
        if (this.undefSlots) this.close();
        this.close();
        this.releaseScratch(dynRef, d);
        return;
      }

      /* The type-independent keyed read on a dyn value (`pkg.name`,
       * `pkg["k"]`, a `?.` chain step). A missing member answers THE
       * undefined immortal — JS's own-property answer, so prototype names
       * like `toString` read undefined too — while a nullish RECEIVER
       * throws Node's catchable TypeError naming the key, unless the step
       * is optional. may-throw.ts seeds this node, so the callers' pending
       * checks come free; the check here is for the throw inside. */
      case "dynKeyGet": {
        this.walkExpr(e.value);
        if (e.key.kind === "strLit" && e.key.value === "constructor") {
          // GH #135: the class of an error, a primitive or an array.
          code.call(this.ctorGetHelper(this.ctorKeepsUndefined(e.loc), e.optional === true, e.loc));
          this.emitPendingCheck();
          return;
        }
        if (e.key.kind === "strLit" && icCacheableKey(e.key.value)) {
          // U8b: a literal key reads through the site's shape cache.
          this.emitIcGet(code, e.key.value, e.optional === true, this.scratchLocals());
          this.emitPendingCheck();
          return;
        }
        this.walkExpr(e.key);
        this.guardDynKeyTop(e.key);
        code.i32Const(e.optional === true ? 1 : 0);
        code.call(this.dyn.keyGet());
        this.emitPendingCheck();
        return;
      }

      /* `"k" in u`: a kind-guarded PRESENCE answer with the key known at
       * compile time, so the array arm folds to a constant or a single
       * length compare — the C emitter's inline lowering, one for one.
       * Nothing allocates and nothing throws (the `in` operator's own
       * TypeError on primitives is checker-unreachable: tsc admits `in`
       * only on object-typed operands). A member holding undefined still
       * answers true — the tree stores presence — and an INHERITED name
       * answers false, which is SEMANTICS.md S015's stance reaching the
       * presence operator. */
      case "dynHasKey": {
        const d = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.value);
        code.localSet(d);
        // GH #238 (review): a literal-key `in` on an error prototype object
        this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'in' on");
        // Unit I: a dynamic typed array answers `in` with the key known at
        // compile time: a canonical index by a length compare, a
        // TypedArray.prototype name true (Node's HasProperty), any other
        // spelling false. Object.hasOwn takes hasOwn's named fence.
        const typedK = this.typedDynLive ? this.acquireScratch(I32) : -1;
        if (typedK >= 0) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.localSet(typedK);
          this.dyn.isTyped(code, d, typedK);
          this.openIfResult(I32);
          const tIdx = /^(0|[1-9][0-9]*)$/.test(e.key) ? Number(e.key) : null;
          if (tIdx !== null && tIdx <= Number.MAX_SAFE_INTEGER) {
            this.dyn.typedLength(code, d);
            code.f64Const(tIdx);
            code.f64Gt();
          } else {
            code.i32Const(DynBuilder.TYPED_IN_NAMES.has(e.key) ? 1 : 0);
          }
          code.else_();
        }
        // INC-29 U1 (review): `in` on a net handle is fenced (SEMANTICS.md
        // S087 (f)) — the handle's members are not a table to ask. Only in
        // a module that boxes handles; the may-throw view reads dynHasKey
        // as throwing there, and the pending check follows below.
        if (this.bigModule) {
          // `"k" in 5n`: V8's TypeError (the right operand is no object)
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.BIGINT);
          code.i32Eq();
          this.openIf();
          this.emitSetCellError(code, "%TypeError", "TypeError", (c2) => {
            this.pushStrLitInto(c2, `Cannot use 'in' operator to search for '${e.key}' in `);
            c2.localGet(d);
            c2.structGet(this.dyn.dynT(), DYN_REF);
            c2.refCast(this.big.bigType);
            c2.call(this.big.toStr10());
            c2.call(this.concatHelper());
          }, null);
          this.emitUnwind();
          this.close();
        }
        const handleIn = (this.netModule || this.fetchModule || this.procStreamModule) && this.dyn.handleLive();
        // `"columns" in process.stdout` (clack's getColumns): a process
        // stream answers its own members (psInFn); every other value takes
        // the arms below.
        const psIn = handleIn && this.procStreamModule;
        if (psIn) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.HANDLE);
          code.i32Eq();
          this.psIsStream(code, d);
          code.i32And();
          this.openIfResult(I32);
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.psInFn());
          code.else_();
        }
        if (handleIn) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.HANDLE);
          code.i32Eq();
          code.ifVoid();
          this.emitFenceFatal(code, (c2) => this.pushStrLitInto(c2, `'in' or Object.hasOwn on a ${this.dyn.handleNoun()} is not supported yet`), null);
          code.end();
        }
        code.localGet(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        this.openIfResult(I32);
        // A class-instance view: its prototype's methods and getters are
        // `in` it, as in Node (class-views.ts; the snapshot below holds
        // the own fields only).
        const viewKey = this.dyn.viewsLive ? this.acquireScratch(this.strRef) : -1;
        if (viewKey >= 0) {
          this.pushStrLit(e.key);
          code.localSet(viewKey);
          this.dyn.classViewHasMember(code, d, viewKey);
          this.openIfResult(I32);
          code.i32Const(1);
          code.else_();
        }
        // GH #191: a mirrored error's prototype method or accessor is `in`
        // it (its own members are entries).
        const mirrored = this.dyn.errViewLive;
        if (mirrored) {
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errViewKind());
          code.f64Const(3);
          code.f64Eq();
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errViewKind());
          code.f64Const(5);
          code.f64Eq();
          code.i32Or();
          this.openIfResult(I32);
          code.i32Const(1);
          code.else_();
        }
        // SEMANTICS.md S138: a prototype member an Error subclass declares
        // is `in` it in Node; its encoding lacks it — a named stop.
        if (this.errProtoNames().size > 0) {
          this.dyn.objPayload(code, (c) => c.localGet(d));
          this.pushStrLit(e.key);
          code.call(this.dyn.errProtoFence());
        }
        this.dyn.objPayload(code, (c) => c.localGet(d));
        this.pushStrLit(e.key);
        // Unit A2: an accessor member is present (the raw lookup), and a
        // linked island object answers through its prototype chain —
        // `in` is HasProperty, as in Node.
        code.call(this.accessorsLive || this.objCreateLive ? this.dyn.memberLookup() : this.dyn.objGet());
        code.refIsNull();
        code.i32Eqz();
        if (this.builtinObjLive && DynBuilder.BUILTIN_PROTO_NAMES.has(e.key)) {
          // GH #183/#185: an untyped container's prototype members are `in`
          // it, as in Node.
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.dyn.builtinProtoHas());
          code.i32Or();
        }
        if (this.regexIslandLive && e.key === "lastIndex") {
          // Unit F1: an island RegExp's lastIndex is an own data property.
          this.dyn.objPayload(code, (c) => c.localGet(d));
          code.refTest(this.dyn.objRegexT());
          code.i32Or();
        }
        if (mirrored) this.close();
        if (viewKey >= 0) {
          this.close();
          this.releaseScratch(this.strRef, viewKey);
        }
        code.else_();
        // The FUNC arm, which the C emitter's inline lowering lacks: a
        // boxed function owns exactly `name` and `length` — keyGet's arm
        // and hasOwn's, asked a third way. Answering false for them would
        // contradict S015's own rule (the presence operator answers like
        // the own-member read) at the one kind whose members the runtime
        // models; `"call" in f` still answers false, because `call` is
        // INHERITED, which is what S015 actually registers.
        // GH #86 review: the FUNC arm asks hasOwn — name, length, the
        // function's own property table (`f.x = 1`), and `prototype`'s
        // named fence (the box does not record a constructor).
        const pushFuncArm = (): void => {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.FUNC);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(d);
          this.pushStrLit(e.key);
          code.call(this.dyn.hasOwn());
          code.else_();
          code.i32Const(0);
          this.close();
        };
        // The ARRAY arm: "length" is always there, a canonical index is
        // there when it is in range, and no other spelling ever is.
        const arrIdx = /^(0|[1-9][0-9]*)$/.test(e.key) ? Number(e.key) : null;
        if (e.key === "raw" && this.tplLive) {
          // Unit A2: a tag call's strings array owns `raw` (S080: its raw
          // array, a `$dynTpl` box holding the undefined immortal, does not).
          code.localGet(d);
          code.refTest(this.dyn.tplT());
          this.openIfResult(I32);
          code.localGet(d);
          code.refCast(this.dyn.tplT());
          code.structGet(this.dyn.tplT(), 3);
          code.globalGet(this.dyn.undefinedGlobal());
          code.refEq();
          code.i32Eqz();
          code.else_();
          pushFuncArm();
          this.close();
        } else if (e.key !== "length" && (arrIdx === null || arrIdx > Number.MAX_SAFE_INTEGER)) {
          pushFuncArm();
        } else {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.ARR);
          code.i32Eq();
          this.openIfResult(I32);
          if (e.key === "length") {
            code.i32Const(1);
          } else if (arrIdx! < 2 ** 31 - 1) {
            // GH #86 review: an in-range index asks hasOwn, which answers a
            // hole (a null slot) false and fences over an index that may
            // be one (SEMANTICS.md S016, S119 (b)).
            code.localGet(d);
            this.pushStrLit(e.key);
            code.call(this.dyn.hasOwn());
          } else {
            this.dyn.arrLen(code, (c) => this.dyn.arrPayload(c, (x) => x.localGet(d)));
            code.f64ConvertI32U();
            code.f64Const(arrIdx!);
            code.f64Gt();
          }
          code.else_();
          pushFuncArm();
          this.close();
        }
        this.close();
        if (psIn) this.close();
        if (typedK >= 0) {
          this.close();
          this.releaseScratch(I32, typedK);
        }
        if (e.negated === true) code.i32Eqz();
        this.releaseScratch(this.dyn.dynRef(), d);
        if (handleIn) this.emitPendingCheck();
        return;
      }

      /* Strict equality where at least one side is dyn. Both operands
       * evaluate in SOURCE order (JS's), the dyn side is found by TYPE,
       * and the compare is a kind test plus a payload compare — f64.eq
       * for numbers (NaN false, ±0 equal, both JS-exact), content for
       * strings. Two dyn operands run the whole-dyn equality instead
       * (scalars by value, units by kind, the reference kinds by node
       * identity). Nothing allocates, nothing throws. */
      case "dynScalarEq": {
        const dynLeft = e.left.type.kind === "dyn";
        const scalarT = dynLeft ? e.right.type : e.left.type;
        const st = scalarT.kind === "dyn" ? "dyn" : scalarT.kind;
        const sType = st === "f64" ? F64 : st === "bool" ? I32 : st === "string" ? this.strRef : this.dyn.dynRef();
        const d = this.acquireScratch(this.dyn.dynRef());
        const s = this.acquireScratch(sType);
        // Source order: whichever side is written first is evaluated
        // first, and only then does the compare pick them apart.
        this.walkExpr(e.left);
        code.localSet(dynLeft ? d : s);
        this.walkExpr(e.right);
        code.localSet(dynLeft ? s : d);
        if (st === "dyn") {
          code.localGet(dynLeft ? d : s);
          code.localGet(dynLeft ? s : d);
          code.call(this.dyn.strictEq());
        } else {
          const kind = st === "f64" ? DK.NUM : st === "bool" ? DK.BOOL : DK.STR;
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(kind);
          code.i32Eq();
          this.openIfResult(I32);
          if (st === "f64") {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.localGet(s);
            code.f64Eq();
          } else if (st === "bool") {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_NUM);
            code.f64Const(0);
            code.f64Ne();
            code.localGet(s);
            code.i32Eq();
          } else {
            code.localGet(d);
            code.structGet(this.dyn.dynT(), DYN_REF);
            emitFlatCast(code, this.strType);
            code.localGet(s);
            code.call(this.strEqHelper());
          }
          code.else_();
          code.i32Const(0);
          this.close();
        }
        if (e.negated === true) code.i32Eqz();
        this.releaseScratch(sType, s);
        this.releaseScratch(this.dyn.dynRef(), d);
        return;
      }

      /* RequireObjectCoercible with V8's destructuring TypeError. Both
       * halves of the message are compile-time (the SOURCE spelling of
       * the receiver, and the pattern's first property when there is
       * one); only the "undefined."/"null." tail is a runtime choice, so
       * the two whole strings intern as literals and the kind picks. The
       * value passes through unchanged. */
      case "dynDestrCheck": {
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") {
          this.refuse(`dynDestrCheck:${e.value.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        // jsval ≡ dyn (increment 21): the island's own destructuring
        // guard is engine-thrown natively, but on this tier a jsval
        // source IS already a dyn box — validate.ts:1785 admits it and
        // requires e.type to match e.value.type, so the kind-tag test +
        // V8 message build below (already dyn-generic) applies verbatim.
        const head =
          e.firstProp === undefined
            ? `Cannot destructure '${e.spelling}' as it is `
            : `Cannot destructure property '${e.firstProp}' of '${e.spelling}' as it is `;
        const d = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.value);
        code.localTee(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        const k = this.acquireScratch(I32);
        code.localTee(k);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        code.localGet(k);
        code.i32Const(DK.NULL);
        code.i32Eq();
        code.i32Or();
        this.openIf();
        code.localGet(k);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        this.openIfResult(this.strRef);
        this.pushStrLit(`${head}undefined.`);
        code.else_();
        this.pushStrLit(`${head}null.`);
        this.close();
        const msg = this.acquireScratch(this.strRef);
        code.localSet(msg);
        this.emitSetCellError(code, "%TypeError", "TypeError", (c) => c.localGet(msg), null);
        this.emitUnwind();
        this.releaseScratch(this.strRef, msg);
        this.close();
        code.localGet(d);
        this.releaseScratch(I32, k);
        this.releaseScratch(this.dyn.dynRef(), d);
        return;
      }

      /* GetIterator plus the first N steps, as array destructuring sees
       * it: a fresh dyn array of exactly `count` elements, undefined past
       * the end. The empty pattern passes 0 and keeps only the
       * validation. Non-iterables throw V8's wording. */
      case "dynIterN": {
        if (e.value.type.kind !== "dyn" && e.value.type.kind !== "jsval") {
          this.refuse(`dynIterN:${e.value.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        // jsval ≡ dyn (increment 21): dyn.iterN() drains the source by
        // its runtime kind tag, agnostic of the static "dyn" vs "jsval"
        // label — an island-origin value iterates through the SAME
        // dyn.iterN() family the checked-dynamic for-of desugar uses.
        this.walkExpr(e.value);
        code.i32Const(e.count);
        code.call(this.dyn.iterN());
        this.emitPendingCheck();
        return;
      }

      /* The JS-lane dyn LITERALS: a mixed-element array and an object
       * whose keys may be runtime values. Both build the tree directly —
       * their elements and values are already dyn, so there is no
       * conversion, only construction. Neither throws. */
      case "dynArrLit": {
        const a = this.acquireScratch(this.dyn.arrRef());
        emitDynArrLit(this.dyn, code, this.vecs.newLen(this.dynVecInfo()), a, e.elems, e.holes, (el) => this.walkExpr(el));
        this.releaseScratch(this.dyn.arrRef(), a);
        return;
      }

      case "dynObjLit": {
        const o = this.acquireScratch(this.dyn.objRef());
        if (e.builtin !== undefined) {
          // GH #183/#185: an untyped Map / WeakMap / WeakSet carries the
          // typed table its entries live in.
          const weakSet = e.builtin === "WeakSet";
          const info = this.builtinTableInfo(weakSet);
          this.dyn.pushNewBuiltinObj(code, BUILTIN_OBJ_PROTO[e.builtin], (c) => c.call(this.maps.new_(info)));
        } else if (this.emitLitShaped(e.fields ?? [], o)) {
          // U8c: built through the site's final shape (lit-shape.ts).
          this.dyn.boxObj(code, (c) => c.localGet(o));
          this.releaseScratch(this.dyn.objRef(), o);
          return;
        } else {
          this.dyn.pushNewObj(code, false);
        }
        code.localSet(o);
        // Entries evaluate KEY then VALUE in SOURCE order (JS's
        // object-literal evaluation order); later duplicate keys win,
        // which is objPut's own rule.
        for (const f of e.fields ?? []) {
          code.localGet(o);
          this.walkExpr(f.key);
          this.walkExpr(f.value);
          code.call(this.dyn.objPut());
        }
        this.dyn.boxObj(code, (c) => c.localGet(o));
        this.releaseScratch(this.dyn.objRef(), o);
        return;
      }

      /* CALLING a dyn value. The callee expression evaluates first, then
       * the arguments in source order — and only THEN is the callee
       * tested for callability, which is what puts Node's "<name> is not
       * a function" after the arguments' side effects (nodes.ts spells
       * the same order out). Arguments are already dyn (the lowering
       * boxed or converted them), so the vector is a plain push loop;
       * EXTRA arguments ride it and the thunk simply never reads them,
       * which is JS arity from the caller's side. may-throw.ts seeds this
       * node, so the pending check below is the whole family: the
       * not-a-function TypeError, the thunk's per-argument checks, and
       * whatever the called closure itself throws. */
      case "dynCall": {
        // `f(...args)` (INC-27 U5) applies through the same runtime-built
        // argument list: each spread source FLATTENS onto it in source
        // order (dyn.ts spreadPush — arrays element-wise, strings by code
        // point, bytes by element, V8's spread TypeError for every other
        // kind), and the flattening completes before the callee's
        // callable test, as in V8. The TypeError's text depends on the
        // spread's position: the single spread in the last argument takes
        // the apply-path texts, every other position the iterator's.
        const spreadWhat = new Map<number, string>((e.spreads ?? []).map((sp) => [sp.arg, sp.what]));
        const iterPath = !(e.spreads !== undefined && e.spreads.length === 1 && e.spreads[0]!.arg === e.args.length - 1);
        const dynRef = this.dyn.dynRef();
        const arrRef = this.dyn.arrRef();
        const d = this.acquireScratch(dynRef);
        const a = this.acquireScratch(arrRef);
        // GH #133: an element call (`recvThis`) keeps its read's receiver
        // for `this` (jsOp callFn's own rule).
        const recvT = e.recvThis === true ? this.acquireScratch(dynRef) : -1;
        const ctorCallee = e.callee;
        if (recvT >= 0) this.emitKeyedReadKeepRecv(e.callee, recvT);
        else if (ctorCallee.kind === "dynKeyGet" && ctorCallee.key.kind === "strLit" && ctorCallee.key.value === "constructor") {
          // GH #135: `x.constructor(...)` — the miss is a named fence.
          this.walkExpr(ctorCallee.value);
          code.call(this.ctorGetHelper(this.ctorKeepsUndefined(ctorCallee.loc), ctorCallee.optional === true, ctorCallee.loc, true));
          this.emitPendingCheck();
        } else this.walkExpr(e.callee);
        code.localSet(d);
        // A plain call runs with `this` undefined (thisReaders' doc).
        const bracket = recvT >= 0 || this.thisReaders.size > 0;
        const pushThis = (c: Code): void => {
          if (recvT >= 0) c.localGet(recvT);
          else c.globalGet(this.dyn.undefinedGlobal());
        };
        if (spreadWhat.size === 0 && e.args.length <= DIRECT_MAX) {
          // U8e: the callee's direct entry (ic-call.ts emitDirect), after
          // every argument is evaluated, as callFn is called after them;
          // anything else is the same vector and callFn as below.
          const locals = e.args.map((arg) => {
            this.walkExpr(arg);
            const l = this.acquireScratch(dynRef);
            code.localSet(l);
            return l;
          });
          code.blockResult(dynRef); // $done
          code.block(); // $slow
          this.callIc().emitDirect(code, d, locals, bracket ? pushThis : null, this.scratchLocals(), 0);
          code.br(1);
          code.end(); // $slow
          this.newArgVec(code);
          code.localSet(a);
          for (const l of locals) {
            code.localGet(a);
            code.localGet(l);
            code.call(this.dyn.arrPush());
          }
          if (bracket) {
            pushThis(code);
            code.call(this.dyn.thisPush());
          }
          code.localGet(d);
          code.localGet(a);
          this.pushStrLitInto(code, e.calleeName);
          code.call(this.dyn.callFn());
          if (bracket) code.call(this.dyn.thisPop());
          code.end(); // $done
          for (let i = locals.length - 1; i >= 0; i--) this.releaseScratch(dynRef, locals[i]!);
          if (recvT >= 0) this.releaseScratch(dynRef, recvT);
          this.releaseScratch(arrRef, a);
          this.releaseScratch(dynRef, d);
          this.emitPendingCheck();
          return;
        }
        this.newArgVec(code);
        code.localSet(a);
        e.args.forEach((arg, i) => {
          const what = spreadWhat.get(i);
          code.localGet(a);
          this.walkExpr(arg);
          if (what === undefined) {
            code.call(this.dyn.arrPush());
            return;
          }
          // The apply-path nullish text names the source as V8's
          // CallPrinter renders it (the front end's v8SpreadSpelling); a
          // shape with no known rendering arrives EMPTY and refuses by
          // name when nullish.
          const spelling = iterPath || what !== "" ? what : null;
          if (spelling === null) {
            const src = this.acquireScratch(dynRef);
            code.localTee(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.UNDEF);
            code.i32Eq();
            code.localGet(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.i32Or();
            code.ifVoid();
            this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into a call is not supported yet"), null);
            code.end();
            this.emitPendingCheck();
            code.localGet(src);
            this.releaseScratch(dynRef, src);
          }
          this.pushStrLit(spelling ?? what);
          code.i32Const(iterPath ? 1 : 0);
          code.call(this.dyn.spreadPush());
          this.emitPendingCheck();
        });
        if (bracket) {
          pushThis(code);
          code.call(this.dyn.thisPush());
        }
        code.localGet(d);
        code.localGet(a);
        this.pushStrLitInto(code, e.calleeName);
        code.call(this.dyn.callFn());
        if (bracket) code.call(this.dyn.thisPop());
        if (recvT >= 0) this.releaseScratch(dynRef, recvT);
        this.releaseScratch(arrRef, a);
        this.releaseScratch(dynRef, d);
        this.emitPendingCheck();
        return;
      }

      /* Prototype-method DISPATCH on a dyn receiver — the same argument
       * vector `dynCall` builds, handed to the per-METHOD helper that
       * dispatches on the receiver's runtime kind (dyn.ts's invoke
       * section holds the ladder). Evaluation order is the receiver, then
       * the arguments in source order, then the dispatch — JS's, with one
       * test hoisted out of the helper to keep it so: a NULLISH receiver
       * throws at the MEMBER GET, which happens before a single argument
       * is evaluated, so `nul.push(f())` must not run `f`. The helper
       * keeps the same rung as its own first step for any other caller.
       * may-throw.ts seeds this node, so the pending checks cover the
       * whole family — the nullish read, the is-not-a-function refusals,
       * an argument fence, a callback's own throw. */
      case "dynInvoke": {
        // `then`/`catch`/`finally` (INC-27 U4): a receiver that is a
        // PROMISE box takes the reaction trio (%w.dynthen.*, riding the
        // same waiter queue every await and combinator does); ANY other
        // receiver takes the generic dispatch below unchanged — an object
        // with its own callable `then` member has it called, a number or
        // a plain object answers Node's "... is not a function", a
        // nullish receiver throws at the member get. The evaluation order
        // (receiver, the nullish test, the arguments) is the generic
        // path's for both.
        const reaction = PROMISE_REACTION_METHODS.has(e.method);
        if (reaction) this.markDynPromGate();
        const dynRef = this.dyn.dynRef();
        const arrRef = this.dyn.arrRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.recv);
        code.localSet(d);
        // U8e: the call cache (ic-call.ts), whose lookup makes the nullish
        // test; a reaction name keeps its promise arm below.
        if (!reaction && callCacheableName(e.method)) {
          this.emitCachedCall(e.args, e.method, e.calleeName, d);
          this.releaseScratch(dynRef, d);
          this.emitPendingCheck();
          return;
        }
        code.localGet(d);
        code.call(this.dyn.nullishRecv(e.method.replace(/^%/, "")));
        this.emitPendingCheck();
        const m = reaction ? this.emitMethodLookup(e.method, d, false) : -1;
        const a = this.acquireScratch(arrRef);
        this.newArgVec(code);
        code.localSet(a);
        for (const arg of e.args) {
          code.localGet(a);
          this.walkExpr(arg);
          code.call(this.dyn.arrPush());
        }
        if (reaction) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.PROMISE);
          code.i32Eq();
          this.openIfResult(dynRef);
          code.localGet(d);
          code.localGet(a);
          code.i32Const(e.method === "then" ? DYNTHEN_THEN : e.method === "catch" ? DYNTHEN_CATCH : DYNTHEN_FINALLY);
          code.call(this.dynThenGoFn(e.loc));
          code.else_();
        }
        code.localGet(d);
        code.localGet(a);
        this.pushStrLitInto(code, e.calleeName);
        if (m >= 0) {
          code.localGet(m);
          code.call(this.callIc().invokeFound(e.method));
          this.close();
          this.releaseScratch(dynRef, m);
        } else code.call(this.dyn.invoke(e.method));
        this.releaseScratch(arrRef, a);
        this.releaseScratch(dynRef, d);
        this.emitPendingCheck();
        return;
      }

      /* A catch binding flowing into an `unknown` slot: the exception
       * snapshot's RUNTIME kind decides, `sc_cd`'s ladder ported. Scalars
       * convert exactly; an Error-family payload becomes the `%error`
       * encoding through the identity cache, so one error crossing twice
       * is one JS value; a thrown DYN value passes back BY REFERENCE (the
       * traced-throw shape — identity with every other holder); and every
       * remaining payload becomes an EMPTY object, the documented
       * approximation. Never throws. */
      case "caughtToDyn": {
        const exc = this.exc();
        const dynRef = this.dyn.dynRef();
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(e.value);
        code.localSet(c);
        const k = this.acquireScratch(I32);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.localSet(k);
        const kindIs = (tag: number): void => {
          code.localGet(k);
          code.i32Const(tag);
          code.i32Eq();
        };
        kindIs(EXC_F64);
        code.ifResult(dynRef);
        this.dyn.boxNum(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 1);
        });
        code.else_();
        kindIs(EXC_BOOL);
        code.ifResult(dynRef);
        // The cell widens a bool into the f64 slot; the box narrows it
        // back, exactly as `emitThrowValue` widened it.
        this.dyn.boxBool(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 1);
          x.f64Const(0);
          x.f64Ne();
        });
        code.else_();
        kindIs(EXC_STR);
        code.ifResult(dynRef);
        this.dyn.boxStr(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 2);
          emitFlatCast(x, this.strType);
        });
        code.else_();
        // An OBJ payload inside %Error's interval — a builtin or any
        // class rooted in one, both of which read their name/message
        // through errT's slots.
        code.localGet(k);
        code.i32Const(EXC_OBJ);
        code.i32Eq();
        code.ifResult(I32);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        this.emitErrIntervalTest(code);
        code.else_();
        code.i32Const(0);
        code.end();
        code.ifResult(dynRef);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refCast(exc.errT);
        code.call(this.dyn.fromError());
        code.else_();
        // A thrown dyn value comes back as ITSELF. C tests the payload's
        // retain function; the GC type test asks the same question.
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refTest(this.dyn.dynT());
        code.ifResult(dynRef);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refCast(this.dyn.dynT());
        code.else_();
        // Records, arrays, closures, unions and non-error classes are
        // type-erased in the cell, so there is nothing to walk: the
        // EMPTY object approximation, SEMANTICS.md S022.
        this.dyn.boxObj(code, (x) => this.dyn.pushNewObj(x, false));
        code.end();
        code.end();
        code.end();
        code.end();
        code.end();
        this.releaseScratch(I32, k);
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /* Kind tests on a dyn value (`typeof u === "string"`,
       * `Array.isArray(u)`, `if (u)`): inline compares on the tag —
       * nothing allocates and nothing can throw. A passing test does NOT
       * license an unchecked payload read: the frontend still emits a
       * dynCheck for the narrowed read (nodes.ts's trust-but-VERIFY
       * stance, deliberately unlike unionNarrow). */
      case "dynTest": {
        if (e.test === "error") {
          // `u instanceof Error` is the dyn tree's reserved "%error"
          // object encoding and nothing else — the marker's presence IS
          // the test (nodes.ts), because only caughtToDyn and the
          // error-rooted dynFrom mint one.
          this.walkExpr(e.value);
          // GH #238 (review): an error prototype object on the left
          // (`Object.getPrototypeOf(err) instanceof Error`, true in Node
          // through its own chain) stops by name.
          if (this.dyn.errProtoLive) {
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'instanceof' with, on its left,");
          }
          code.call(this.dyn.isError());
          if (e.negated === true) code.i32Eqz();
          return;
        }
        if (e.test === "truthy") {
          this.walkExpr(e.value);
          code.call(this.dyn.truthy());
          if (e.negated === true) code.i32Eqz();
          return;
        }
        // `u instanceof RegExp` (one-world lanes): an island RegExp is an
        // OBJ-kind dynamic value whose payload is the regex wrapper. In a
        // module that boxes no regex, no dynamic value is one.
        if (e.test === "regex") {
          this.walkExpr(e.value);
          if (!this.dyn.regexLive) {
            code.drop();
            code.i32Const(e.negated === true ? 1 : 0);
            return;
          }
          const d = this.acquireScratch(this.dyn.dynRef());
          code.localTee(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.OBJ);
          code.i32Eq();
          code.ifResult(I32);
          this.dyn.objPayload(code, (x) => x.localGet(d));
          code.refTest(this.dyn.objRegexT());
          code.else_();
          code.i32Const(0);
          code.end();
          if (e.negated === true) code.i32Eqz();
          this.releaseScratch(this.dyn.dynRef(), d);
          return;
        }
        // ArrayBuffer.isView: the bytes kind, or (where they can exist) a
        // dynamic typed array of another element kind — JSVAL-tagged with
        // a typedT payload (dyn.ts isTyped). The negation covers both.
        if (e.test === "view" && this.typedDynLive) {
          const d = this.acquireScratch(this.dyn.dynRef());
          const k = this.acquireScratch(I32);
          this.walkExpr(e.value);
          code.localTee(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.localTee(k);
          code.i32Const(DK.BYTES);
          code.i32Eq();
          this.dyn.isTyped(code, d, k);
          code.i32Or();
          if (e.negated === true) code.i32Eqz();
          this.releaseScratch(I32, k);
          this.releaseScratch(this.dyn.dynRef(), d);
          return;
        }
        // Unit I: a dynamic typed array is JSVAL-tagged (dyn.ts typedT);
        // `typeof … === "object"` must see it (an accessor cell never
        // reaches a test as a value).
        const kinds = e.test === "object" && this.typedDynLive ? [...DYN_TEST_KINDS.object, DK.JSVAL] : DYN_TEST_KINDS[e.test];
        this.walkExpr(e.value);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        if (kinds.length === 1) {
          code.i32Const(kinds[0]!);
          if (e.negated === true) code.i32Ne();
          else code.i32Eq();
          return;
        }
        const k = this.acquireScratch(I32);
        code.localSet(k);
        kinds.forEach((want, i) => {
          code.localGet(k);
          code.i32Const(want);
          code.i32Eq();
          if (i > 0) code.i32Or();
        });
        this.releaseScratch(I32, k);
        if (e.negated === true) code.i32Eqz();
        return;
      }

      /* Field reads. On the builtin errors `name` and `message` are the
       * shared errT's own slots (`%code` never reaches a fieldGet — its
       * read is the error.code libCall's `string | undefined` lowering);
       * on an emitted class it is the flattened field's own slot, past
       * the vt word on hierarchy members. */
      case "fieldGet": {
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          const slot = e.field === "name" ? 1 : e.field === "message" ? 2 : 0;
          if (slot === 0) {
            this.refuse(`fieldGet:error:${e.field}`, e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.obj);
          code.structGet(this.exc().errT, slot);
          return;
        }
        const field = this.classField(e.className, e.field, e.loc);
        if (field === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        this.emitUndefRecvFence(e.obj, e.field, code);
        code.structGet(field.info.struct, field.index);
        return;
      }

      /* Widening is subsumption and narrowing is `ref.cast`: emitted
       * classes are wasm subtypes along the source hierarchy, so an
       * upcast has literally nothing to emit and a downcast — which the
       * checker has already proven, so it cannot fail on a valid program
       * — only re-types. Between builtin errors ONE struct covers the
       * whole hierarchy, so both directions are the identical value.
       * Mixing the two families is the error unification's work. */
      case "upcast":
      case "downcast": {
        const from = e.value.type;
        const to = e.type;
        if (to.kind === "classval" && from.kind === "classval") {
          // A class VALUE widens without changing: the classobj struct is
          // keyed by (hierarchy root, constructor ABI), and the
          // validator's rule for this upcast — strict descendant with an
          // equal completed ABI — is exactly what keeps both ends on one
          // key. So this is type-only in the source and a no-op here.
          const toCv = this.classValInfo(to.className, e.loc, false);
          const fromCv = this.classValInfo(from.className, e.loc, false);
          if (toCv === null || fromCv === null) {
            code.unreachable();
            return;
          }
          if (toCv.objT !== fromCv.objT) {
            // Would be a silent bad store; the keying invariant broke.
            throw new Error(
              `wasm emitter bug: classval ${e.kind} ${from.className}→${to.className} crosses class-object types`,
            );
          }
          this.walkExpr(e.value);
          return;
        }
        if (to.kind !== "object" || from.kind !== "object") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        if (RUNTIME_ERROR_CLASSES.has(to.className) && RUNTIME_ERROR_CLASSES.has(from.className)) {
          this.walkExpr(e.value);
          return;
        }
        const toInfo = this.classInfo(to.className, e.loc);
        const fromInfo = this.classInfo(from.className, e.loc);
        if (toInfo === null || fromInfo === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        const stop = e.kind === "downcast" ? bridgeStop(e, `class '${to.className}'`) : null;
        if (stop !== null) this.emitCheckedDowncast(fromInfo, toInfo, to.className, e.loc, stop);
        else if (e.kind === "downcast" && !checksNarrowing(e, (id) => this.unionDef(id).arms)) code.refCast(toInfo.struct);
        else if (e.kind === "downcast") this.emitCheckedDowncast(fromInfo, toInfo, to.className, e.loc);
        return;
      }

      case "arityWiden": {
        // Board #85: a PURE arity-drop (predicate + full grounding in
        // ir/nodes.ts's pureArityDrop, validator-enforced) needs a marker
        // wrapper here — unlike object "upcast" above, WasmGC closure
        // struct/func-ref pairs are EXACT-ARITY-typed (closSigFor), so
        // there is no subtype relation a bare relabel could ride.
        // Generalizes board #75's listener-snapshot adapter family
        // (listenerAdapterBase/listenerAdapterFn): the SAME marker-
        // struct-subtypes-clos + universalUnwrapFn cascade this backend
        // already consults at every identity site it has (bin ===/!==,
        // assert.refEqFn, and — via %assert.deq.N's own plain bin "===" —
        // assert.deepStrictEqual over function-element arrays) makes this
        // wrapper INVISIBLE at all three with ZERO new identity-site
        // code: the cascade is keyed purely off marker STRUCT TYPE,
        // agnostic to who minted it (see the section's own DEFERRED
        // FINALIZATION note — any caller, any order). The trampoline
        // body IS listenerAdapterFn's existing k-of-N shape (drop the
        // trailing params, call the captured original with the rest) —
        // that shape already IS the arity-drop invocation rule; board
        // #75 just reached it from a different producer (a listener()
        // snapshot's heterogeneous-arity array) than this single
        // statically-known coercion site does. Soundness of reusing
        // listenerAdapterFn's OWN destParams-sliced-to-k prefix (rather
        // than deriving the prefix from `from` directly): pureArityDrop
        // requires every shared param typeEquals-identical, and mapType
        // is a deterministic type-directed mapping (the mapType-lockstep
        // invariant), so slicing `to`'s own params to the first k
        // produces the IDENTICAL wasm type `closSigFor(from)` would —
        // the same content-addressed closPairFor key either way.
        const from = e.value.type;
        const to = e.type;
        if (from.kind !== "func" || to.kind !== "func") {
          throw new Error("wasm emitter bug: arityWiden operand/result must both be func-typed");
        }
        const destPair = this.closSigFor(to, e.loc);
        if (destPair === null) {
          code.unreachable();
          return;
        }
        const destParams: ValType[] = [];
        for (const p of to.params) {
          const v = this.mapType(p, e.loc);
          if (v === null) {
            code.unreachable();
            return;
          }
          destParams.push(v);
        }
        let destResults: ValType[];
        if (to.ret.kind === "void") {
          destResults = [];
        } else {
          const r = this.mapType(to.ret, e.loc);
          if (r === null) {
            code.unreachable();
            return;
          }
          destResults = [r];
        }
        const k = from.params.length;
        const base = this.listenerAdapterBase(destPair.clos, destPair.fn);
        const adapterFn = this.listenerAdapterFn(destPair.clos, destPair.fn, destParams, destResults, k);
        code.refFunc(adapterFn);
        this.walkExpr(e.value);
        code.structNew(base);
        return;
      }

      /* `obj.n++` — read, write ±1, yield old (postfix) or new (prefix),
       * the incDec discipline over a struct slot. The receiver evaluates
       * ONCE (JS's MemberExpression evaluation), so it is parked in a
       * local rather than walked twice. */
      case "fieldIncDec": {
        if (e.fieldDyn) {
          // A CHECKED-DYNAMIC field (increment 23 P3, SEMANTICS.md
          // S009's third amendment): the field's declared type is
          // `unknown` (an implicit-any JS class-field assignment,
          // lower-exprs.ts's own gate) — the field NAME is still
          // always statically resolved (property or symbol-keyed
          // access), never a computed key. LLVM reference (llvm/
          // emitter.ts's fieldIncDec fieldDyn arm): dynCheck the
          // number OUT (catchable TypeError — the SAME dynCheckHelper
          // S009's two prior amendments already use), ±1, box back.
          // No manual release: WasmGC's own GC owns the old box.
          if (RUNTIME_ERROR_CLASSES.has(e.className)) {
            this.refuse("expr:fieldIncDec:error", e.loc);
            code.unreachable();
            return;
          }
          const dynField = this.classField(e.className, e.field, e.loc);
          if (dynField === null) {
            code.unreachable();
            return;
          }
          const check = this.dynCheckHelper({ kind: "f64" }, e.loc);
          if (check === null) {
            code.unreachable();
            return;
          }
          const objRef = this.classes.ref(dynField.info);
          const o = this.acquireScratch(objRef);
          const old = this.acquireScratch(F64);
          const next = this.acquireScratch(F64);
          this.walkExpr(e.obj);
          code.localSet(o);
          code.localGet(o);
          code.structGet(dynField.info.struct, dynField.index);
          code.refNull(this.dyn.pathT()); // the ROOT path: `$`
          code.call(check);
          this.emitPendingCheck();
          code.localSet(old);
          code.localGet(o);
          code.localGet(old);
          code.f64Const(1);
          if (e.op === "+") code.f64Add();
          else code.f64Sub();
          code.localSet(next);
          this.dyn.boxNum(code, (c) => c.localGet(next));
          code.structSet(dynField.info.struct, dynField.index);
          code.localGet(e.prefix ? next : old);
          this.releaseScratch(F64, next);
          this.releaseScratch(F64, old);
          this.releaseScratch(objRef, o);
          return;
        }
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          this.refuse("expr:fieldIncDec:error", e.loc);
          code.unreachable();
          return;
        }
        const field = this.classField(e.className, e.field, e.loc);
        if (field === null) {
          code.unreachable();
          return;
        }
        if (field.type.kind !== "f64") {
          this.refuse(`expr:fieldIncDec:${field.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const objRef = this.classes.ref(field.info);
        const o = this.acquireScratch(objRef);
        const old = this.acquireScratch(F64);
        const next = this.acquireScratch(F64);
        this.walkExpr(e.obj);
        code.localSet(o);
        code.localGet(o);
        code.structGet(field.info.struct, field.index);
        code.localSet(old);
        code.localGet(o);
        code.localGet(old);
        code.f64Const(1);
        if (e.op === "+") code.f64Add();
        else code.f64Sub();
        code.localTee(next);
        code.structSet(field.info.struct, field.index);
        if (this.errMirrorField(e.className, e.field)) {
          // GH #191 (errFieldSync, as fieldSet)
          code.localGet(o);
          this.pushStrLit(e.field);
          code.call(this.dyn.errFieldSync());
        }
        code.localGet(e.prefix ? next : old);
        this.releaseScratch(F64, next);
        this.releaseScratch(F64, old);
        this.releaseScratch(objRef, o);
        return;
      }

      /* `new C(args)`: one struct.new with every operand explicit — the
       * class's interval global into `vt` on a hierarchy member, then a
       * zero per field, EXCEPT undefined-admitting union fields, which
       * start at the interned undefined arm because that is what JS reads
       * back from an uninitialized field and a base constructor can
       * observe one before the derived class assigns it. Then the
       * constructor over the fresh ref (uniform ABI: null closure,
       * `this` as the first declared param), with the standard
       * pending-check-after-call. The ref is parked in a local because
       * wasm has no way to duplicate a stack value. */
      case "new": {
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          // `new Error(...)` reaches the emitter as an error.* libCall;
          // a raw `new` on a builtin means a shape that lowering missed.
          this.refuse("new:error", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(e.className, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const objRef = this.classes.ref(info);
        const o = this.acquireScratch(objRef);
        this.emitAlloc(code, e.className, info);
        code.localSet(o);
        const ctor = this.ctorOf(e.className);
        code.refNull(this.fnClosPair(ctor.fn).clos);
        code.localGet(o);
        for (const a of e.args) this.walkExpr(a);
        code.call(ctor.index);
        if (this.mayThrow.has(ctor.name)) this.emitPendingCheck();
        code.localGet(o);
        this.releaseScratch(objRef, o);
        return;
      }

      /* `x instanceof C` — the O(1) PREORDER-INTERVAL test, the C and LLVM
       * lanes' `vt->pre >= C.pre && vt->pre <= C.post` ported instruction
       * for instruction. The instance carries its class's interval in the
       * vt field every hierarchy member has at slot 0; C's interval is a
       * whole-program constant, so both bounds inline. Preorder numbering
       * is what makes one range test answer for a whole subtree — and it
       * is why the numbering is IMPORTED rather than re-derived (a family
       * class's interval spans its generic instantiations, so
       * `boxOfNumbers instanceof Box` is true here exactly as in Node).
       *
       * Deliberately NOT null-checked: `vt` is stamped by struct.new and
       * immutable, and a class-typed value is never null — null and
       * undefined ride unions, which narrow before any instanceof. A null
       * receiver would trap on the struct.get rather than answer false,
       * which is the honest failure if that invariant ever breaks.
       *
       * Builtin errors take this same path: their class id became a vt,
       * so `e instanceof TypeError` and `e instanceof AppError` are one
       * mechanism — which is the whole point of the unification, since an
       * id compare could never have recognised a user subclass.
       * Statically-decided cases are folded by the frontend, so only real
       * tests arrive; the operand still evaluates for its effects. */
      case "instanceOf": {
        const v = e.value.type;
        if (v.kind !== "object") {
          this.refuse("expr:instanceOf", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(v.className, e.loc);
        const target = this.classInfo(e.className, e.loc);
        if (info === null || target === null) {
          code.unreachable();
          return;
        }
        if (!info.meta.hierarchy) {
          // A standalone class has exactly one possible runtime class, so
          // the frontend folds the test instead of emitting it — and the
          // operand has no vt to read. Reaching here means it did not.
          throw new Error(`wasm emitter bug: instanceOf on standalone class ${v.className}`);
        }
        const pre = this.acquireScratch(I32);
        this.walkExpr(e.value);
        code.structGet(info.struct, CLASS_VT);
        // Through the SUBTYPE: a slotted hierarchy stamps $vtt_<root>
        // here, whose first two fields repeat $ci's head, so the interval
        // read is the same instruction either way.
        code.structGet(this.classes.ci(), CI_PRE);
        code.localTee(pre);
        code.i32Const(target.meta.pre);
        code.i32GeS();
        code.localGet(pre);
        code.i32Const(target.meta.post);
        code.i32LeS();
        code.i32And();
        this.releaseScratch(I32, pre);
        return;
      }

      /* The class itself as a value: its immortal class object. */
      case "classRef": {
        if (!this.emitClassObj(e.className, e.loc)) code.unreachable();
        return;
      }

      /* `new X(args)` through a class VALUE: the class object's construct
       * thunk. The thunk answers with the hierarchy ROOT's struct — one
       * type for every class the value could hold — so the result casts
       * back down to this site's own static class, which is honest
       * because a classval only ever holds that class or a descendant
       * (the upcast rule the validator enforces). */
      case "newValue": {
        const ct = e.callee.type;
        const rt = e.type;
        if (ct.kind !== "classval" || rt.kind !== "object") {
          this.refuse("expr:newValue", e.loc);
          code.unreachable();
          return;
        }
        const cv = this.classValInfo(ct.className, e.loc, false);
        const resultInfo = this.classInfo(rt.className, e.loc);
        if (cv === null || resultInfo === null) {
          code.unreachable();
          return;
        }
        const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
        const o = this.acquireScratch(objRef);
        this.walkExpr(e.callee);
        code.localSet(o);
        code.refNull(cv.thunk.clos);
        for (const a of e.args) this.walkExpr(a);
        code.localGet(o);
        code.structGet(cv.objT, CLASSOBJ_CTOR);
        code.callRef(cv.thunk.fn);
        code.refCast(resultInfo.struct);
        this.releaseScratch(objRef, o);
        // The dynamic constructor is unknown here, so may-throw.ts covers
        // the whole subtree and the check keys on any of them throwing.
        if (this.newValueMayThrow(ct.className)) this.emitPendingCheck();
        return;
      }

      /* `x instanceof X` with a class VALUE on the right: the same
       * interval containment as the static form, except the target's
       * bounds are READ off the class object instead of inlined — which
       * is what $ci's `post` exists for. */
      case "instanceOfValue": {
        const vt = e.value.type;
        const ct = e.classValue.type;
        if (vt.kind !== "object" || ct.kind !== "classval") {
          this.refuse("expr:instanceOfValue", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(vt.className, e.loc);
        const cv = this.classValInfo(ct.className, e.loc, false);
        if (info === null || cv === null) {
          code.unreachable();
          return;
        }
        if (!info.meta.hierarchy) {
          throw new Error(`wasm emitter bug: instanceOfValue on standalone class ${vt.className}`);
        }
        const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
        const t = this.acquireScratch(objRef);
        const pre = this.acquireScratch(I32);
        this.walkExpr(e.value);
        code.structGet(info.struct, CLASS_VT);
        code.structGet(this.classes.ci(), CI_PRE);
        code.localSet(pre);
        this.walkExpr(e.classValue);
        code.localSet(t);
        code.localGet(pre);
        code.localGet(t);
        code.structGet(cv.objT, CI_PRE);
        code.i32GeS();
        code.localGet(pre);
        code.localGet(t);
        code.structGet(cv.objT, CI_POST);
        code.i32LeS();
        code.i32And();
        this.releaseScratch(I32, pre);
        this.releaseScratch(objRef, t);
        return;
      }

      /* A call that must dispatch on the receiver's DYNAMIC class. The
       * slot lives on the method's root-most declaring class — an
       * ancestor of the static receiver, found by the same interval
       * containment the C emitter uses — and the vtable the instance
       * carries holds one funcref per slot of its ROOT's slot list.
       *
       * The receiver evaluates ONCE and is read twice (as the `this`
       * argument and to reach the vtable), so it parks in a local. It
       * needs no upcast: the slot's `this` is the declarer's, and wasm
       * subsumption already lets a narrower reference stand there.
       *
       * The vt is not null-checked, for instanceOf's reason: struct.new
       * stamps it and the field is immutable. The ref.cast to the root's
       * vtable would trap on a null vt rather than answer wrongly, which
       * is the honest failure. */
      case "virtualCall": {
        const info = this.classInfo(e.className, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const meta = info.meta;
        const slots = meta.root.slots;
        const slotIndex = slots.findIndex(
          (s) => s.method === e.method && s.declarer.pre <= meta.pre && meta.pre <= s.declarer.post,
        );
        const slot = slots[slotIndex];
        if (slot === undefined) {
          throw new Error(`wasm emitter bug: no vtable slot for ${e.className}.${e.method}`);
        }
        const recv = e.args[0];
        if (recv === undefined) throw new Error(`wasm emitter bug: virtualCall ${e.method} without a receiver`);
        const pair = this.vtSlotPair(slot);
        const vtt = this.classes.vttType(meta.root);
        const recvRef = this.classes.ref(info);
        const r = this.acquireScratch(recvRef);
        this.walkExpr(recv);
        this.emitUndefRecvFence(recv, e.method, code);
        code.localSet(r);
        code.refNull(pair.clos); // the uniform ABI's dead closure argument
        code.localGet(r);
        for (const a of e.args.slice(1)) this.walkExpr(a);
        code.localGet(r);
        code.structGet(info.struct, CLASS_VT);
        code.refCast(vtt);
        code.structGet(vtt, VTT_SLOT0 + slotIndex);
        code.callRef(pair.fn);
        this.releaseScratch(recvRef, r);
        if (this.mayThrowMethods.has(e.method)) this.emitPendingCheck();
        return;
      }

      case "jsonStringify": {
        // Type-directed serialization: the STATIC type picks the walker,
        // interned per type — no dynamic dispatch anywhere. A dyn ROOT is
        // the one shape with no static type to direct it, and takes the
        // runtime walk instead: the tree's own kinds drive it, it can
        // throw (the depth cap, S026), and so the site checks the cell.
        if (e.value.type.kind === "dyn") {
          this.walkExpr(e.value);
          code.call(this.json.stringifyDyn());
          this.emitPendingCheck();
          this.emitJsonIndent(e);
          return;
        }
        const helper = this.jsonWriteHelper(e.value.type, e.loc);
        const val = this.mapType(e.value.type, e.loc);
        if (helper === null || val === null) {
          code.unreachable();
          return;
        }
        // The value is evaluated FIRST (JS order) and parked, so the
        // buffer prologue sits immediately before this walk — a nested
        // `JSON.stringify` inside the argument then finishes, and resets
        // the buffer, strictly before the prologue rather than after it.
        const v = this.acquireScratch(val);
        this.walkExpr(e.value);
        code.localSet(v);
        code.call(this.json.jbBegin());
        code.localGet(v);
        code.call(helper);
        this.releaseScratch(val, v);
        code.call(this.json.jbFinish());
        // Any COMPOSITE root gets the check, deliberately without asking
        // whether this particular one can throw. The finer question —
        // "can the walk reach a cycle-capable container?" — is not
        // `jsonCyclic(root)`: a root that merely CONTAINS a cyclic type
        // without being reachable from itself throws through a nested
        // walker while answering false here, and the missing check turns
        // a pending TypeError into a garbage string (then an unreachable
        // trap downstream). C asks the reachability version of the
        // question; the branch is available if it ever matters, but a
        // hand-maintained predicate is exactly what just went wrong, and
        // may-throw.ts seeds this node at KIND level for the same reason
        // — a never-taken check costs one flag read.
        const rootKind = e.value.type.kind;
        if (rootKind === "record" || rootKind === "array" || rootKind === "union") {
          this.emitPendingCheck();
        }
        this.emitJsonIndent(e);
        return;
      }

      /* Typed-array / Buffer construction (typed/construct.ts) — the four
       * source forms (nodes.ts's bytesNew contract). Only the f64-length
       * form can throw (Node's "Invalid typed array length" RangeError,
       * may-throw.ts's seed). */
      case "bytesNew": {
        if (e.type.kind !== "bytes") throw new Error("emitter bug: bytesNew of non-bytes type");
        const elem = e.type.elem;
        if (e.source === null) {
          code.f64Const(0);
          code.call(this.bytesB.newLen(elem));
          return;
        }
        if (e.source.type.kind === "f64") {
          this.walkExpr(e.source);
          code.call(this.bytesB.newLen(elem));
          this.emitPendingCheck();
          return;
        }
        if (e.source.type.kind === "bytes") {
          // Same-elem copy: slice(0, length) — a full-range slice IS a
          // TypedArray copy constructor, so no separate "copy" helper.
          const srcRef = this.bytesB.bytesRef();
          const src = this.acquireScratch(srcRef);
          this.walkExpr(e.source);
          code.localSet(src);
          code.localGet(src);
          code.f64Const(0);
          code.localGet(src);
          code.call(this.bytesB.length());
          code.call(this.bytesB.sliceHelper(elem));
          this.releaseScratch(srcRef, src);
          return;
        }
        if (e.source.type.kind === "array") {
          this.walkExpr(e.source);
          code.call(this.bytesB.fromArrLit(elem));
          return;
        }
        throw new Error(`emitter bug: bytesNew source of kind ${e.source.type.kind}`);
      }

      /* Typed-array / Buffer method or property surface (typed/).
       * The stage-A subset; anything else keeps a named, per-method
       * refusal (bytesIntrinsic:<method>) so the census stays honest. */
      case "bytesIntrinsic": {
        const rt = e.receiver.type;
        if (rt.kind !== "bytes") throw new Error("emitter bug: bytesIntrinsic on a non-bytes receiver");
        const elem = rt.elem;
        switch (e.method) {
          case "length":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.length());
            return;
          case "byteLength":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.byteLength(elem));
            return;
          case "byteOffset":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.byteOffset());
            return;
          case "get":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.get(elem));
            return;
          case "slice":
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.sliceHelper(elem));
            return;
          case "subarray":
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.subarrayHelper(elem));
            return;
          case "setFrom":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            code.call(this.bytesB.setFromHelper(elem));
            this.emitPendingCheck();
            return;
          case "setFromArray":
            // dst.set(numbers, offset?) — typedarrays-set-array.ts.
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            code.call(this.bytesB.setFromArrayHelper(elem));
            this.emitPendingCheck();
            return;
          case "toArray":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.toArrayHelper(elem));
            return;
          case "join":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.joinHelper(elem));
            return;
          case "with":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.bytesB.withHelper(elem));
            this.emitPendingCheck();
            return;
          case "toReversed":
            this.walkExpr(e.receiver);
            code.call(this.bytesB.toReversedHelper(elem));
            return;
          case "fillElem":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.fillElemHelper(elem));
            return;
          case "equals":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.call(this.bytesB.equalsHelper("u8"));
            return;
          case "toString": {
            // The encoding is ALWAYS a compile-time strLit (nodes.ts's
            // bufEncoding fence at the lowering) — the emitter reads it
            // directly, no runtime dispatch. The [start, end) range form
            // (2-3 args) uses its OWN clamp rule (scr_bytes_to_str_range's
            // — negatives clamp to 0, no relative-to-end adjustment,
            // unlike slice/subarray — measured against Node directly and
            // deliberately NOT reusing subarrayHelper's emitRelIndex).
            const encArg = e.args[0];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic toString without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            if (e.args.length === 1) {
              code.call(this.bytesB.toStrHelper(encArg.value));
              return;
            }
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(Infinity);
            code.call(this.bytesB.toStrRangeHelper(encArg.value));
            return;
          }
          case "readNum":
          case "writeNum": {
            // The kind is ALWAYS a compile-time strLit (validate.ts's
            // gate on this node).
            const kindArg = e.args[0];
            if (kindArg === undefined || kindArg.kind !== "strLit") {
              throw new Error(`emitter bug: bytesIntrinsic ${e.method} without a strLit kind`);
            }
            const kind = kindArg.value;
            const isFloat = kind === "f32be" || kind === "f32le" || kind === "f64be" || kind === "f64le";
            this.walkExpr(e.receiver);
            if (e.method === "readNum") {
              this.walkExpr(e.args[1]!); // offset
              code.call(isFloat ? this.bytesB.readNumFloatHelper(kind) : this.bytesB.readNumHelper(kind));
            } else {
              this.walkExpr(e.args[1]!); // value
              this.walkExpr(e.args[2]!); // offset
              code.call(isFloat ? this.bytesB.writeNumFloatHelper(kind) : this.bytesB.writeNumHelper(kind));
            }
            this.emitPendingCheck();
            return;
          }
          case "readNumVar":
          case "writeNumVar": {
            const kindArg = e.args[0];
            if (kindArg === undefined || kindArg.kind !== "strLit") {
              throw new Error(`emitter bug: bytesIntrinsic ${e.method} without a strLit kind`);
            }
            const kind = kindArg.value;
            this.walkExpr(e.receiver);
            if (e.method === "readNumVar") {
              this.walkExpr(e.args[1]!); // offset
              this.walkExpr(e.args[2]!); // byteLength
              code.call(this.bytesB.readNumVarHelper(kind));
            } else {
              this.walkExpr(e.args[1]!); // value
              this.walkExpr(e.args[2]!); // offset
              this.walkExpr(e.args[3]!); // byteLength
              code.call(this.bytesB.writeNumVarHelper(kind));
            }
            this.emitPendingCheck();
            return;
          }
          case "indexOf":
          case "lastIndexOf": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // needle
            this.walkExpr(e.args[1]!); // align
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfHelper(e.method === "indexOf"));
            return;
          }
          case "includes":
            // Buffer.prototype.includes only ever searches forward — Node
            // has no "lastIncludes" — so this always defers to the
            // forward search, then narrows the f64 index to a bool.
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // needle
            this.walkExpr(e.args[1]!); // align
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfHelper(true));
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "indexOfNum":
          case "lastIndexOfNum":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfNumHelper(e.method === "indexOfNum"));
            return;
          case "includesNum":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(NaN);
            code.call(this.bytesB.indexOfNumHelper(true));
            code.f64Const(-1);
            code.f64Ne();
            return;
          case "swap16":
          case "swap32":
          case "swap64": {
            this.walkExpr(e.receiver);
            const width = e.method === "swap16" ? 2 : e.method === "swap32" ? 4 : 8;
            code.call(this.bytesB.swapHelper(width));
            this.emitPendingCheck();
            return;
          }
          case "fill": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // pattern
            code.i32Const(e.args.length - 1); // nargs: offset/end args present
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            code.call(this.bytesB.fillHelper());
            this.emitPendingCheck();
            return;
          }
          case "fillNum": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // value
            code.i32Const(e.args.length - 1);
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.f64Const(0);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            code.call(this.bytesB.fillNumHelper());
            this.emitPendingCheck();
            return;
          }
          case "fillStr": {
            const encArg = e.args[1];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic fillStr without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // string
            code.i32Const(e.args.length - 2);
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.f64Const(0);
            if (e.args[3] !== undefined) this.walkExpr(e.args[3]);
            else code.f64Const(0);
            code.call(this.bytesB.fillStrHelper(encArg.value));
            this.emitPendingCheck();
            return;
          }
          case "compareBuf": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // target
            code.i32Const(e.args.length - 1); // nargs: index args present
            for (const i of [1, 2, 3, 4]) {
              if (e.args[i] !== undefined) this.walkExpr(e.args[i]);
              else code.f64Const(0);
            }
            code.call(this.bytesB.compareBufHelper());
            this.emitPendingCheck();
            return;
          }
          case "copy": {
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // dst
            code.i32Const(e.args.length - 1); // nargs: index args present
            for (const i of [1, 2, 3]) {
              if (e.args[i] !== undefined) this.walkExpr(e.args[i]);
              else code.f64Const(0);
            }
            code.call(this.bytesB.copyHelper());
            this.emitPendingCheck();
            return;
          }
          case "writeStr": {
            // args = [str, encStrLit, offset, length?] — the lowering
            // always backfills offset (never omitted at this level), so
            // only `length` needs a hasLen flag.
            const encArg = e.args[1];
            if (encArg === undefined || encArg.kind !== "strLit") {
              throw new Error("emitter bug: bytesIntrinsic writeStr without a strLit encoding");
            }
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // string
            this.walkExpr(e.args[2]!); // offset
            const hasLen = e.args[3] !== undefined;
            code.i32Const(hasLen ? 1 : 0);
            if (hasLen) this.walkExpr(e.args[3]!);
            else code.f64Const(0);
            code.call(this.bytesB.writeStrHelper(encArg.value));
            this.emitPendingCheck();
            return;
          }
          /* ── increment 18 stage C, round R1: DataView. dataViewNew's
           * RECEIVER may be any elem kind (u8/u32/i32/f32/f64 — `.buffer` is
           * valid on every typed array) but the helper itself is NOT
           * elem-templated (typed/data-view.ts's dataViewNewHelper doc
           * comment has the full story — it bounds against the shared
           * STORAGE array's own `array.len`, not the receiver's BLEN, so
           * elem never enters the computation); every dvGet* / dvSet*
           * method below operates on an ALREADY-CONSTRUCTED u8-elem
           * view, likewise needing no elem parameter. littleEndian
           * omitted → i32Const(0) (big-endian, the JS default) — mirrors
           * writeStr's hasLen flag pattern just above for dataViewNew's
           * hasLength. ─────────────────────────────────────────────── */
          case "buffer": {
            // view.buffer: the WHOLE storage the view shares.
            this.walkExpr(e.receiver);
            code.call(this.bytesB.abOfViewHelper());
            return;
          }
          case "dataViewNew": {
            this.walkExpr(e.receiver);
            if (e.args[0] !== undefined) this.walkExpr(e.args[0]);
            else code.f64Const(0);
            // A third argument is the length's RUNTIME presence (a
            // `number | undefined` length: undefined is absent); its
            // operands are bound reads, so the push order is free.
            const hasLen = e.args[1] !== undefined;
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(hasLen ? 1 : 0);
            if (hasLen) this.walkExpr(e.args[1]!);
            else code.f64Const(0);
            code.call(this.bytesB.dataViewNewHelper());
            this.emitPendingCheck();
            return;
          }
          case "dvGetUint8":
          case "dvGetInt8":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            code.call(this.bytesB.dvGetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetUint16":
          case "dvGetInt16":
          case "dvGetUint32":
          case "dvGetInt32":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetUint8":
          case "dvSetInt8":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            code.call(this.bytesB.dvSetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetUint16":
          case "dvSetInt16":
          case "dvSetUint32":
          case "dvSetInt32":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(0);
            code.call(this.bytesB.dvSetIntHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetFloat32":
          case "dvGetFloat64":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetFloatHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvSetFloat32":
          case "dvSetFloat64":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            this.walkExpr(e.args[1]!); // value
            if (e.args[2] !== undefined) this.walkExpr(e.args[2]);
            else code.i32Const(0);
            code.call(this.bytesB.dvSetFloatHelper(e.method));
            this.emitPendingCheck();
            return;
          case "dvGetBigUint64Number":
          case "dvGetBigInt64Number":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!); // offset
            if (e.args[1] !== undefined) this.walkExpr(e.args[1]);
            else code.i32Const(0);
            code.call(this.bytesB.dvGetBigHelper(e.method));
            this.emitPendingCheck();
            return;
          default: {
            // The DataView additions above (stage C, round R1) completed
            // coverage of every IrBytesIntrinsicMethod — this switch is
            // now PROVABLY exhaustive (TS narrows `e.method` to `never`
            // here), so the runtime `refuse(...)` this arm used to carry
            // is dead code by construction: any future new enum member
            // without a matching case becomes a COMPILE error at this
            // line instead, a stronger guarantee than the old runtime
            // fallback. Mirrors emitBin's own `const rest: never = e.op`
            // exhaustiveness assertion elsewhere in this file.
            const exhaustive: never = e;
            throw new Error(`emitter bug: unhandled bytesIntrinsic case (should be unreachable): ${String(exhaustive)}`);
          }
        }
      }

      /** Read $gen.sent — the value a `.next(arg)` resume delivered
       * (statemachine.ts's own doc comment has the full design). Never
       * emitted when nextT is the undefined unit (the pass's own
       * contract), so a negative index here is an emitter bug, not a
       * generator shape to handle. */
      case "%gen.sent": {
        const info = this.genInfoFor(e.gen.type, e.loc);
        if (info.idx.sent < 0) throw new Error("%gen.sent on a generator whose nextT has no sent slot");
        this.walkExpr(e.gen);
        code.structGet(info.struct, info.idx.sent);
        return;
      }

      /** Read $gen.retPark — `.return(v)`'s parked value, always present
       * (unlike `sent`, retT never has an "absent slot" case: an
       * undefined-unit return channel still needs somewhere to park a
       * `.return()` argument). */
      case "%gen.retPark": {
        const info = this.genInfoFor(e.gen.type, e.loc);
        this.walkExpr(e.gen);
        code.structGet(info.struct, info.idx.retPark);
        return;
      }

      /** Is the routing table's own catch binding (`caught`) the GENRET
       * sentinel rather than a real thrown value? A straight read of the
       * snapshot's own kind field — the catch clause already took it
       * (ordinary tryCatch semantics), so there is nothing left to fetch
       * from the live cell. */
      case "%gen.excIsGenret": {
        const exc = this.exc();
        this.walkExpr(e.caught);
        code.structGet(exc.caughtT, 0);
        code.i32Const(EXC_GENRET);
        code.i32Eq();
        return;
      }

      /** Allocate a fresh $gen<triple> (statemachine.ts's own doc comment
       * has the mutual-reference rationale). Defaults every field
       * (state=UNSTARTED, out/sent/inject/retPark at their type's zero —
       * mapTypeSoft's universal defaultability, the same guarantee
       * record literals already depend on for THEIR own
       * structNewDefault), then overwrites just `frame`/`resume` with
       * the real operands — the wrapper's own two-step build (frame
       * first, $gen second, write-back third) never needs this op to
       * pre-fill anything beyond those two. */
      case "%gen.new": {
        if (e.type.kind !== "generator") throw new Error("%gen.new with a non-generator type");
        const info = this.gens.info(e.type);
        const g = this.acquireScratch(this.gens.genRef(info));
        code.structNewDefault(info.struct);
        code.localSet(g);
        code.localGet(g);
        this.walkExpr(e.frame);
        code.structSet(info.struct, info.idx.frame);
        code.localGet(g);
        this.walkExpr(e.resume);
        code.structSet(info.struct, info.idx.resume);
        code.localGet(g);
        this.releaseScratch(this.gens.genRef(info), g);
        return;
      }

      /** `.next(v)`/`.return(v)`/`.throw(e)` — genResume, stage A3. All
       * three modes are real emission now, built mode by mode, matching
       * every other stage of this increment. `.return()` is NOT an
       * optional extra alongside `.next()`: `for (const x of gen)`'s own
       * desugar (lower-generators.ts's `lowerForOfGenerator`) ALWAYS
       * compiles an IteratorClose `.return()` call for the early-exit
       * path, whether or not the loop ever actually breaks at runtime —
       * so most of this increment's target corpus (any program using a
       * generator for-of, not just an explicit `.return()` call) needs
       * this mode to even survey clean, discovered when 2015/2016/2018/
       * 2457 all reported `expr:genResume:return` despite only 2016
       * calling `.return()` in its own source.
       *
       * REENTRANCY (Node-probed, all three modes give the IDENTICAL
       * TypeError — so this check belongs OUTSIDE the mode switch, not
       * duplicated per mode): `$gen.state === RUNNING` means this exact
       * generator is already resuming somewhere up the call stack (the
       * body itself calling back into its own iterator) — thrown at
       * genResume's own call site, the caller's own exception cell,
       * never touching resume.
       *
       * All three modes share the SAME shape: a FAST PATH answering
       * directly without ever touching resume, and a RESUMING PATH that
       * prepares $gen's fields, calls resume, and builds the result from
       * whatever resume just left in `$gen.state`/`$gen.out` —
       * `emitResumeCallAndResult` below, the ONE construction site for
       * that tail (call through the stored closure — `callValue`'s own
       * protocol, mirrored here since resume is never statically known;
       * an UNCONDITIONAL pending check, "after every resume call" — the
       * design doc's own protocol, never gated on the generic may-throw
       * table, which was never built with catchArm's generator-only
       * "leave the cell set, return normally" exit in mind; no retag
       * reading `out` back — it is already V-shaped by construction,
       * retagging only ever happens going IN, `emitGenOutValue`'s own
       * job).
       *
       * "next": DONE is the fast path — `{value: undefined, done: true}`
       * — never re-reads a stale `$gen.out` a PRIOR completion left
       * there (Node: an exhausted `.next()` always answers undefined,
       * not the last value). UNSTARTED and SUSPENDED both resume;
       * UNSTARTED discards the argument entirely (Node-probed: the
       * FIRST `.next(v)`'s v never reaches the body) by never writing
       * `$gen.sent` — the state check that gates the write IS the
       * discard. A bare `.next()` on a channel that still has a real
       * sent slot can only mean a dyn nextT (lowerGenMethodCall's own
       * frontend fence guarantees this), so it boxes a fresh `undefined`
       * via `dynFrom` rather than skipping the write.
       *
       * "return(v)": DONE OR UNSTARTED is the fast path — `{value: v,
       * done: true}`, using the CALLER'S value verbatim, body never
       * runs (Node-probed: `.return()` on either state answers `v`
       * immediately, and marks/keeps the generator DONE — the state
       * write matters for UNSTARTED, a real transition; it is a no-op
       * for an already-DONE generator). SUSPENDED resumes: retPark=v,
       * inject=GENRET — catchArm's GENRET exit (A2c slice 3) is what
       * promotes retPark into `out` and marks DONE, so the shared "after
       * resume" tail needs no return-mode-specific branch at all; with
       * no finalizer machinery built yet (stage B), a GENRET-injected
       * resume can only ever end in DONE in today's tier — the "a
       * finally yielded, state stays SUSPENDED" corner the design doc
       * names is provably unreachable until stage B exists, so this
       * slice does not special-case it.
       *
       * "throw(e)": the frontend (lowerGenMethodCall, SC1071/SC1090)
       * already guarantees `arg` is non-null and one of f64/bool/string/
       * object — never dyn/void/caught/unit — so this reuses
       * `emitThrowValue` VERBATIM, the exact write-side an ordinary
       * `throw` statement already calls; no new cell-filling logic here.
       * DONE OR UNSTARTED is the fast path — Node-probed: the body is
       * NEVER entered, the caller's value rethrows AT genResume's OWN
       * call site (exactly like a plain `throw e;`), and the generator
       * becomes/stays DONE (the same idempotent-on-DONE shape "return"'s
       * fast path already has). SUSPENDED fills the SAME exception cell
       * ordinary throws use, inject=THROW, then resume — the body's own
       * try/catch may take it and continue (Node-probed: the caught
       * value is the real thrown value, never some GENRET-shaped
       * wrapper, since `emitThrowValue` writes a real EXC_* kind), or an
       * uncaught injection propagates out through the SAME
       * `emitPendingCheck` `emitResumeCallAndResult` already calls
       * unconditionally — no throw-specific branch needed in the shared
       * tail, the same as GENRET needed none. */
      case "genResume": {
        if (e.type.kind !== "record") throw new Error("genResume with a non-record type");
        const recInfo = this.recordInfo(e.type.shapeId, e.loc, false);
        if (recInfo === null) {
          code.unreachable();
          return;
        }
        const info = this.genInfoFor(e.gen.type, e.loc);
        const genKey = `gen.out:${typeKey(e.gen.type)}`;
        const genRefT = this.gens.genRef(info);
        const recRefT: ValType = { kind: "ref", nullable: true, typeIndex: recInfo.struct };

        const g = this.acquireScratch(genRefT);
        this.walkExpr(e.gen);
        code.localSet(g);

        code.localGet(g);
        code.structGet(info.struct, info.idx.state);
        code.i32Const(GEN_RUNNING);
        code.i32Eq();
        this.openIf();
        this.emitSetCellErrorLit("%TypeError", "TypeError", "Generator is already running", null);
        this.emitUnwind();
        this.close();

        // An exhaustive switch, not the if/else-if chain this used to be —
        // lowerSuspension's own Suspension dispatch drew this exact line
        // first (see its header comment): a bare trailing `else` type-
        // checks only by accident (a missing arm's errors are ordinary
        // property-access errors in that branch, not an exhaustiveness
        // failure), where the `default` below's `never` check makes
        // adding a fourth genResume mode without a case here a compile
        // error by construction, matching every exhaustive dispatch
        // elsewhere in this file.
        switch (e.mode) {
          case "next": {
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_DONE);
            code.i32Eq();
            this.openIfResult(recRefT);
            this.emitIterResult(
              recInfo,
              () => this.emitGenOutValue(null, info, genKey, e.loc),
              () => code.i32Const(1),
            );
            code.else_();

            if (info.idx.sent >= 0) {
              code.localGet(g);
              code.structGet(info.struct, info.idx.state);
              code.i32Const(GEN_SUSPENDED);
              code.i32Eq();
              this.openIf();
              code.localGet(g);
              if (e.arg !== null) {
                this.walkExpr(e.arg);
              } else {
                this.walkExpr({
                  kind: "dynFrom",
                  value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: e.loc },
                  type: DYN,
                  loc: e.loc,
                });
              }
              code.structSet(info.struct, info.idx.sent);
              this.close();
            }
            code.localGet(g);
            code.i32Const(INJECT_NEXT);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo);
            this.close();
            break;
          }
          case "return": {
            // The fast path is "not SUSPENDED" — UNSTARTED or DONE, the
            // only two states left once the reentrancy check above has
            // already ruled out RUNNING.
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_SUSPENDED);
            code.i32Ne();
            this.openIfResult(recRefT);
            // UNSTARTED-or-DONE fast path: {value: v, done: true}, marking
            // DONE (a no-op if it already was — Node's own idempotence).
            code.localGet(g);
            code.i32Const(GEN_DONE);
            code.structSet(info.struct, info.idx.state);
            this.emitIterResult(
              recInfo,
              () => this.emitGenOutValue(e.arg, info, genKey, e.loc),
              () => code.i32Const(1),
            );
            code.else_();

            // A bare `.return()` (e.arg === null, "the runtime sends
            // undefined" — lowerGenMethodCall's own framing, allowed for
            // ANY retT since JS never enforces a return type at runtime)
            // leaves $gen.retPark UNTOUCHED here: its raw storage
            // (mapTypeSoft(retT)) has no representation for "undefined"
            // when retT is concrete, and %gen.retPark's own reader has no
            // way to learn "this was conceptually undefined" once it is
            // retagged — a real gap, but an UNOBSERVED one for every
            // program this slice claims: the for-of desugar's own
            // IteratorClose call is the ONLY source of an argument-less
            // `.return()` in the corpus today, and its result is always
            // DISCARDED (lower-generators.ts's own comment: "the .return()
            // result record is dropped"), never read, so this is not yet
            // exercised where it would be visible. Flagged here rather
            // than silently assumed correct.
            if (e.arg !== null) {
              code.localGet(g);
              this.walkExpr(e.arg);
              code.structSet(info.struct, info.idx.retPark);
            }
            code.localGet(g);
            code.i32Const(INJECT_GENRET);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo);
            this.close();
            break;
          }
          case "throw": {
            // The frontend (lowerGenMethodCall, SC1071) never lets a
            // throw-mode node reach here with a null arg — asserted, not
            // silently trusted.
            if (e.arg === null) {
              throw new Error("genResume throw mode: arg is null (frontend must always supply one — SC1071)");
            }
            const arg = e.arg;

            // The fast path is "not SUSPENDED" — UNSTARTED or DONE, the
            // same two states "return"'s own fast path answers directly.
            // Node-probed: the body is NEVER entered; the caller's value
            // rethrows AT genResume's OWN call site, exactly like a plain
            // `throw e;` statement, and the generator becomes/stays DONE
            // (idempotent on an already-DONE generator).
            code.localGet(g);
            code.structGet(info.struct, info.idx.state);
            code.i32Const(GEN_SUSPENDED);
            code.i32Ne();
            this.openIf();
            code.localGet(g);
            code.i32Const(GEN_DONE);
            code.structSet(info.struct, info.idx.state);
            this.emitThrowValue(arg);
            this.emitUnwind();
            this.close();

            // SUSPENDED: fill the SAME exception cell an ordinary `throw`
            // statement fills (emitThrowValue — the identical write side),
            // then resume through the shared tail. Whether the body's own
            // try/catch takes it and continues, or it propagates out
            // uncaught, needs no throw-specific branch here — an injected
            // throw and an ordinary body throw are indistinguishable once
            // the cell is filled (emitResumeCallAndResult's own
            // unconditional emitPendingCheck already carries the uncaught
            // case, the same as every other may-throw call site).
            this.emitThrowValue(arg);
            code.localGet(g);
            code.i32Const(INJECT_THROW);
            code.structSet(info.struct, info.idx.inject);
            this.emitResumeCallAndResult(g, info, recInfo);
            break;
          }
          default: {
            const rest: never = e.mode;
            throw new Error(`genResume: unhandled mode "${rest}"`);
          }
        }
        this.releaseScratch(genRefT, g);
        return;
      }

      /* Regex literal: the one regex compiler (regex-compiler.ts, run at
       * build time — regex-fold.ts) compiles the pattern; a fenced
       * construct refuses by its key, a pattern Node rejects (an early
       * SyntaxError) refuses as invalid-pattern, and an accepted one is
       * interned via RegexBuilder.regexLiteral(). The literal's own text
       * is its source (a literal's text is already in source form). */
      case "regexLit": {
        const lit = foldRegexLiteral(e.pattern, e.flags);
        if (lit.kind === "refuse") {
          this.refuse(`expr:regexLit:${lit.key}`, e.loc);
          code.unreachable();
          return;
        }
        // .flags is ALWAYS canonical getter order (d g i m s u y), NEVER
        // source order (design §5.6 — THE named trap, 1200 reads this
        // back directly, S067's own register contract).
        const fnIdx = this.regex.regexLiteral(e.pattern, lit.flags, lit.bytes, lit.captureCount, lit.groupNames);
        code.call(fnIdx);
        // A fresh object per evaluation (board #301): lastIndex is state.
        code.call(this.regex.freshFn());
        return;
      }

      /* regexIntrinsic: P2 opens the three PREDICATE members (test,
       * source, flags — design §7.2); the other seven wait for P3/P4
       * and refuse by their own per-method name (design §2.5's
       * expr:<kind>:<feature> convention, item-8 ruling). */
      case "regexIntrinsic": {
        switch (e.method) {
          case "source":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 0); // source
            return;
          case "flags":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 1); // flags — already CANONICAL order, baked in at regexLiteral() time
            return;
          case "test": {
            // RegExp.prototype.test: RegExpBuiltinExec !== null (board
            // #301 — a global or sticky regex reads and writes lastIndex).
            const rs = this.regexState;
            const reLocal = this.acquireScratch(rs.reT);
            this.walkExpr(e.receiver);
            code.localTee(reLocal);
            // A subject that may be a view is matched in place (S3).
            const subj = this.walkWindowOperand(e.args[0]!);
            code.localGet(reLocal);
            code.call(rs.capNew());
            code.call(subj === "window" ? rs.bexecW() : subj === "value" ? rs.bexecV() : rs.bexec());
            this.releaseScratch(rs.reT, reLocal);
            return;
          }
          case "search": {
            // Symbol.search: ONE exec() at position 0, same shape as
            // "test" above, but returns the match's own START INDEX
            // (captureOut[0]) as f64, or -1 on no match — never a
            // boolean. No g/y fence needed: Symbol.search neither reads
            // nor writes lastIndex (js_regexp_Symbol_search read
            // directly — it saves/restores lastIndex around one exec,
            // net effect zero; design §4.7's own measured claim, now
            // doubly confirmed against the reference).
            // NOTE the operand shape is the OPPOSITE of "test": here the
            // receiver is the SUBJECT STRING (`str.search(re)`) and the
            // regex is args[0] — lower-containers.ts's own construction,
            // confirmed by reading it directly (a real bug caught by the
            // smoke test below: the first draft had these swapped, which
            // WasmGC validation caught immediately as a local.set type
            // mismatch — a subject string handed to a regex-typed local).
            // EVALUATION ORDER, separately: JS evaluates the RECEIVER
            // (the subject) before the argument (the regex) — `str.
            // search(re)` reads `str` first. The regex's own bytecode/
            // captureCount fields are needed EARLY here (to size
            // captureOut before exec()'s own operand push), so the
            // subject is stashed in its own scratch local FIRST (correct
            // JS order) and consumed LATER as exec()'s operand, rather
            // than re-walking e.receiver at that later point (which
            // would evaluate it a second time, doubling any side effect,
            // AND out of order).
            if (!this.windowOperandFlat(e.receiver)) {
              // A subject that may be a view: matched in place (S3).
              const subjV = this.acquireScratch(STR_VAL);
              this.walkValue(e.receiver);
              code.localSet(subjV);
              this.walkExpr(e.args[0]!);
              code.localGet(subjV);
              code.call(this.regexState.searchV());
              this.releaseScratch(STR_VAL, subjV);
              return;
            }
            const strRefT = this.strRef;
            const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
            const bcRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.bcType };
            const capRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regexInterp.capType };
            const subjLocal = this.acquireScratch(strRefT);
            this.walkExpr(e.receiver); // the subject string, evaluated FIRST (JS order)
            code.localSet(subjLocal);
            const reLocal = this.acquireScratch(regexRefT);
            this.walkExpr(e.args[0]!); // the regex, evaluated SECOND (JS order)
            code.localSet(reLocal);
            const bcLocal = this.acquireScratch(bcRefT);
            code.localGet(reLocal);
            code.structGet(this.regex.regexType, 2); // bytecode
            code.localSet(bcLocal);
            // captureArrayCount — same computation as "test" above.
            code.localGet(bcLocal);
            code.i32Const(RE_HEADER_REGISTER_COUNT);
            code.call(this.regexInterp.readU8());
            code.i32Const(1);
            code.i32Add();
            code.i32Const(1);
            code.i32ShrU();
            code.localGet(reLocal);
            code.structGet(this.regex.regexType, 3); // captureCount
            code.i32Add();
            this.releaseScratch(regexRefT, reLocal);
            const countLocal = this.acquireScratch(I32);
            code.localSet(countLocal);
            const capLocal = this.acquireScratch(capRefT);
            code.localGet(countLocal);
            code.call(this.regexInterp.newCaptureArray());
            code.localSet(capLocal);
            this.releaseScratch(I32, countLocal);
            code.localGet(bcLocal);
            code.localGet(subjLocal); // the subject, already evaluated above
            code.i32Const(0); // startIndex 0 — Symbol.search execs from 0 (lastIndex saved and restored)
            code.localGet(capLocal);
            code.call(this.regexInterp.exec());
            this.releaseScratch(strRefT, subjLocal);
            this.releaseScratch(bcRefT, bcLocal);
            // stack: i32 1/0 — branch directly, no local needed.
            code.ifResult(F64);
            code.localGet(capLocal);
            code.i32Const(0);
            code.arrayGet(this.regexInterp.capType); // captureOut[0] = the whole match's start offset
            code.f64ConvertI32S();
            code.else_();
            code.f64Const(-1);
            code.end();
            this.releaseScratch(capRefT, capLocal);
            return;
          }
          case "split":
          case "splitLimit": {
            // Symbol.split over any regex value (board #301: a regex held
            // in a variable no longer refuses) — regex-state.ts's split,
            // capture splicing included (S066). The regex's lastIndex is
            // untouched (the spec splits with a clone).
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            if (e.method === "splitLimit") {
              this.walkExpr(e.args[1]!); // the raw limit (ToUint32 in the helper)
              code.i32Const(1);
            } else {
              code.f64Const(0);
              code.i32Const(0);
            }
            code.call(this.regexState.split());
            return;
          }
          case "replace":
          case "replaceAll":
          case "collect":
          case "collectAll": {
            // Symbol.replace (regex-state.ts): a global regex starts from
            // lastIndex 0 (and ends there); a sticky one reads and writes
            // it. collect/collectAll are the function-replacer form's
            // collection phase. JS order: subject, regex, then the
            // template / positions array; replaceAll's non-global
            // TypeError comes after every argument is evaluated.
            const rs = this.regexState;
            const isAll = e.method === "replaceAll" || e.method === "collectAll";
            const isCollect = e.method === "collect" || e.method === "collectAll";
            const thirdT = isCollect ? rs.numT : this.strRef;
            const subjLocal = this.acquireScratch(this.strRef);
            const reLocal = this.acquireScratch(rs.reT);
            const thirdLocal = this.acquireScratch(thirdT);
            this.walkExpr(e.receiver);
            code.localSet(subjLocal);
            this.walkExpr(e.args[0]!);
            code.localSet(reLocal);
            this.walkExpr(e.args[1]!);
            code.localSet(thirdLocal);
            if (isAll) {
              this.emitRegexGlobalTypeError(reLocal, "String.prototype.replaceAll called with a non-global RegExp argument");
            }
            code.localGet(subjLocal);
            code.localGet(reLocal);
            code.localGet(thirdLocal);
            code.call(isCollect ? rs.collect() : rs.replace());
            this.releaseScratch(this.strRef, subjLocal);
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(thirdT, thirdLocal);
            return;
          }
          case "match":
          case "matchInto":
          case "exec":
          case "execInto": {
            // match: Symbol.match (every whole match for a global regex);
            // exec: RegExpBuiltinExec's row. Both answer the
            // `string[] | null` union; the *Into forms fill the positions
            // companion (matchInto leaves it empty for the every-match form).
            if (e.type.kind !== "union") {
              this.refuse("expr:regexIntrinsic:match:non-union-result", e.loc);
              code.unreachable();
              return;
            }
            const unionId = e.type.unionId;
            const def = this.unionDef(unionId);
            const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
            const arrTag = def.arms.findIndex((a) => typeEquals(a, arrayOf(STRING)));
            const arrSt = arrTag >= 0 ? this.unionArmStruct(unionId, arrTag, e.loc) : null;
            const unionVal = this.mapType(e.type, e.loc);
            if (nullTag < 0 || arrTag < 0 || arrSt === null || unionVal === null) {
              this.refuse("expr:regexIntrinsic:match:unexpected-arms", e.loc);
              code.unreachable();
              return;
            }
            const rs = this.regexState;
            const isExec = e.method === "exec" || e.method === "execInto";
            const into = e.method === "matchInto" || e.method === "execInto";
            const reLocal = this.acquireScratch(rs.reT);
            // A subject that may be a view is matched in place (S3).
            const subjExpr = isExec ? e.args[0]! : e.receiver;
            const subjFlat = this.windowOperandFlat(subjExpr);
            const subjT = subjFlat ? this.strRef : STR_VAL;
            const subjLocal = this.acquireScratch(subjT);
            const walkSubj = (): void => {
              if (subjFlat) this.walkExpr(subjExpr);
              else this.walkValue(subjExpr);
            };
            // JS order: match's receiver is the subject, exec's the regex.
            if (isExec) this.walkExpr(e.receiver);
            else walkSubj();
            code.localSet(isExec ? reLocal : subjLocal);
            if (isExec) walkSubj();
            else this.walkExpr(e.args[0]!);
            code.localSet(isExec ? subjLocal : reLocal);
            code.localGet(reLocal);
            code.localGet(subjLocal);
            if (into) this.walkExpr(e.args[1]!);
            else code.refNull(rs.numT.kind === "ref" ? rs.numT.typeIndex : 0);
            code.call(subjFlat ? (isExec ? rs.exec() : rs.match()) : isExec ? rs.execV() : rs.matchV());
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(subjT, subjLocal);
            const rowLocal = this.acquireScratch(rs.rowT);
            code.localTee(rowLocal);
            code.refIsNull();
            code.ifResult(unionVal);
            code.globalGet(this.unions.unitGlobal(nullTag));
            code.else_();
            code.i32Const(arrTag);
            code.localGet(rowLocal);
            code.structNew(arrSt);
            code.end();
            this.releaseScratch(rs.rowT, rowLocal);
            return;
          }
          case "matchAll":
          case "matchAllInto": {
            // The every-match drain, EAGER (unobservable: strings are
            // immutable and the spec drains a clone). Board #301: the
            // clone starts at the regex's lastIndex, which it never
            // writes. A non-global regex throws Node's TypeError.
            const rs = this.regexState;
            const subjLocal = this.acquireScratch(this.strRef);
            const reLocal = this.acquireScratch(rs.reT);
            const idxLocal = this.acquireScratch(rs.numT);
            this.walkExpr(e.receiver);
            code.localSet(subjLocal);
            this.walkExpr(e.args[0]!);
            code.localSet(reLocal);
            if (e.method === "matchAllInto") {
              this.walkExpr(e.args[1]!);
              code.localSet(idxLocal);
            } else {
              code.refNull(rs.numT.kind === "ref" ? rs.numT.typeIndex : 0);
              code.localSet(idxLocal);
            }
            this.emitRegexGlobalTypeError(reLocal, "String.prototype.matchAll called with a non-global RegExp argument");
            code.localGet(subjLocal);
            code.localGet(reLocal);
            code.localGet(idxLocal);
            code.call(rs.matchAll());
            this.releaseScratch(this.strRef, subjLocal);
            this.releaseScratch(rs.reT, reLocal);
            this.releaseScratch(rs.numT, idxLocal);
            return;
          }
          case "lastIndex":
            this.walkExpr(e.receiver);
            code.structGet(this.regex.regexType, 5);
            return;
          case "strReplace":
          case "strReplaceAll":
            // A STRING pattern with a template (board #301).
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.regexState.strReplace(e.method === "strReplaceAll"));
            return;
          case "strCollect":
          case "strCollectAll":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.regexState.strCollect(e.method === "strCollectAll"));
            return;
          case "setLastIndex":
            this.walkExpr(e.receiver);
            this.walkExpr(e.args[0]!);
            code.structSet(this.regex.regexType, 5);
            return;
          default: {
            // Every IrRegexIntrinsicMethod member has a case above (3
            // real, 7 refused) — this switch is PROVABLY exhaustive (TS
            // narrows `e` to `never` here), so this is dead code by
            // construction, matching bytesIntrinsic's own identical
            // nested-switch precedent just above.
            const exhaustive: never = e;
            throw new Error(`emitter bug: unhandled regexIntrinsic case (should be unreachable): ${String(exhaustive)}`);
          }
        }
      }

      /* templateStrings is the tagged-template strings OBJECT (string[]) —
       * INC-27 U2. `key` (the IR field) is the INTERNING key: the
       * front end duplicates one site per generic instantiation and both
       * copies carry the SAME key, so ONE per-key lazy global serves
       * every evaluation of every IR node sharing it — the closure-
       * interning precedent just above (`case "closure"`'s zero-capture
       * arm) is the SAME shape: globalGet, refIsNull, build-once,
       * globalSet, then read. `cooked`'s strings are compile-time known
       * (the front end has already resolved every escape), so the array
       * is built with an UNROLLED sequence of `vecs.set` calls, one per
       * element — no runtime loop needed. Frozenness is REGISTERED
       * (SEMANTICS S080), not built: nothing here makes the array
       * read-only, matching Node's own array exactly UNTIL a write is
       * attempted, which Node's real is frozen array rejects and this
       * tier's plain mutable vec accepts (S080's two measured shapes). */
      case "tplStringsDyn": {
        // S080: a tagged template's strings object for an implicit-any
        // JavaScript tag — one immortal DYNAMIC array per site, a `$dynTpl`
        // box (frozen; its `raw` companion), whose `raw` array is itself a
        // `$dynTpl` box holding the undefined immortal (frozen, no `raw`).
        let g = this.templateInternGlobals.get(`dyn:${e.key}`);
        if (g === undefined) {
          g = this.mb.addGlobal(this.dyn.dynRef(), true, (w) => {
            w.u8(0xd0); // ref.null $dyn
            w.sleb(this.dyn.dynT());
          });
          this.templateInternGlobals.set(`dyn:${e.key}`, g);
        }
        code.globalGet(g);
        code.refIsNull();
        this.openIf();
        const cooked = this.acquireScratch(this.dyn.arrRef());
        const raw = this.acquireScratch(this.dyn.arrRef());
        code.f64Const(0);
        code.call(this.vecs.newLen(this.dynVecInfo()));
        code.localSet(cooked);
        code.f64Const(0);
        code.call(this.vecs.newLen(this.dynVecInfo()));
        code.localSet(raw);
        e.cooked.forEach((s, i) => {
          code.localGet(cooked);
          this.dyn.boxStr(code, () => this.pushStrLit(s));
          code.call(this.dyn.arrPush());
          code.localGet(raw);
          this.dyn.boxStr(code, () => this.pushStrLit(e.raw[i]!));
          code.call(this.dyn.arrPush());
        });
        code.i32Const(DK.ARR);
        code.f64Const(0);
        code.localGet(cooked);
        code.i32Const(DK.ARR);
        code.f64Const(0);
        code.localGet(raw);
        code.globalGet(this.dyn.undefinedGlobal());
        code.structNew(this.dyn.tplT());
        code.structNew(this.dyn.tplT());
        code.globalSet(g);
        this.releaseScratch(this.dyn.arrRef(), raw);
        this.releaseScratch(this.dyn.arrRef(), cooked);
        this.close();
        code.globalGet(g);
        return;
      }
      case "templateStrings": {
        const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
        const vecInfo = this.vecInfoFor(stringVecKey, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        let g = this.templateInternGlobals.get(e.key);
        if (g === undefined) {
          g = this.mb.addGlobal(this.vecs.vecRef(vecInfo), true, (w) => {
            w.u8(0xd0); // ref.null
            w.sleb(vecInfo.struct);
          });
          this.templateInternGlobals.set(e.key, g);
        }
        code.globalGet(g);
        code.refIsNull();
        this.openIf();
        code.f64Const(e.cooked.length);
        code.call(this.vecs.newLen(vecInfo));
        const V = this.acquireScratch(this.vecs.vecRef(vecInfo));
        code.localSet(V);
        e.cooked.forEach((s, i) => {
          code.localGet(V);
          code.f64Const(i);
          this.pushStrLit(s);
          code.call(this.vecs.set(vecInfo));
        });
        code.localGet(V);
        this.releaseScratch(this.vecs.vecRef(vecInfo), V);
        code.globalSet(g);
        this.close();
        code.globalGet(g);
        return;
      }
      /* Unit values exist only inside unions (unionWrap intercepts them
       * before the walk, so a reached unitLit is refused loudly). */
      case "unitLit":
      /* Native FFI — a link-time C ABI, nothing to link against here. */
      case "ffiCall":
      /* Async. yieldExpr never reaches here in a function the lowering
       * accepted — it is what the pass consumes; one that survives
       * belongs to a REFUSED async function and reports as `fn:async`
       * before its body is walked (same for awaitExpr/awaitUnionExpr).
       * genResume (stage A3) has its own case below now — all three
       * modes (next/return/throw) are real emission. */
      case "yieldExpr":
      case "awaitExpr":
      case "awaitUnionExpr":
        this.refuse(`expr:${e.kind}`, e.loc);
        code.unreachable();
        return;

      /* Widening promise<T> into promise<void> (INC-27 U4): a type-only
       * reinterpret — every promise shares one struct, and a void await
       * reads no payload (the resumable lowering emits no settled-value
       * read for a void await), so the operand's promise IS the result.
       * Rejections flow through untouched. */
      case "promiseVoidWiden":
        this.walkExpr(e.value);
        return;

      /* The island → static PROMISE bridge (increment 21, stage C): a
       * re-wrap over a dyn PROMISE payload — see emitJsBridgePromise's
       * own doc. */
      case "jsBridgePromise":
        this.emitJsBridgePromise(e);
        return;

      /* Island value → dyn conversion (jsval ≡ dyn, increment 21): a
       * pure identity. The operand is ALREADY the exact (ref null $dyn)
       * the "dyn" target wants — dynFromJsval's native doc ("wraps BY
       * REFERENCE as the checked-dynamic tree's SCR_DYN_JSVAL kind... a
       * jsval crossing to unknown is aliasing-correct") is satisfied by
       * construction: there is no separate wrapper kind to build, so
       * "wrap" is "push what's already there." */
      case "dynFromJsval":
        this.walkExpr(e.value);
        return;

      /* Static → island marshal (jsval ≡ dyn, increment 21): design §5,
       * "this IS dynFrom" — literally: jsval and dyn share ONE wasm
       * representation, so "convert static T into a dyn tree" (the
       * dynFrom case above / dynFromHelper) already IS "convert static T
       * into a jsval." Scalars box directly (dynFrom's own scalar arms,
       * ported verbatim); a dyn-typed operand is already the target
       * representation (S014 island amendment below); JSON-safe
       * composites reuse dynFromHelper's EXACT per-typeKey walker, no
       * second walker family. */
      case "jsMarshal": {
        const vt = e.value.type;
        if (this.undefSlots && (vt.kind === "f64" || vt.kind === "bool" || vt.kind === "string") && mayBeSlotUndef(e.value as WExpr)) {
          // Unit U (SEMANTICS.md S119): the slot's undefined crosses as the
          // island's undefined (dynFrom's helper tests for it).
          const h = this.dynFromHelper(vt, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          if (vt.kind === "string") this.walkValue(e.value);
          else this.walkExpr(e.value);
          code.call(h);
          return;
        }
        switch (vt.kind) {
          case "regex":
            // A typed RegExp shared into dynamic code: the value's own
            // island box (dyn.ts regexBox), the same object.
            this.dyn.boxRegex(code, () => this.walkExpr(e.value));
            return;
          case "f64":
            this.dyn.boxNum(code, () => this.walkExpr(e.value));
            return;
          case "bool":
            // A literal boxes to the interned instance (dynFrom's own
            // optimization, ported: BOOL identity is by VALUE).
            if (e.value.kind === "boolLit") {
              code.globalGet(this.dyn.boolGlobal(e.value.value));
              return;
            }
            this.dyn.boxBool(code, () => this.walkExpr(e.value));
            return;
          case "string":
            this.dyn.boxStr(code, () => this.walkExpr(e.value));
            return;
          case "bigint": {
            // dynFrom's walker: a slot's undefined (null) crosses as the
            // dynamic undefined
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "undefinedT":
          case "nullT": {
            // A unit VALUE is the literal and nothing else (dynFrom's own
            // reasoning, ported: unit kinds live in union arms, and bare
            // they are unitLit — no operand to evaluate).
            if (e.value.kind !== "unitLit") {
              // Bucket names are currency (the jsOp case's own rule,
              // three arms below): jsMarshal's unimplemented shapes all
              // share the stable "expr:jsMarshal" aggregate, not a
              // fragmented per-shape name.
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            code.globalGet(vt.kind === "nullT" ? this.dyn.nullGlobal() : this.dyn.undefinedGlobal());
            return;
          }
          case "dyn":
            // THE S014 island amendment — LANDED (SEMANTICS.md S014,
            // "Amendment (increment 21 stage A, island crossing)"): the
            // native island DEEP-COPIES a dyn operand across the marshal
            // boundary; jsval ≡ dyn makes that boundary representationally
            // free, so this tier ALIASES instead — matching the
            // bytes-alias precedent (S014's own prior per-lane split) and,
            // more importantly, matching NODE (no boundary exists in Node
            // at all, so no aliasing question can arise there). The entry
            // records the corpus evidence directly (2579/2583/2585/2632
            // construct this arm and pass byte-for-byte) and the
            // wasm-emitter.test.ts unit pin (identity, not a Node
            // comparison — the aliasing-vs-copying CHOICE itself is not
            // corpus-observable: doing so would require mutating through
            // one reference and reading the mutation through the other
            // AFTER the marshal, which the native-vs-Node byte-for-byte
            // contract already rules out on its own — any program that
            // pinned it would already fail on native).
            this.walkExpr(e.value);
            return;
          case "record":
          case "array":
          // Unit I: a union crosses by its runtime tag (dynFromHelper's
          // union arm — the arm's own conversion, a unit arm the island's
          // own undefined/null), the same walker an `unknown` crossing uses.
          // A URL crosses by reference (dynFromHelper's url arm).
          case "union":
          case "url":
          // Unit P (corpus 2633): a static promise crosses BY REFERENCE —
          // dynFromHelper's promise arm boxes the promise struct itself as
          // DK.PROMISE (INC-27 U4), so the island sees a real promise
          // (`typeof` "object", `===` across crossings, `await`/`then`
          // through %w.dynprom.resolve's identity) with Node's timing, and
          // a non-dyn payload converts at the first dyn read (PROM_CONV).
          case "promise": {
            // The composite conversion reuses dynFrom's per-typeKey
            // walker verbatim (dynFromHelper) — see the case header.
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "bytes": {
            // SEMANTICS.md S014's bytes exception (increment 18 stage C)
            // extends to the island direction UNCHANGED, not re-derived:
            // dynFromHelper's "bytes" arm (emitDynFromBody, the SAME
            // walker record/array reuse above) already boxes the
            // caller's `$bytes` struct ref directly — never a copy — and
            // jsval ≡ dyn means marshaling a bytes<u8> value into the
            // island is representationally the identical operation as
            // marshaling one into `dyn`. This is NOT the "native lane's
            // bytes marshal-IN is a COPY" case this file's own header
            // comment used to warn about (stage-A prose, now corrected):
            // that was a warning against transcribing the LLVM
            // reference's copy behavior here, which would have
            // CONTRADICTED S014's own registered per-lane split (wasm
            // aliases bytes, matching Node; native copies, an accepted
            // divergence). Measured directly (oracle probe,
            // scratchpad/oracle/bytes-alias.mjs): Node's `any`/`unknown`
            // erase to the SAME reference, so `f(x){x[0]=99}` on a value
            // that later crosses into `any` is observed through every
            // view — exactly S014's existing bytes measurement, and the
            // island boundary is not a distinct boundary in Node at all
            // (no corpus program can pin the alias-vs-copy choice here,
            // same S014 argument: doing so would already fail on native).
            if (e.isBuffer === true && vt.elem === "u8") {
              this.emitBufferDynBox(e.value);
              return;
            }
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "func": {
            // The host-closure wrap (increment 21 gate 4): a STATICALLY
            // typed closure crossing INTO the island as a real callable
            // dyn FUNC value — validate.ts only admits this shape when
            // canMarshalTypedFuncIntoIsland(vt) holds (arity within the
            // host-call buffer, every param/return classifies). Reuses
            // `dynFnBox` UNCHANGED — the SAME per-signature box/thunk
            // pair the checked-dynamic `unknown` boundary already builds
            // (dynFromHelper's own "func" arm, right below the jsMarshal
            // switch): boxed ANONYMOUSLY, matching that walker's own
            // reasoning verbatim (jsMarshal's IR node carries no name
            // field — the NAMED spelling belongs to the "dynFrom"
            // EXPRESSION specifically, which has `fnName` at hand; this
            // is a different node). The island-REST ABI form (a trailing
            // `(...args) => ...` collecting surplus arguments as one
            // jsval array — canMarshalTypedFuncIntoIsland's OWN
            // `t.rest === true` branch) boxes through the same pair
            // (unit A1): `dynFnThunk` packs every argument past the
            // leading list into a fresh array for the last slot. Only
            // the dyn-rest form (restAbi absent — never a legal
            // jsMarshal source) still refuses, under the SAME stable
            // "expr:jsMarshal" aggregate bucket every other
            // unimplemented jsMarshal shape uses (the census-currency
            // rule this case's own `default` arm states two paragraphs
            // down).
            if (vt.rest === true && vt.restAbi !== "jsval") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            const box = this.dynFnBox(vt, e.loc);
            if (box === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            // U1a: a marshaled function carries its binding's spelling
            // (S020), as dynFrom's box does.
            if (e.fnName !== undefined && e.fnName !== "") this.pushStrLitInto(code, e.fnName);
            else code.refNull(this.strType);
            if (e.srcText !== undefined) this.pushStrLitInto(code, e.srcText);
            else code.refNull(this.strType);
            // Unit U4: whether it owns `prototype` (arrows and methods do
            // not: `new` on one throws), stamped by the lowering.
            code.i32Const(e.fnProto ?? 0);
            code.i32Const(e.fnLength ?? this.declaredArity(vt));
            code.call(box);
            return;
          }
          default:
            // object: a legal jsMarshal source per
            // canMarshalIntoIsland/validate.ts, but NOT exercised by any
            // stage-A target program (op census: zero jsMarshal:in:<kind>
            // hits across the 64 for these) — each needs its own
            // semantics audit before landing (promise is the bridge, not
            // a copy). Unlike dynFrom (whose per-shape names are the
            // established convention for THAT node), jsMarshal keeps the
            // stable "expr:jsMarshal" aggregate bucket here — the
            // census-currency rule.
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
        }
      }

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
          case "truthy": {
            // scr_dyn_truthy — total, never throws (the JSVAL arm dyn.ts
            // carries is dead: no dyn box is ever tagged DK.JSVAL here).
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.truthy());
            return;
          }
          case "typeof": {
            // scr_dyn_typeof — total, never throws (same dead-JSVAL-arm
            // reasoning as truthy).
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.typeOf());
            return;
          }
          case "toStr": {
            // `String(u)` over the dyn tree, with GH #134's object
            // protocol: a `toString` / `valueOf` member is called (dyn.ts
            // toStrUser), its throw propagates.
            this.walkExpr(e.args[0]!);
            code.call(this.dyn.toStrUser());
            this.emitPendingCheck();
            return;
          }
          case "getProp": {
            // `name` carries the property (a compile-time string, not an
            // arg — nodes.ts's jsOp doc). keyGet MAY THROW (a nullish
            // receiver), so the call site owns the pending check —
            // exactly the existing dynKeyGet route-through's shape.
            //
            // F1 (increment 21 review): `name` may ALSO be a real
            // prototype member this tier does not model — protoFenceGet
            // PropHelper's own header has the full per-kind rule. It is
            // only reached when `name` matches at least one closed
            // table; every OTHER name (the overwhelming majority — plain
            // object fields, PLUS "length"/canonical indices on ARR/STR
            // and "name"/"length" on FUNC, S020 — none of those are
            // members of any table below) keeps this exact call shape,
            // unchanged: the modeled names never even reach the fence
            // helper, let alone need a runtime check for them there.
            if (e.name === undefined) throw new Error("emitter bug: jsOp getProp without a name");
            const name = e.name;
            // "__proto__"/"caller"/"arguments" ride the gate as SPECIAL
            // names rather than table members (review round 3, R1/R2):
            // they are ACCESSORS (an own-property/proto pair, or a
            // strict-mode throwing accessor), never function-valued, so
            // the function-shaped tables below cannot correctly hold
            // them without lying about what those tables mean. All three
            // are real, Node-measured own/chain members that this tier
            // does not model — S015 does not excuse silently answering
            // undefined for jsval any more than it does for a tabled
            // method name (this case's own header comment already makes
            // that argument for the tables; it applies identically here).
            this.walkExpr(e.args[0]!);
            if (name === "length") {
              // Unit H: an island ARRAY's length (the `any[]` loop bound)
              // straight off its vector; every other kind keeps keyGet.
              const dynRef = this.dyn.dynRef();
              const r = this.acquireScratch(dynRef);
              code.localSet(r);
              code.localGet(r);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.ARR);
              code.i32Eq();
              this.openIfResult(dynRef);
              this.dyn.boxNum(code, (c) => {
                if (this.viewsLive) {
                  // An array view's length is its accessor's.
                  this.dyn.isView(c, (x) => x.localGet(r));
                  c.ifResult(I32);
                  c.localGet(r);
                  c.call(this.dyn.viewLen());
                  c.else_();
                  this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(r)));
                  c.end();
                } else {
                  this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(r)));
                }
                c.f64ConvertI32U();
              });
              code.else_();
              code.localGet(r);
              this.emitDynGetProp(code, name, this.ctorKeepsUndefined(e.loc), e.loc);
              this.close();
              this.releaseScratch(dynRef, r);
              this.emitPendingCheck();
              return;
            }
            this.emitDynGetProp(code, name, this.ctorKeepsUndefined(e.loc), e.loc);
            this.emitPendingCheck();
            return;
          }
          case "setProp": {
            if (e.name === undefined) throw new Error("emitter bug: jsOp setProp without a name");
            if (icCacheableKey(e.name)) {
              // U8c: a literal-key write through the store cache.
              this.emitIcSet(e.name, (e as { sloppy?: boolean }).sloppy === true, e.args[0]!, e.args[1]!);
              this.emitPendingCheck();
              return;
            }
            this.walkExpr(e.args[0]!);
            this.pushStrLit(e.name);
            this.walkExpr(e.args[1]!);
            code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            return;
          }
          case "getIdx": {
            // Unit H: `any[]` IS the island array, so `xs[i]` over a
            // number index is the hot path — an ARR receiver with an
            // in-range integral index reads its slot directly; everything
            // else takes the generic key route below.
            if (e.args[1]!.kind === "jsMarshal" && e.args[1]!.value.type.kind === "f64") {
              this.loopNum.emitNumIndex(e.args[0]!, e.args[1]!.value, null);
              return;
            }
            // The index is a full jsval (validate.ts: every jsOp arg is
            // jsval-typed) — emitJsvalIndexKeyString reduces it to the
            // strRef keyGet wants; keyGet's OWN canonIdx call handles the
            // ARR-vs-OBJ dispatch, so no numeric special-case belongs
            // here.
            this.walkExpr(e.args[0]!);
            this.emitJsvalIndexKeyString(e.args[1]!);
            code.i32Const(0);
            code.call(this.dyn.keyGet());
            this.emitPendingCheck();
            return;
          }
          case "setIdx": {
            const sloppyWrite = (e as { sloppy?: boolean }).sloppy === true;
            if (!sloppyWrite && e.args[1]!.kind === "jsMarshal" && e.args[1]!.value.type.kind === "f64") {
              this.loopNum.emitNumIndex(e.args[0]!, e.args[1]!.value, e.args[2]!);
              return;
            }
            this.walkExpr(e.args[0]!);
            this.emitJsvalIndexKeyString(e.args[1]!);
            this.walkExpr(e.args[2]!);
            code.call(sloppyWrite ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            return;
          }
          case "objLit": {
            // Args alternate key/value jsvals, keys ALREADY marshaled
            // strings (nodes.ts's objLit doc) — unbox the key directly
            // (STR-kind by frontend construction) rather than routing
            // through the general index-key reducer. Never throws
            // (pure construction; objPut/pushNewObj cannot fail).
            //
            // Review round 3, R3: a LITERAL "__proto__" key is NOT an
            // ordinary own entry in real JS — `{__proto__: v}` is the
            // spec's prototype-SETTER special form (a non-object `v` is
            // a silent no-op; the object's prototype never changes and
            // no own property named "__proto__" is ever created), where
            // this tier's objPut would otherwise store it as a plain own
            // entry (measured: `{__proto__: 5}.__proto__` answers
            // "number" here, "object" on BOTH Node and the C reference —
            // a wasm-ALONE divergence, unlike the R1 getProp-side
            // "__proto__" fence, which matches C/Node's own silent-
            // divergence-free need for a LOUD stance since S015 does not
            // extend to jsval). Refused at COMPILE TIME, not a runtime
            // fence: every objLit key is statically known here (every
            // producer builds it as `jsMarshal(strLit(name))` — lower-
            // exprs.ts's pushProp, lowerer.ts's recordToJsvalHelper,
            // lower-island.ts's namespace/object-literal builders, all
            // four checked), so the earliest possible loudness applies,
            // and it collapses the read-side asymmetry a runtime-only
            // fence would leave (`{__proto__:5}.__proto__` vs
            // `{plain:1}.__proto__` behaving differently is exactly the
            // shape a compile-time refusal on the WRITE side avoids by
            // construction — the value never gets stored to begin with).
            // The COMPUTED-key variant (`{[k]: v}` where the checker
            // cannot see the key's runtime value at all, "__proto__"
            // included) already refuses upstream, at the frontend
            // (SC1090, lower-exprs.ts/lower-island.ts's own "this
            // property form" fences on non-identifier/non-string-literal
            // keys) — this is the LITERAL-key sibling of that same
            // boundary, just enforced here because the literal form
            // otherwise compiles fine as an ordinary key.
            for (let i = 0; i + 1 < e.args.length; i += 2) {
              const keyArg = e.args[i]!;
              if (keyArg.kind === "jsMarshal" && keyArg.value.kind === "strLit" && keyArg.value.value === "__proto__") {
                this.refuse("jsOp:objLit-proto-key", e.loc);
                code.unreachable();
                return;
              }
            }
            const o = this.acquireScratch(this.dyn.objRef());
            const litFields: { key: IrExpr; value: IrExpr }[] = [];
            for (let i = 0; i + 1 < e.args.length; i += 2) litFields.push({ key: e.args[i]!, value: e.args[i + 1]! });
            if (this.emitLitShaped(litFields, o)) {
              // U8c: built through the site's final shape (lit-shape.ts).
              this.dyn.boxObj(code, (c) => c.localGet(o));
              this.releaseScratch(this.dyn.objRef(), o);
              return;
            }
            this.dyn.pushNewObj(code, false);
            code.localSet(o);
            const dynT = this.dyn.dynT();
            for (let i = 0; i + 1 < e.args.length; i += 2) {
              code.localGet(o);
              this.walkExpr(e.args[i]!);
              code.structGet(dynT, DYN_REF);
              emitFlatCast(code, this.strType);
              this.walkExpr(e.args[i + 1]!);
              code.call(this.dyn.objPut());
            }
            this.dyn.boxObj(code, (c) => c.localGet(o));
            this.releaseScratch(this.dyn.objRef(), o);
            return;
          }
          case "arrLit": {
            // Args are the elements, already jsvals. Never throws.
            const a = this.acquireScratch(this.dyn.arrRef());
            emitDynArrLit(this.dyn, code, this.vecs.newLen(this.dynVecInfo()), a, e.args, e.holes, (el) => this.walkExpr(el));
            this.releaseScratch(this.dyn.arrRef(), a);
            return;
          }
          case "undefLit":
            code.globalGet(this.dyn.undefinedGlobal());
            return;
          case "nullLit":
            code.globalGet(this.dyn.nullGlobal());
            return;
          // Increment 21 stage B: the coercion ops, over jsval ≡ dyn
          // payloads, JS-exact (ToPrimitive/ToNumber/ToString via
          // jsToNumber/dyn.toStr, never engine hooks — this closed
          // island world has none, so the "default"/"number" ToPrimitive
          // hints land the SAME place, see jsToNumber's own header).
          // Board #251 changed the picture for the arithmetic and
          // relational ops: each operand first runs %w.dyn.toPrimitive,
          // which CALLS an object's own valueOf / toString and propagates
          // its throw (a pending check after each operand). The rest of
          // the conversion cannot throw (strToNum's own grammar failures
          // are NaN, not exceptions; jsPowHelper computes every operand
          // pair). Every op still seeds may-throw in the IR contract
          // (nodes.ts:4864) for uniformity with the native/engine lanes;
          // this static implementation is STRONGER (§8's "objLit cannot
          // run engine getters" precedent, same shape here).
          case "add": {
            // U8a (loop-num.ts): a typed-number or `length` operand stays
            // unboxed when both operands are numbers.
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitArith("add", e.args, e.loc);
              return;
            }
            // Board #251: both operands evaluate, then each runs
            // ToPrimitive (an own valueOf / toString is called, its throw
            // propagates) left to right, before the string-or-number
            // decision — the engine's order on the native lanes.
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynArithLocals("add", a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "sub": case "mul": case "div": case "mod": {
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitArith(op, e.args, e.loc);
              return;
            }
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynArithLocals(op, a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "pow": {
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynToPrimInPlace(a);
            this.emitDynToPrimInPlace(b);
            this.openBigDyn(a, b, this.dyn.dynRef(), () => code.call(this.bigDynArithFn("pow")));
            this.dyn.boxNum(code, (c) => {
              c.localGet(a);
              c.call(this.jsToNumberHelper());
              c.localGet(b);
              c.call(this.jsToNumberHelper());
              c.call(this.jsPowHelper());
            });
            this.closeBigDyn(true);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "neg": case "plus": {
            // ToNumber with the object protocol (%w.dyn.toNumber: an own
            // valueOf/toString is called, its throw propagates) -- the
            // conversion a Math member's island argument rides too
            // (lower-island.ts lowerMathArgs, board #263).
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            if (op === "neg") this.openBigDyn(a, a, this.dyn.dynRef(), () => code.call(this.bigDynArithFn("neg")));
            this.dyn.boxNum(code, (c) => {
              c.localGet(a);
              c.call(this.dynToNumberFn());
              if (op === "neg") c.f64Neg();
            });
            if (op === "neg") this.closeBigDyn(false);
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), a);
            return;
          }
          // lt/le/gt/ge/eq/neq's RESULT KIND is "bool" (jsOpResultKind,
          // nodes.ts:4986), NOT "jsval" — a raw unboxed i32 (mapType(bool)
          // = I32), same representation `<` on typed numbers already
          // uses. EARLIER DRAFT BUG (caught by actual compile+run, not
          // just tsc): these arms originally routed their i32 result
          // through `dyn.boxBool`, producing a boxed `$dyn` struct where
          // the caller (whatever consumes this jsOp's "bool"-typed
          // result — here, console.log's boolean formatter) expects a
          // bare i32. WebAssembly's own validator caught it exactly
          // ("local.set[0] expected type i32, found struct.new") — a
          // real, if late, backstop for the "never miscompile" rule.
          case "lt": case "le": case "gt": case "ge": {
            // U8a (loop-num.ts): `i < xs.length` and its kin compare in
            // f64 when both operands are numbers, with no box built.
            if (this.loopNum.applies(e.args)) {
              this.loopNum.emitRel(op, e.args, e.loc);
              return;
            }
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            this.emitDynRelLocals(op, a, b);
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          case "eq": case "neq": {
            // CORRECTION against the design doc's draft (which called
            // these "loose eq/neq" — WRONG, measured and now fixed):
            // the C reference is authoritative here and unambiguous —
            // scr_runtime.h's SCR_JSOP_EQ/NEQ are commented "strict ==="/
            // "strict !==" verbatim, and scr_jsval_cmp/scr_jsval_eq call
            // an engine helper closure at that op index. Empirically
            // confirmed too: `a === b` on two jsval operands lowers to
            // jsOp:eq (walkExpr dump), and every corpus program that
            // reaches "eq"/"neq" spells `===`/`!==` in source (grepped
            // all six: 1587/2074/2365/2578/2667/768 plus 2581/2583's
            // `!==`) — none spell `==`/`!=`. Using loose equality here
            // would have been a REAL correctness bug, not just extra
            // unneeded generality: `x === undefined` must answer false
            // when x is null (strict), which loose equality gets wrong
            // (null == undefined is true). So this is a straight
            // `dyn.strictEq()` call — the SAME, already-tested machinery
            // the checked-dynamic world's own `===` already uses; no new
            // coercion logic needed at all for this op.
            // U8a (loop-num.ts): `x === null` / `x === undefined` is a
            // kind test, with no call.
            if (this.loopNum.emitNullishEq(op === "neq", e.args)) return;
            this.walkExpr(e.args[0]!);
            const a = this.acquireScratch(this.dyn.dynRef());
            code.localSet(a);
            this.walkExpr(e.args[1]!);
            const b = this.acquireScratch(this.dyn.dynRef());
            code.localSet(b);
            code.localGet(a);
            code.localGet(b);
            code.call(this.dyn.strictEq());
            if (op === "neq") code.i32Eqz();
            this.releaseScratch(this.dyn.dynRef(), a);
            this.releaseScratch(this.dyn.dynRef(), b);
            return;
          }
          // Zero measured need across the 64 (op census: instanceOf/not/
          // iterNew/optCallMethod all count=0) — named arms so a future
          // producer cannot silently fall into a bare-else, but no
          // machinery is built for them yet; same stable "expr:jsOp"
          // bucket as every other still-unimplemented op below (bucket
          // names are census currency — see the header this replaces).
          case "instanceOf": {
            // Unit U4: the prototype-chain walk (objmodel.ts instanceOf).
            this.walkExpr(e.args[0]!);
            this.walkExpr(e.args[1]!);
            code.call(this.dyn.om.instanceOf());
            this.emitPendingCheck();
            return;
          }
          case "not":
          case "iterNew":
          case "optCallMethod":
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
          // The call family, gate 2: callMethod dispatches through the
          // EXISTING S023-style `dyn.invoke(name)` ladder — built for
          // the checked-dynamic world, reused verbatim under jsval ≡ dyn
          // (its OBJ arm already does keyed-get + FUNC check +
          // this-bracket via thisPush/thisPop around callFn(), which is
          // the "program-defined method" dispatch stage B would
          // otherwise have had to build from scratch; its ARR/STR/FUNC
          // arms already model most of the census's 33-name inventory,
          // extended this gate with STR replace/replaceAll and NUM
          // toFixed/toString — see dyn.ts's NUM_METHODS/STR_METHODS).
          // An unmodeled (kind, method) pair throws Node's own
          // catchable "not a function" or (for names invoke() DOES
          // gate but the receiver kind doesn't match) throwUnsupported
          // — never a silent wrong answer, matching S023.
          case "callMethod": {
            if (e.name === undefined) throw new Error("emitter bug: jsOp callMethod without a name");
            const name = e.name;
            // The callee as V8 spells it for "<x> is not a function" (the
            // front end's rendering, board #243 review), else the name.
            const what = e.spelling ?? name;
            // globalGet's CLOSED TABLE (increment 21 stage B, gate 3):
            // jsOp:globalGet never produces a real runtime "ambient
            // object" value — it is recognized here as a STATIC IR
            // SHAPE, `callMethod(globalGet("<Name>"), method, args)`,
            // matched BEFORE walkExpr ever runs on the receiver
            // sub-expression (a bare globalGet reached any other way —
            // not the direct callee/receiver of construct/callMethod —
            // still refuses named, in jsOp's own switch below). This is
            // the design doc's own rule: "the wasm emitter pattern-
            // serves the CLOSED table" rather than building a generic
            // ambient-object representation nothing else needs.
            const globalGetName =
              e.args[0]!.kind === "jsOp" && e.args[0]!.op === "globalGet" ? e.args[0]!.name : undefined;
            if (globalGetName === "AbortSignal") {
              // #227: AbortSignal.timeout(delay) and the argument-less
              // AbortSignal.abort() (fetch.ts); a reason for abort() and
              // AbortSignal.any are not modelled.
              if (this.fetchBlocked) {
                this.refuse("fetch:with-net-or-child", e.loc);
                code.unreachable();
                return;
              }
              if (name === "timeout" && e.args.length === 2) {
                this.walkExpr(e.args[1]!);
                code.call(this.fetch.timeoutFn());
                this.emitPendingCheck();
                return;
              }
              if (name === "abort" && e.args.length === 1) {
                code.call(this.fetch.abortNowFn());
                return;
              }
              this.refuse(name === "abort" ? "fetch:AbortSignal.abort:reason" : `fetch:AbortSignal.${name}`, e.loc);
              code.unreachable();
              return;
            }
            if (globalGetName === "Promise" && name === "all") {
              this.emitIslandPromiseAll(e);
              return;
            }
            if (globalGetName === "Promise" && name === "resolve") {
              // The import bridge's spine (increment 21 stage C,
              // lower-island.ts:365–366): `Promise.resolve()`, ALWAYS
              // zero-arg — the compiler's own synthesis never calls it
              // any other way (a user-visible `Promise.resolve(x)` never
              // reaches jsOp at all: lower-calls.ts's own coercion routes
              // a jsval receiver through jsBridgePromise + the static
              // promise combinators BEFORE the method call lowers). Mint
              // a promise, settle it FULFILLED with the engine's own
              // undefined (spec: resolve() with no value resolves to
              // undefined), and box it as a dyn PROMISE payload — the
              // SAME struct jsOp:callMethod("then") and jsBridgePromise
              // read back (DK.PROMISE's ref field IS the promise struct
              // itself, an opaque `eq` handle from dyn's own vantage).
              if (e.args.length !== 1) {
                // Unreachable via the compiler's own synthesis (see
                // above), but not validator-guaranteed — a refusal, not
                // an ICE, and under the SAME stable `expr:jsOp` aggregate
                // every other unmodeled jsOp shape uses (bucket names
                // are census currency; a fragmented per-shape name here
                // would be the same mistake jsMarshal's own case once
                // made, F12/SB11's precedent).
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              const p = this.acquireScratch(this.proms.promRef());
              code.call(this.proms.mint());
              code.localSet(p);
              code.localGet(p);
              code.i32Const(EXC_REF);
              code.f64Const(0);
              code.globalGet(this.dyn.undefinedGlobal());
              code.i32Const(-1);
              code.i32Const(1);
              code.call(this.proms.settle());
              code.i32Const(DK.PROMISE);
              code.f64Const(0);
              code.localGet(p);
              code.structNew(this.dyn.dynT());
              this.releaseScratch(this.proms.promRef(), p);
              return;
            }
            if (globalGetName === "JSON" && name === "stringify") {
              // The engine's OWN JSON.stringify (2171's own header) —
              // stringifyDyn is THE existing entry point a dyn-rooted
              // `JSON.stringify` already lowers to (json.ts's own doc);
              // jsval ≡ dyn makes it directly reusable, unchanged, for
              // an island receiver. `replacer` (args[2]) is not a
              // measured need (2171/2475 both pass `null` or omit it)
              // and is not modeled — a non-null replacer function is a
              // different, unmeasured shape. `space` (args[3]) IS
              // measured (2171: `JSON.stringify(issue, null, 2)`) —
              // built at RUNTIME from the space argument's own dyn kind
              // (NUM → that many spaces, clamped [0,10] per spec; STR →
              // its own text; anything else → no indent), unlike the
              // static `jsonStringify` node's compile-time-folded
              // `indent` field, since a jsOp arg is never a compile-time
              // constant here.
              this.walkExpr(e.args[1]!);
              const v = this.acquireScratch(this.dyn.dynRef());
              code.localSet(v);
              code.localGet(v);
              code.call(this.json.stringifyDyn());
              this.emitPendingCheck();
              const compact = this.acquireScratch(this.strRef);
              code.localSet(compact);
              if (e.args.length > 3) {
                this.walkExpr(e.args[3]!);
                const space = this.acquireScratch(this.dyn.dynRef());
                code.localSet(space);
                const indentStr = this.acquireScratch(this.strRef);
                code.localGet(space);
                code.structGet(this.dyn.dynT(), DYN_KIND);
                code.i32Const(DK.NUM);
                code.i32Eq();
                code.ifResult(this.strRef);
                {
                  const n = this.acquireScratch(F64);
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_NUM);
                  code.f64Trunc();
                  code.f64Const(0);
                  code.f64Max();
                  code.f64Const(10);
                  code.f64Min();
                  code.localSet(n);
                  this.pushStrLit(" ");
                  code.localGet(n);
                  code.call(this.strs.repeat());
                  this.releaseScratch(F64, n);
                }
                code.else_();
                {
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_KIND);
                  code.i32Const(DK.STR);
                  code.i32Eq();
                  code.ifResult(this.strRef);
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  code.f64Const(0);
                  code.f64Const(10);
                  code.call(this.strs.slice());
                  code.else_();
                  this.pushStrLit("");
                  code.end();
                }
                code.end();
                code.localSet(indentStr);
                this.dyn.boxStr(code, (c) => {
                  c.localGet(compact);
                  c.localGet(indentStr);
                  c.call(this.json.indent());
                });
                this.releaseScratch(this.strRef, indentStr);
                this.releaseScratch(this.dyn.dynRef(), space);
              } else {
                this.dyn.boxStr(code, (c) => c.localGet(compact));
              }
              this.releaseScratch(this.strRef, compact);
              this.releaseScratch(this.dyn.dynRef(), v);
              return;
            }
            if (globalGetName === "Object" && name === "create") {
              // Unit A2: `Object.create(proto)` on the island — a null-
              // prototype object for null, a LINKED object (live
              // delegation, dyn.ts's unit-A2 section) for an object, V8's
              // TypeError for a primitive, a named refusal for the
              // prototypes this tier does not chain through. The
              // properties argument is not modeled.
              if (e.args.length !== 2) {
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              this.walkExpr(e.args[1]!);
              code.call(this.dyn.objCreate());
              this.emitPendingCheck();
              return;
            }
            if (globalGetName === "Number" && (name === "isInteger" || name === "isSafeInteger")) {
              // Oracle-measured (2474's own need): NO coercion — a
              // string that "looks numeric" answers false, same as a
              // NaN/Infinite number. `isSafeInteger` is `isInteger` AND
              // |x| <= 2^53-1 exactly (Number.MAX_SAFE_INTEGER).
              this.walkExpr(e.args[1]!);
              const x = this.acquireScratch(this.dyn.dynRef());
              code.localSet(x);
              this.dyn.boxBool(code, (c) => {
                c.localGet(x);
                c.structGet(this.dyn.dynT(), DYN_KIND);
                c.i32Const(DK.NUM);
                c.i32Eq();
                c.ifResult(I32);
                {
                  c.localGet(x);
                  c.structGet(this.dyn.dynT(), DYN_NUM);
                  const n = this.acquireScratch(F64);
                  c.localSet(n);
                  c.localGet(n);
                  c.f64Trunc();
                  c.localGet(n);
                  c.f64Eq();
                  c.localGet(n);
                  c.localGet(n);
                  c.f64Sub();
                  c.f64Const(0);
                  c.f64Eq(); // finite: n - n === 0 (false for ±Infinity/NaN)
                  c.i32And();
                  if (name === "isSafeInteger") {
                    c.localGet(n);
                    c.i64ReinterpretF64();
                    c.i64Const(0x7fffffffffffffffn);
                    c.i64And();
                    c.f64ReinterpretI64();
                    c.f64Const(9007199254740991);
                    c.f64Le();
                    c.i32And();
                  }
                  this.releaseScratch(F64, n);
                }
                c.else_();
                c.i32Const(0);
                c.end();
              });
              this.releaseScratch(this.dyn.dynRef(), x);
              return;
            }
            this.walkExpr(e.args[0]!);
            const recv = this.acquireScratch(this.dyn.dynRef());
            code.localSet(recv);
            // toUpperCase/toLowerCase: casing.ts's EXISTING static
            // case-mapping helpers (increment 20's libunicode port,
            // already used for plain `string`-typed receivers,
            // emitter.ts:7970) — dyn.invoke()'s ladder has no case-
            // mapping arm of its own (measured: 1595/761/762/762's
            // `.toUpperCase()` on `any`-typed receivers is the need;
            // reusing the SAME tables rather than a second port).
            // Receiver-kind checked at runtime (compile-time `name` is
            // known, but the receiver's KIND is not); any OTHER kind
            // (Node would throw "X.prototype.toUpperCase is not a
            // function" or similar) falls through to the normal
            // `dyn.invoke` path below, which answers Node's own
            // catchable "not a function" — no measured corpus need
            // exercises that mismatch, but it is not a silent wrong
            // answer either way.
            if (name === "toUpperCase" || name === "toLowerCase") {
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.STR);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              this.dyn.boxStr(code, (c) => {
                c.localGet(recv);
                c.structGet(this.dyn.dynT(), DYN_REF);
                emitFlatCast(c, this.strType);
                c.call(name === "toUpperCase" ? this.casing.toUpperCase() : this.casing.toLowerCase());
              });
              code.else_();
              {
                const argsVec0 = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(argsVec0);
                code.localGet(recv);
                code.localGet(argsVec0);
                this.pushStrLit(what);
                code.call(this.dyn.invoke(name));
                this.releaseScratch(this.dyn.arrRef(), argsVec0);
              }
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // split: strings.ts's EXISTING static `.split()` (761's
            // measured need, `s.split(" ")` on an `any`-typed receiver
            // — the STATIC-string form used elsewhere, e.g. 1113,
            // already worked before this gate; only the island-routed
            // form was missing). Its result is a vector of RAW strings
            // (strings.ts's own vec(str) type), each boxed into a dyn
            // STR to build the dyn ARR jsval callers expect. The
            // separator gets `dyn.toStr()` (review round 1, SB6 —
            // ECMA-262 String.prototype.split ToString's its separator
            // argument; oracle-measured `"a1b2c1d".split(1)` →
            // `["a","b2c","d"]`, a bare `refCast` on a non-STR argument
            // would trap instead).
            if (name === "split") {
              const strValType: ValType = this.strVal;
              const vecInfo = this.vecs.info("vec(str)", strValType, strValType, "string");
              const vecOfStrType: ValType = { kind: "ref", nullable: true, typeIndex: vecInfo.struct };
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.STR);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              {
                const vecOfStr = this.acquireScratch(vecOfStrType);
                this.walkExpr(e.args[1]!);
                const sepRecv = this.acquireScratch(this.dyn.dynRef());
                code.localSet(sepRecv);
                // The limit (both arguments evaluate before the call): an
                // undefined one is the no-limit form.
                const limRecv = e.args.length >= 3 ? this.acquireScratch(this.dyn.dynRef()) : -1;
                if (limRecv >= 0) {
                  this.walkExpr(e.args[2]!);
                  code.localSet(limRecv);
                  for (let k = 3; k < e.args.length; k++) {
                    this.walkExpr(e.args[k]!);
                    code.drop();
                  }
                }
                const limGiven = (): void => {
                  code.localGet(limRecv);
                  code.structGet(this.dyn.dynT(), DYN_KIND);
                  code.i32Const(DK.UNDEF);
                  code.i32Ne();
                };
                const splitByString = (): void => {
                  if (limRecv >= 0) {
                    // A string separator with a limit: not modelled here.
                    limGiven();
                    code.ifVoid();
                    this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, "'String.prototype.split' with a limit on a dynamic string and a non-RegExp separator is not supported yet"));
                    code.end();
                  }
                  code.localGet(recv);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  code.localGet(sepRecv);
                  code.call(this.dyn.toStr());
                  code.call(this.strs.split());
                };
                if (this.dyn.regexLive) {
                  // A RegExp separator held in a dynamic value (a typed
                  // RegExp shared into dynamic code): Symbol.split with the
                  // typed matcher (regex-state.ts), never its text.
                  const rowVec = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
                  if (rowVec.struct !== vecInfo.struct) throw new Error("wasm emitter bug: regex split rows are not the string vector");
                  const reT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
                  const reL = this.acquireScratch(reT);
                  code.localGet(sepRecv);
                  code.call(this.dyn.regexOrNull());
                  code.localTee(reL);
                  code.refIsNull();
                  code.ifResult(vecOfStrType);
                  splitByString();
                  code.else_();
                  code.localGet(recv);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  code.localGet(reL);
                  if (limRecv >= 0) {
                    // ToNumber of the raw limit; the helper applies ToUint32.
                    limGiven();
                    code.ifResult(F64);
                    code.localGet(limRecv);
                    code.call(this.dynToNumberFn());
                    code.else_();
                    code.f64Const(0);
                    code.end();
                    limGiven();
                  } else {
                    code.f64Const(0);
                    code.i32Const(0);
                  }
                  code.call(this.regexState.split());
                  code.end();
                  this.releaseScratch(reT, reL);
                } else {
                  splitByString();
                }
                code.localSet(vecOfStr);
                const outArr = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(outArr);
                const i = this.acquireScratch(I32);
                code.i32Const(0);
                code.localSet(i);
                code.block();
                code.loop();
                code.localGet(i);
                code.localGet(vecOfStr);
                code.structGet(vecInfo.struct, 0); // VEC_LEN
                code.i32GeS();
                code.brIf(1);
                code.localGet(outArr);
                // A capture group that did not participate is undefined
                // (a null element of the typed row).
                const elt = this.acquireScratch(strValType);
                code.localGet(vecOfStr);
                code.structGet(vecInfo.struct, 1); // VEC_BUF
                code.localGet(i);
                code.arrayGet(vecInfo.bufType);
                code.localTee(elt);
                code.refIsNull();
                code.ifResult(this.dyn.dynRef());
                code.globalGet(this.dyn.undefinedGlobal());
                code.else_();
                this.dyn.boxStr(code, (c) => c.localGet(elt));
                code.end();
                this.releaseScratch(strValType, elt);
                code.call(this.dyn.arrPush());
                code.localGet(i);
                code.i32Const(1);
                code.i32Add();
                code.localSet(i);
                code.br(0);
                code.end();
                code.end();
                this.dyn.boxArr(code, (c) => c.localGet(outArr));
                this.releaseScratch(I32, i);
                this.releaseScratch(this.dyn.arrRef(), outArr);
                this.releaseScratch(this.dyn.dynRef(), sepRecv);
                if (limRecv >= 0) this.releaseScratch(this.dyn.dynRef(), limRecv);
                this.releaseScratch(vecOfStrType, vecOfStr);
              }
              code.else_();
              {
                // Receiver is not a string at runtime (`(5 as
                // any).split(...)`) — NOT a static-refusal case (the
                // program compiles fine; this is a real, reachable JS
                // scenario), so this must NOT call `this.refuse` (a
                // compile-time census diagnostic) — it needs Node's own
                // catchable "is not a function" instead. `dyn.invoke`
                // does not model "split" for any kind, so routing
                // through it here reuses its EXISTING throwNotFn tail
                // rather than duplicating that message-building logic.
                const argsVec0 = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(argsVec0);
                code.localGet(recv);
                code.localGet(argsVec0);
                this.pushStrLit(what);
                code.call(this.dyn.invoke(name));
                this.releaseScratch(this.dyn.arrRef(), argsVec0);
              }
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // then / catch / finally on an `any` receiver (boards #177,
            // #182): a PROMISE receiver takes the reaction trio
            // (%w.dynthen.go — the same machinery an `unknown` receiver's
            // dynInvoke uses: a rejection passes through to the derived
            // promise, a returned promise is adopted with Node's two jobs,
            // 0-2 handlers, `.finally` waits for its handler's result).
            // Any other receiver takes the generic dispatch unchanged (an
            // object's own callable `then` is called; anything else is
            // Node's "... is not a function"). Evaluation order is the
            // receiver, the member (U8e), the arguments, then the call. The import
            // spine's `then` is NOT taken here: it keeps thenRx below
            // (isImportSpineThen; board #181 owns its timing).
            if (PROMISE_REACTION_METHODS.has(name) && !this.isImportSpineThen(e)) {
              this.markDynPromGate();
              const dynRef = this.dyn.dynRef();
              const memberR = this.emitMethodLookup(name, recv, false);
              const argsVecR = this.acquireScratch(this.dyn.arrRef());
              this.newArgVec(code);
              code.localSet(argsVecR);
              for (let i = 1; i < e.args.length; i++) {
                code.localGet(argsVecR);
                this.walkExpr(e.args[i]!);
                code.call(this.dyn.arrPush());
              }
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.PROMISE);
              code.i32Eq();
              code.ifResult(dynRef);
              code.localGet(recv);
              code.localGet(argsVecR);
              code.i32Const(name === "then" ? DYNTHEN_THEN : name === "catch" ? DYNTHEN_CATCH : DYNTHEN_FINALLY);
              code.call(this.dynThenGoFn(e.loc));
              code.else_();
              code.localGet(recv);
              code.localGet(argsVecR);
              this.pushStrLit(what);
              code.localGet(memberR);
              code.call(this.callIc().invokeFound(name));
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.arrRef(), argsVecR);
              this.releaseScratch(dynRef, memberR);
              this.releaseScratch(dynRef, recv);
              return;
            }
            // then: the import bridge's OTHER spine half
            // (lower-island.ts:379) — `Promise.resolve().then(builder)`.
            // Since boards #177/#182 ONLY the spine reaches this arm (the
            // block above takes every other then/catch/finally).
            // Reached with a RUNTIME-kind check (not a static globalGet
            // shape match, unlike resolve): the receiver here is
            // `resolved`, an ordinary jsOp result, not a literal
            // globalGet node. Any OTHER receiver kind — unreachable
            // through the compiler's own synthesis, but not assumed —
            // falls through to the SAME generic `dyn.invoke("then")`
            // path below, which is NOT unconditionally Node's "is not a
            // function": invoke's OBJ arm dispatches OWN members FIRST
            // (own-property shadowing, matching JS), so an OBJ receiver
            // with its OWN `then` FUNC member calls IT correctly —
            // measured directly, `o.then(5)` on a plain object owning a
            // `then` method answers Node's own result. "then" is in
            // none of dyn.ts's *_METHODS tables, so it is ONLY a
            // receiver with no own `then` (any non-OBJ kind, or an OBJ
            // lacking the member) that reaches Node's catchable "is not
            // a function" tail. May throw: the handler itself can
            // throw, and that throw must reject the chained promise,
            // never propagate through this call (a reaction runs inside
            // the microtask drain loop, with no enclosing try to catch
            // it otherwise).
            if (name === "then") {
              if (e.args.length !== 2) {
                // Unreachable via the compiler's own synthesis, but not
                // validator-guaranteed — a refusal, not an ICE, under
                // the same stable `expr:jsOp` aggregate as resolve's
                // arity guard above (F12/SB11's precedent: no fragmented
                // per-shape bucket names).
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.PROMISE);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              {
                this.walkExpr(e.args[1]!);
                const handler = this.acquireScratch(this.dyn.dynRef());
                code.localSet(handler);
                const dst = this.acquireScratch(this.proms.promRef());
                code.call(this.proms.mint());
                code.localSet(dst);
                const src = this.acquireScratch(this.proms.promRef());
                code.localGet(recv);
                code.structGet(this.dyn.dynT(), DYN_REF);
                code.refCast(this.proms.promT);
                code.localSet(src);
                code.localGet(src);
                this.pushReactionClosure(code, this.thenReactionFn(e.loc));
                code.localGet(dst);
                code.localGet(src);
                code.localGet(handler);
                code.structNew(this.thenEntryType());
                code.call(this.proms.subscribeHandled());
                code.i32Const(DK.PROMISE);
                code.f64Const(0);
                code.localGet(dst);
                code.structNew(this.dyn.dynT());
                this.releaseScratch(this.proms.promRef(), src);
                this.releaseScratch(this.proms.promRef(), dst);
                this.releaseScratch(this.dyn.dynRef(), handler);
              }
              code.else_();
              {
                const argsVecT = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(argsVecT);
                for (let i = 1; i < e.args.length; i++) {
                  code.localGet(argsVecT);
                  this.walkExpr(e.args[i]!);
                  code.call(this.dyn.arrPush());
                }
                code.localGet(recv);
                code.localGet(argsVecT);
                this.pushStrLit(what);
                code.call(this.dyn.invoke(name));
                this.releaseScratch(this.dyn.arrRef(), argsVecT);
              }
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // U8e: the call cache (ic-call.ts).
            if (callCacheableName(name)) {
              this.emitCachedCall(e.args.slice(1), name, what, recv);
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (let i = 1; i < e.args.length; i++) {
              code.localGet(argsVec);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
            }
            code.localGet(recv);
            code.localGet(argsVec);
            this.pushStrLit(what);
            code.call(this.dyn.invoke(name));
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), recv);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
          // callFn: `dyn.callFn()` — the SAME machinery `invoke`'s OBJ/
          // FUNC arms already call internally (this is the direct
          // `f(...)` form; those arms are `f.call/apply(...)` and
          // `obj.method(...)`, which route back through this exact
          // function). Now guarded against the placeholder-null-thunk
          // trap (dyn.ts's callFn header — the review watch item).
          case "callFn": {
            // globalGet's CLOSED TABLE, continued: `Number.parseFloat`/
            // `Number.parseInt` ARE the global `parseFloat`/`parseInt`
            // functions (the spec aliases them — surfaces.ts's own
            // note) — the frontend's member-access rewrite always
            // routes THIS spelling through the island bridge (1421's
            // measured shape, byte-compared against Node), regardless
            // of a separate static `num.parseInt` path existing for the
            // bare-global spelling. Recognized the same way as
            // callMethod's globalGet patterns: a static IR-shape match
            // on `e.args[0]`, never a real "parseFloat" ambient value.
            const globalGetFnName =
              e.args[0]!.kind === "jsOp" && e.args[0]!.op === "globalGet" ? e.args[0]!.name : undefined;
            if (globalGetFnName === "fetch") {
              // #227: the global fetch(input, init?) — fetch.ts builds the
              // promise and the request; the host's fetch import does the
              // network half.
              if (this.fetchBlocked || e.args.length < 2 || e.args.length > 3) {
                this.refuse(this.fetchBlocked ? "fetch:with-net-or-child" : `expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              this.walkExpr(e.args[1]!);
              if (e.args.length === 3) this.walkExpr(e.args[2]!);
              else code.globalGet(this.dyn.undefinedGlobal());
              code.call(this.fetch.startFn());
              this.emitPendingCheck();
              return;
            }
            if (globalGetFnName === "parseFloat" || globalGetFnName === "parseInt") {
              // Both ToString their first argument (review round 1, SB7
              // — oracle-measured: `parseFloat(true)`/`parseInt(true,10)`
              // are both NaN, `parseInt("ff", "16")` is 255 — a bare
              // `refCast`/`DYN_NUM` read on a non-STR/non-NUM argument
              // would trap or read garbage instead of coercing).
              this.walkExpr(e.args[1]!);
              const s = this.acquireScratch(this.dyn.dynRef());
              code.localSet(s);
              if (globalGetFnName === "parseFloat") {
                this.dyn.boxNum(code, (c) => {
                  c.localGet(s);
                  c.call(this.dyn.toStr());
                  c.call(this.parseFloatHelper());
                });
              } else {
                const radix = this.acquireScratch(F64);
                if (e.args.length > 2) {
                  this.walkExpr(e.args[2]!);
                  const r = this.acquireScratch(this.dyn.dynRef());
                  code.localSet(r);
                  code.localGet(r);
                  code.call(this.jsToNumberHelper());
                  code.localSet(radix);
                  this.releaseScratch(this.dyn.dynRef(), r);
                } else {
                  code.f64Const(CANONICAL_NAN); // absent radix reads as ToNumber(undefined) = NaN, the "auto" trigger
                  code.localSet(radix);
                }
                this.dyn.boxNum(code, (c) => {
                  c.localGet(s);
                  c.call(this.dyn.toStr());
                  c.localGet(radix);
                  c.call(this.parseIntHelper());
                });
                this.releaseScratch(F64, radix);
              }
              this.releaseScratch(this.dyn.dynRef(), s);
              return;
            }
            // GH #133: an element call (`recvThis`) keeps its read's
            // receiver for `this`, bound around the call as the invoke
            // ladder's own-member arm binds it.
            const recvT = e.recvThis === true ? this.acquireScratch(this.dyn.dynRef()) : -1;
            if (recvT >= 0) this.emitKeyedReadKeepRecv(e.args[0]!, recvT);
            else this.walkExpr(e.args[0]!);
            const fn = this.acquireScratch(this.dyn.dynRef());
            code.localSet(fn);
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (let i = 1; i < e.args.length; i++) {
              code.localGet(argsVec);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
            }
            // A plain call runs with `this` undefined (thisReaders' doc).
            const bracket = recvT >= 0 || this.thisReaders.size > 0;
            if (recvT >= 0) code.localGet(recvT);
            else if (bracket) code.globalGet(this.dyn.undefinedGlobal());
            if (bracket) code.call(this.dyn.thisPush());
            code.localGet(fn);
            code.localGet(argsVec);
            // `what`: callFn's own IR (nodes.ts jsOp doc) carries no
            // source spelling for a bare call target (unlike getProp/
            // callMethod's `name`) — no measured corpus call reaches
            // the non-callable path through this op, so this is a
            // reasonable placeholder, not a pinned text. An island TAG
            // call (unit A2: its first argument is the tplStrings array)
            // names a bare-identifier tag the way Node does ("tag is not
            // a function").
            const tagCall = e.args[1]?.kind === "jsOp" && e.args[1].op === "tplStrings";
            this.pushStrLit(e.spelling ?? (tagCall ? this.islandCalleeSpelling(e.args[0]!) : "value"));
            code.call(this.dyn.callFn());
            if (bracket) code.call(this.dyn.thisPop());
            if (recvT >= 0) this.releaseScratch(this.dyn.dynRef(), recvT);
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), fn);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
          // `new X(...)`: the ONE recognized shape is the compiler's own
          // Function-eval synthesis (this file's header comment above
          // FnEvalValue) — `construct(globalGet("Function"), ...N
          // strLit-marshaled params, 1 strLit-marshaled body)`. Every
          // OTHER construct shape (a real package-exported class isn't
          // reachable here — that's jsval's own "instanceOf"/native
          // class path, not this engine-construct op) refuses named,
          // same as before this gate.
          case "construct": {
            const callee = e.args[0]!;
            if (callee.kind === "jsOp" && callee.op === "globalGet" && callee.name === "RegExp") {
              // Unit F1: the island's `new RegExp(source, flags)` — the
              // boundary's own synthesis for a regex crossing into `any`
              // (lower-island.ts) and the plain spelling — over strings
              // known at compile time (literals, or `.source`/`.flags` of
              // a const regex literal): compiled like a static literal
              // and boxed as an island RegExp (dyn.ts's objRegex). A
              // pattern known only at run time stays refused by name.
              const parts = e.args.slice(1).map((a) => (a.kind === "jsMarshal" ? this.foldRegexArgOrIntrinsic(a.value) : { ok: false as const }));
              if (e.args.length >= 2 && e.args.length <= 3 && parts.some((p) => !p.ok)) {
                // Unit P1: a pattern (or flags string) known only at run
                // time compiles at run time (regex-compiler.ts) when both
                // are statically strings, and boxes like the folded case.
                // Anything else (a number, a dynamic value) still refuses.
                const strArg = (a: WExpr | undefined): WExpr | null =>
                  a !== undefined && a.kind === "jsMarshal" && a.value.type.kind === "string" ? a.value : null;
                const pat = strArg(e.args[1]);
                const flg = e.args.length === 3 ? strArg(e.args[2]) : null;
                if (pat !== null && (e.args.length === 2 || flg !== null)) {
                  this.dyn.boxRegex(code, () =>
                    this.emitRuntimeRegexNew(
                      () => this.walkExpr(pat),
                      () => (flg !== null ? this.walkExpr(flg) : this.pushStrLit("")),
                    ),
                  );
                  return;
                }
              }
              if (e.args.length < 2 || e.args.length > 3 || parts.some((p) => !p.ok)) {
                this.refuse("expr:jsOp:regexp-dynamic-pattern", e.loc);
                code.unreachable();
                return;
              }
              const pattern = (parts[0] as { ok: true; value: string }).value;
              const flags = parts.length > 1 ? (parts[1] as { ok: true; value: string }).value : "";
              // EscapeRegExpPattern: Node's `.source` of `new RegExp("a/b")`
              // is "a\/b" and of `new RegExp("")` is "(?:)"; the static
              // value's source is the pattern text as written, so a pattern
              // that would need that escaping refuses by name.
              if (pattern === "" || /(^|[^\\])(\\\\)*\//.test(pattern) || /[\n\r\u2028\u2029]/.test(pattern)) {
                this.refuse("expr:jsOp:regexp-source-escape", e.loc);
                code.unreachable();
                return;
              }
              if (!/^[dgimsuy]*$/.test(flags) || new Set(flags).size !== flags.length) {
                this.refuse("expr:jsOp:regexp-invalid-flags", e.loc);
                code.unreachable();
                return;
              }
              this.dyn.boxRegex(code, () =>
                this.walkExpr({ kind: "regexLit", pattern, flags, type: { kind: "regex" }, loc: e.loc } as WExpr),
              );
              return;
            }
            if (callee.kind === "jsOp" && callee.op === "globalGet" && callee.name === "Function" && e.args.length >= 2) {
              const paramTexts: string[] = [];
              let allStrLit = true;
              for (let i = 1; i < e.args.length; i++) {
                const a = e.args[i]!;
                if (a.kind === "jsMarshal" && a.value.kind === "strLit") {
                  paramTexts.push(a.value.value);
                } else {
                  allStrLit = false;
                  break;
                }
              }
              if (allStrLit) {
                const plan = parseFnEvalConstruct(paramTexts);
                if (plan !== null) {
                  const thunk = this.emitFnEvalThunk(plan, e.loc);
                  if (thunk !== null) {
                    this.mb.declareFuncRef(thunk);
                    const arity = plan.kind === "pattern" ? 1 + plan.numExtras : 0;
                    const sig = this.dynFnSigId(`%w.fnEval:${thunk}`);
                    this.dyn.boxFn(
                      code,
                      (x) => x.structNew(this.fnEvalClosMarkerType()),
                      (x) => x.refFunc(thunk),
                      sig,
                      (x) => x.refNull(this.strType),
                      arity,
                    );
                    return;
                  }
                }
              }
            }
            if (!(callee.kind === "jsOp" && callee.op === "globalGet")) {
              // Unit U4: `new F(...)` on a dynamic constructor.
              this.walkExpr(callee);
              const argv = this.acquireScratch(this.dyn.arrRef());
              this.dyn.pushNewArr(code);
              code.localSet(argv);
              for (let i = 1; i < e.args.length; i++) {
                code.localGet(argv);
                this.walkExpr(e.args[i]!);
                code.call(this.dyn.arrPush());
              }
              code.localGet(argv);
              this.pushStrLit(e.spelling ?? e.name ?? "value");
              code.call(this.dyn.om.construct());
              this.releaseScratch(this.dyn.arrRef(), argv);
              this.emitPendingCheck();
              return;
            }
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
          }
          // `f(...pre, ...s)` on an island callee (unit A1): the args
          // vector is the leading fixed arguments, then the spread
          // source flattened by `dyn.spreadPush` in its single-last-
          // spread mode — V8's apply path, whose texts are "<s> is not
          // iterable (cannot read property null|undefined)" for a nullish
          // source and "Spread syntax requires ...iterable[Symbol.
          // iterator] to be a function" for every other non-iterable —
          // then the ordinary dyn call. JS's order: callee, the leading
          // arguments, the spread, and only then the callable check.
          //
          // `<s>` is V8's CallPrinter rendering of the source expression,
          // not its source text (`f(1)` prints `f(...)`, `o["x"]` prints
          // `o.x`, parentheses drop) — rendered by the front end for every
          // lane (lower-calls.ts's v8SpreadSpelling), which leaves `name`
          // EMPTY for a shape with no known rendering: a nullish source
          // there refuses by name instead of naming itself wrongly (the
          // iterable and non-iterable cases never print it). The callee's own spelling (a non-callable
          // callee's "<f> is not a function") names a bare identifier and
          // says "value" otherwise, S018's fallback.
          case "callSpread": {
            const pre = e.args[1]!;
            if (pre.kind !== "jsOp" || pre.op !== "arrLit") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            const spelling = e.name === undefined || e.name === "" ? null : e.name;
            this.walkExpr(e.args[0]!);
            const fn = this.acquireScratch(this.dyn.dynRef());
            code.localSet(fn);
            // The method form's member is looked up before the arguments.
            const spreadM = e.args.length === 5 ? e.args[3]! : undefined;
            const spreadName = spreadM?.kind === "jsMarshal" && spreadM.value.kind === "strLit" ? spreadM.value.value : undefined;
            const spreadMember = spreadName !== undefined && callCacheableName(spreadName) ? this.emitMethodLookup(spreadName, fn, false) : -1;
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (const a of pre.args) {
              code.localGet(argsVec);
              this.walkExpr(a);
              code.call(this.dyn.arrPush());
            }
            this.walkExpr(e.args[2]!);
            const src = this.acquireScratch(this.dyn.dynRef());
            code.localSet(src);
            if (spelling === null) {
              code.localGet(src);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.UNDEF);
              code.i32Eq();
              code.localGet(src);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.NULL);
              code.i32Eq();
              code.i32Or();
              code.ifVoid();
              this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into an island call is not supported yet"), null);
              code.end();
              this.emitPendingCheck();
            }
            code.localGet(argsVec);
            code.localGet(src);
            this.pushStrLit(spelling ?? "");
            code.i32Const(0);
            code.call(this.dyn.spreadPush());
            this.emitPendingCheck();
            if (e.args.length === 5) {
              // The METHOD form (board #243): the receiver's method by
              // name through the invoke ladder — an own function member
              // runs with `this` = the receiver, a modeled prototype
              // method (an array's push, a string's concat) dispatches on
              // the receiver's kind, anything else throws "<callee> is not
              // a function" with the front end's spelling.
              const m = e.args[3]!;
              const what = e.args[4]!;
              if (m.kind !== "jsMarshal" || m.value.kind !== "strLit" || what.kind !== "jsMarshal" || what.value.kind !== "strLit") {
                throw new Error("emitter bug: callSpread's method form without literal names");
              }
              code.localGet(fn);
              code.localGet(argsVec);
              this.pushStrLit(what.value.value);
              if (spreadMember >= 0) {
                code.localGet(spreadMember);
                code.call(this.callIc().invokeFound(m.value.value));
                this.releaseScratch(this.dyn.dynRef(), spreadMember);
              } else code.call(this.dyn.invoke(m.value.value));
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), src);
              this.releaseScratch(this.dyn.dynRef(), fn);
              this.releaseScratch(this.dyn.arrRef(), argsVec);
              return;
            }
            code.localGet(fn);
            code.localGet(argsVec);
            this.pushStrLit(this.islandCalleeSpelling(e.args[0]!));
            code.call(this.dyn.callFn());
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), src);
            this.releaseScratch(this.dyn.dynRef(), fn);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
          // `{ ...src }` in an island-native literal (unit A1): the
          // spec's CopyDataProperties onto the fresh literal, which over
          // the dyn tree is `dyn.assign`'s copy exactly — nullish and
          // scalar sources copy nothing, an object its own members in
          // order, an array/string/bytes its index keys — answering the
          // target for chaining. The source first passes `dyn.spreadSource`:
          // a function with an own-property table spreads that table's
          // enumerable members (what Node's CopyDataProperties copies, and
          // assign alone does not read), and a caught error's encoding
          // refuses by name rather than copy its marker.
          case "objSpread": {
            const dynRef = this.dyn.dynRef();
            this.walkExpr(e.args[0]!);
            const t = this.acquireScratch(dynRef);
            code.localSet(t);
            this.walkExpr(e.args[1]!);
            code.call(this.dyn.spreadSource());
            const s = this.acquireScratch(dynRef);
            code.localSet(s);
            this.emitPendingCheck();
            code.localGet(t);
            code.localGet(s);
            code.call(this.dyn.assign());
            this.emitPendingCheck();
            this.releaseScratch(dynRef, s);
            this.releaseScratch(dynRef, t);
            return;
          }
          // `{ get k() {...} }` in an island literal (unit A2): the member
          // is an ACCESSOR CELL (dyn.ts's unit-A2 section) holding the
          // getter's FUNC box, defined onto the literal the front end has
          // already built (args are the object, the marshaled key and the
          // getter), answering the object for chaining. The front end
          // defines every getter after the literal is built, over a
          // placeholder at the getter's own position (GH #181), which
          // objPut replaces in place. A shape whose order that cannot
          // reproduce (a later data member of the getter's name, a getter
          // with no slot before a data member) refuses by name at compile
          // time rather than enumerate out of order.
          case "defineGetter": {
            const keyArg = e.args[1]!;
            if (keyArg.kind !== "jsMarshal" || keyArg.value.kind !== "strLit") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            if (!this.islandGetterInOrder(e)) {
              this.refuse("jsOp:defineGetter-order", e.loc);
              code.unreachable();
              return;
            }
            this.walkExpr(e.args[0]!);
            const o = this.acquireScratch(this.dyn.dynRef());
            code.localSet(o);
            this.dyn.objPayload(code, (c) => c.localGet(o));
            this.pushStrLit(keyArg.value.value);
            this.dyn.pushAccessorCell(code, () => this.walkExpr(e.args[2]!));
            code.call(this.dyn.objPut());
            code.localGet(o);
            this.releaseScratch(this.dyn.dynRef(), o);
            return;
          }
          // An island tag call's strings array (unit A2): the cooked
          // strings as an ordinary dyn array, carrying the raw spellings
          // as its `raw` member (a `$dynTpl`, dyn.ts). Node hands a tag
          // the SAME array object at every evaluation of one site, so the
          // array interns per site in a lazy global (the static
          // templateStrings's own per-key shape). It is not frozen:
          // SEMANTICS.md S080.
          case "tplStrings": {
            const n = e.args.length / 2;
            const dynRef = this.dyn.dynRef();
            const key = `island:${e.loc?.file ?? ""}:${e.loc?.start ?? 0}:${this.templateInternGlobals.size}`;
            const g = this.mb.addGlobal(dynRef, true, (w) => {
              w.u8(0xd0); // ref.null $dyn
              w.sleb(this.dyn.dynT());
            });
            this.templateInternGlobals.set(key, g);
            code.globalGet(g);
            code.refIsNull();
            code.ifVoid();
            const cooked = this.acquireScratch(this.dyn.arrRef());
            const raw = this.acquireScratch(this.dyn.arrRef());
            code.f64Const(0);
            code.call(this.vecs.newLen(this.dynVecInfo()));
            code.localSet(cooked);
            code.f64Const(0);
            code.call(this.vecs.newLen(this.dynVecInfo()));
            code.localSet(raw);
            for (let i = 0; i < n; i++) {
              code.localGet(cooked);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
              code.localGet(raw);
              this.walkExpr(e.args[n + i]!);
              code.call(this.dyn.arrPush());
            }
            code.i32Const(DK.ARR);
            code.f64Const(0);
            code.localGet(cooked);
            this.dyn.boxArr(code, (c) => c.localGet(raw));
            code.structNew(this.dyn.tplT());
            code.globalSet(g);
            this.releaseScratch(this.dyn.arrRef(), raw);
            this.releaseScratch(this.dyn.arrRef(), cooked);
            code.end();
            code.globalGet(g);
            return;
          }
          // globalGet — later gates of stage B, not yet wired.
          case "globalGet":
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
          default: {
            const rest: never = op;
            throw new Error(`jsOp: unhandled op "${rest}"`);
          }
        }
      }

      /* Island → static validated exit (jsval ≡ dyn, increment 21):
       * STRICT tag reads for primitives (no coercion — a wrong-kind exit
       * throws the catchable TypeError scr_jsval_exit_f64/bool/str throw
       * natively, "expected <want>, got <typeof>" — ported verbatim, see
       * isl_exit_fail in scr_island.c; this text has no Node oracle,
       * scriptc-only synthetic diagnostic, same footing as S009's
       * dynCheck messages), plus the array<jsval> reference exit
       * (Array.isArray-gated, the dyn ARR payload's own vector handed
       * over BY REFERENCE — vecKeyFor's jsval arm above makes that
       * vector's wasm type identical to array<jsval>'s, so this is a
       * plain read, no copy, no cast of the vector itself). */
      case "jsExit": {
        const t = e.type;
        if (t.kind === "f64" || t.kind === "bool" || t.kind === "string") {
          const wantDK = t.kind === "f64" ? DK.NUM : t.kind === "bool" ? DK.BOOL : DK.STR;
          const wantDesc = t.kind === "f64" ? "number" : t.kind === "bool" ? "boolean" : "string";
          const dynT = this.dyn.dynT();
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          const resT: ValType = t.kind === "f64" ? F64 : t.kind === "string" ? this.strRef : I32;
          const check = (): void => {
            code.localGet(d);
            code.structGet(dynT, DYN_KIND);
            code.i32Const(wantDK);
            code.i32Eq();
            this.openIfResult(resT);
            code.localGet(d);
            if (t.kind === "string") {
              code.structGet(dynT, DYN_REF);
              emitFlatCast(code, this.strType);
            } else {
              code.structGet(dynT, DYN_NUM);
              if (t.kind === "bool") {
                code.f64Const(0);
                code.f64Ne();
              }
            }
            code.else_();
            // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
            if (this.undefSlots) {
              code.localGet(d);
              code.structGet(dynT, DYN_KIND);
              code.i32Const(DK.UNDEF);
              code.i32Eq();
              this.openIfResult(resT);
              if (t.kind === "string") code.refNull(this.strType);
              else this.emitSlotUndef(t, e.loc);
              code.else_();
            }
            const urlExit = t.kind === "string" && this.urlDynLive;
            if (urlExit) {
              // Unit I: a URL held in a dynamic value reaching a string slot
              // (`new URL(u)`, a string parameter): Node ToStrings it where
              // the API does (`new URL(u)` reads its href) and holds the
              // object where the slot is only a type, so neither the href
              // nor the boundary's TypeError is right for every site — it
              // refuses by name.
              code.localGet(d);
              code.structGet(dynT, DYN_KIND);
              code.i32Const(DK.OBJ);
              code.i32Eq();
              code.ifResult(I32);
              this.dyn.objPayload(code, (c) => c.localGet(d));
              code.refTest(this.dyn.objUrlT());
              code.else_();
              code.i32Const(0);
              code.end();
              code.ifVoid();
              this.emitFenceFatal(code, (c) =>
                this.pushStrLitInto(c, "passing a URL held in a dynamic value where a string is expected is not supported yet"), null);
              code.else_();
            }
            // GH #86 review (SEMANTICS.md S122): the island exit's type check
            // is tsinter's own (Node has no boundary) — it ends the program.
            this.emitFenceFatal(code, (c) => {
              this.pushStrLitInto(c, `expected ${wantDesc}, got `);
              c.localGet(d);
              c.call(this.dyn.typeOf());
              c.call(this.concatHelper());
            }, "SC1100");
            if (urlExit) code.end();
            this.emitUnwind();
            if (this.undefSlots) this.close();
            this.close();
          };
          // U8a (loop-num.ts): `const n: number = xs.length` reads an
          // island array's length unboxed; `check` runs for the rest.
          if (t.kind !== "f64" || !this.loopNum.emitLengthExit(e.value, d, check)) {
            this.walkExpr(e.value);
            code.localSet(d);
            check();
          }
          this.releaseScratch(dynRef, d);
          return;
        }
        if (t.kind === "array" && t.elem.kind === "jsval") {
          const vecInfo = this.vecInfoFor(t, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const dynT = this.dyn.dynT();
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          this.walkExpr(e.value);
          code.localSet(d);
          code.localGet(d);
          code.structGet(dynT, DYN_KIND);
          code.i32Const(DK.ARR);
          code.i32Eq();
          this.openIfResult(this.vecs.vecRef(vecInfo));
          this.dyn.arrPayload(code, () => code.localGet(d));
          code.else_();
          this.emitArrExitFail(code, d);
          this.emitUnwind();
          this.close();
          this.releaseScratch(dynRef, d);
          return;
        }
        // Composite JSON-safe types (records, arrays of non-jsval
        // elements, bytes<u8>, undefined-armed unions of JSON-safe arms
        // — canExitIslandToType's domain past the two special cases
        // above): the design doc's own §5 note frames the native lane's
        // mechanism as an "engine-JSON round-trip", an IMPLEMENTATION
        // DETAIL — the OBSERVABLE contract is "validate the dyn tree
        // against T, building the typed value, or throw the catchable
        // path-annotated TypeError", which is EXACTLY `dynCheckHelper`'s
        // own existing contract (the `as`-cast / typed-parameter
        // validator). Measured directly (scratchpad/oracle3/jsexit-
        // composite.mjs): a missing OPTIONAL field builds the undefined
        // arm (matches JSON.parse-of-a-stringify-that-dropped-the-key,
        // AND matches a plain missing-property read); a WRONG-TYPE field
        // throws a catchable TypeError either way (Node's `JSON.parse`
        // would itself have produced a wrongly-typed value that a
        // subsequent structural check rejects — this walker just skips
        // the redundant text round-trip and checks the dyn tree
        // directly, an unobservable mechanism change, same as bytes<u8>
        // ALIASING here rather than copying, which S014's own precedent
        // already covers for this exact walker). canExitIslandToType's
        // domain never admits a function-or-undefined-valued FIELD TYPE
        // in the first place (isJsonSafeType excludes them), so the
        // "JSON.stringify silently drops/nulls a bad member" case this
        // note worried about cannot arise: every field this walker reads
        // is declared JSON-safe, and a value that doesn't match it is
        // unconditionally a type error on BOTH lanes.
        {
          const inner = this.dynCheckHelper(t, e.loc);
          if (inner !== null) {
            const dynRef = this.dyn.dynRef();
            const d = this.acquireScratch(dynRef);
            this.walkExpr(e.value);
            code.localSet(d);
            code.localGet(d);
            code.refNull(this.dyn.pathT());
            code.call(inner);
            this.emitPendingCheck();
            this.releaseScratch(dynRef, d);
            return;
          }
        }
        // Bucket names are currency: whatever dynCheckHelper itself
        // could not map (an unmappable inner type) shares the stable
        // "expr:jsExit" aggregate, not a fragmented per-target-type name.
        this.refuse(`expr:${e.kind}`, e.loc);
        code.unreachable();
        return;
      }

      case "jsView": {
        // A querystring parse result is a NULL-PROTOTYPE object in Node; a
        // view would answer Object.prototype's members (hasOwnProperty,
        // String()) where Node throws — the same named refusal as its
        // dynamic copy (dynFromHelper's gate), never a silent answer.
        if (this.qsNullProtoType(e.value.type)) {
          this.refuse(`libCall:${this.nullProtoOrigin(e.value.type)}:null-proto-dyn`, e.loc);
          code.unreachable();
          return;
        }
        // Unit H (SEMANTICS.md S115): the typed composite's live view —
        // the static value itself as the token, the accessor closures
        // (FUNC boxes) the frontend built per static type.
        const sig = this.viewSigId(e.typeKey);
        if (!this.viewSigTypes.has(sig)) this.viewSigTypes.set(sig, e.value.type);
        this.dyn.boxView(
          code,
          e.record,
          () => this.walkExpr(e.value),
          sig,
          () => this.pushStrLit(e.label),
          e.fns.map((f) => () => this.walkExpr(f)),
        );
        return;
      }
      case "jsFits": {
        // Unit U2b: the exact-shape test in front of a speculative copy.
        const h = this.dynFitsHelper(e.target, e.loc, e.lenient === true, e.width === true && e.lenient === true && e.target.kind === "record");
        if (h === null) {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        code.call(h);
        return;
      }
      case "jsUnview": {
        // A view of this static type unwraps to its static value (no
        // copy); anything else throws the named TypeError.
        const vt = this.mapType(e.type, e.loc);
        if (vt === null || vt.kind !== "ref") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        code.localSet(d);
        this.dyn.isView(code, (c) => c.localGet(d));
        this.openIfResult(I32);
        if (e.classTest === true) {
          // A class-instance view: its instance's run-time class decides
          // (emitViewOfClassTest), never its struct type.
          if (e.type.kind !== "object") throw new Error("wasm emitter bug: a class jsUnview into a non-class slot");
          if (!this.emitViewOfClassTest(code, d, e.type.className, e.loc)) code.unreachable();
        } else {
          this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
          code.i32Const(this.viewSigId(e.typeKey));
          code.i32Eq();
        }
        code.else_();
        code.i32Const(0);
        this.close();
        this.openIfResult(vt);
        this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
        code.refCast(vt.typeIndex);
        code.else_();
        // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
        code.localGet(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        this.openIfResult(vt);
        code.refNull(vt.typeIndex);
        code.else_();
        // GH #86 review (SEMANTICS.md S115, S122): a check Node never makes
        // — it ends the program.
        this.emitFenceFatal(code, (c) => {
          this.pushStrLitInto(c, "Cannot store ");
          // The value's kind as `typeof` names it, but `null` by name
          // (typeof says "object").
          c.localGet(d);
          c.structGet(this.dyn.dynT(), DYN_KIND);
          c.i32Const(DK.NULL);
          c.i32Eq();
          c.ifResult(this.strRef);
          this.pushStrLitInto(c, "null");
          c.else_();
          c.localGet(d);
          c.call(this.dyn.typeOf());
          c.end();
          c.call(this.concatHelper());
          this.pushStrLitInto(c, ` into ${e.what} (SEMANTICS.md S115)`);
          c.call(this.concatHelper());
        });
        code.refNull(vt.typeIndex);
        this.close();
        this.close();
        this.releaseScratch(dynRef, d);
        this.emitPendingCheck();
        return;
      }

      case "jsViewOfClass": {
        // A class-instance view (class-views.ts) whose instance is a
        // `className` (subclasses included): the run-time class decides
        // (emitViewOfClassTest).
        const vt = this.mapType({ kind: "object", className: e.className }, e.loc);
        if (vt === null || vt.kind !== "ref") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        code.localSet(d);
        this.dyn.isView(code, (c) => c.localGet(d));
        this.openIfResult(I32);
        if (!this.emitViewOfClassTest(code, d, e.className, e.loc)) code.unreachable();
        code.else_();
        code.i32Const(0);
        this.close();
        this.releaseScratch(dynRef, d);
        return;
      }

      /* Unit U (SEMANTICS.md S119): the undefined of a typed slot. */
      case "slotUndef":
        this.emitSlotUndef(e.type, e.loc);
        return;

      case "isUndef":
        // A string's undefined is its null VALUE: tested on the value, so a
        // rope or slice view is not flattened for the test (GH #104 — a
        // tokenizer's subject binding keeps its window shadow).
        if (e.operand.type.kind === "string") this.walkValue(e.operand);
        else this.walkExpr(e.operand);
        this.emitIsUndefOnStack(e.operand.type);
        return;

      case "arrHasUndef": {
        const at = e.arr.type;
        if (at.kind !== "array") throw new Error("arrHasUndef on a non-array");
        const info = this.vecInfoFor(at, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const undefTag = at.elem.kind === "union" ? this.undefinedArmTag(at.elem.unionId) : -1;
        if (e.holes === true) {
          // Only once a hole exists anywhere (the scan is skipped — and the
          // operand still evaluated — otherwise).
          const vref = this.vecs.vecRef(info);
          const v = this.acquireScratch(vref);
          this.walkExpr(e.arr);
          code.localSet(v);
          code.globalGet(this.holesMadeGlobal());
          this.openIfResult(I32);
          code.localGet(v);
          code.call(this.vecs.hasUndef(info, undefTag));
          code.else_();
          code.i32Const(0);
          this.close();
          this.releaseScratch(vref, v);
          return;
        }
        this.walkExpr(e.arr);
        code.call(this.vecs.hasUndef(info, undefTag));
        return;
      }

      case "hostCall":
        this.walkHostCall(e);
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
