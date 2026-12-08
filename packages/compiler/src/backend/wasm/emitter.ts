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
import { A_C, A_E, A_W, HAS_CONF, HAS_ENUM, HAS_GET, HAS_VALUE, HAS_WRITABLE } from "./objmodel.js";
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
  NULL_T,
  UNDEFINED_T,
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
  CLASSOBJ_NAME,
  CLASS_VT,
  ERR_IR_FIELDS,
  ClassBuilder,
  type ClassInfo,
} from "./classes.js";
import {
  EXPORT_ENTRY,
  EXPORT_LOOP,
  EXPORT_MEMORY,
  EXPORT_STATUS,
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
} from "./dyn.js";
import { isTypedCrossing, typedCarrierIds } from "./dyn-typed.js";
import { isTypedCtorValue, isTypedNewFromDyn, typedCtorElem } from "./dyn-typed-ctor.js";
import { BytesMarks, type BytesMarkKind } from "./bytes-mark.js";
import { dynArrX, dynElemHooks } from "./dyn-array.js";
import { emitDynArrLit } from "./dyn-arr-lit.js";
import { InspectBuilder } from "./inspect.js";
import { armIcStats, clearIcStats, emitIcStatsReport, icStatsOn } from "./ic-stats.js";
import { CallIc, callCacheableName } from "./ic-call.js";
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
import { ZlibBuilder, ZLIB_ERRORS } from "./zlib.js";
import { DgramBuilder } from "./dgram.js";
import { HttpBuilder } from "./http.js";
import { A } from "./asm.js";
import { MapBuilder, type MapKeyFns, type MapKeyKind } from "./maps.js";
import { JsonBuilder } from "./json.js";
import {
  PromiseBuilder,
  PROM_F64,
  PROM_KIND,
  PROM_OBSERVED,
  PROM_PRE,
  PROM_REF,
  PROM_REPORTED_UNHANDLED,
  PROM_STATE,
} from "./promises.js";
import {
  GEN_DONE,
  GEN_RUNNING,
  GEN_SUSPENDED,
  type GenInfo,
  GeneratorBuilder,
  INJECT_GENRET,
} from "./generators.js";
import { StrBuilder, emitFlat, emitFlatCast, emitFlatInline, emitIfFlat, setFlatCrossing } from "./strings.js";
import { ArraySort, type SortInstance } from "./sort.js";
import { Ropes } from "./ropes.js";
import { Slices, type SliceOpKind, type WinForm } from "./slices.js";
import { CasingBuilder } from "./casing.js";
import { CollationBuilder } from "./collation.js";
import { RegexBuilder } from "./regex-value.js";
import { RegexStateBuilder } from "./regex-state.js";
import { RegexInterpreterBuilder } from "./regex-interpreter.js";
import { RegexCompilerBuilder } from "./regex-compiler.js";
import { foldRegexNew } from "./regex-fold.js";
import { escapeRegExpText } from "./regexp-escape.js";
import { LRE_FLAG_GLOBAL } from "./regex-opcodes.js";
import { BytesBuilder } from "./typedarrays.js";
import { StrdecBuilder } from "./strdec.js";
import { TimerBuilder } from "./timers.js";
import { NextTickBuilder } from "./nexttick.js";
import { DcBuilder, alsBlockedFamily } from "./dc.js";
import { EventsBuilder } from "./events.js";
import {
  StreamBuilder,
  RS_HWM,
  RS_AUTO_DESTROY,
  RS_EMIT_CLOSE,
  RS_READ_CLOS,
  RS_READ_THUNK,
  ENC_NAMES,
  WS_HWM,
  WS_WRITE_CLOS,
  WS_WRITE_THUNK,
  WS_FINAL_CLOS,
  WS_FINAL_THUNK,
  RS_DESTROY_CLOS,
  RS_DESTROY_THUNK,
  RS_SYNC,
  WS_ALLOW_HALF_OPEN,
  WS_DUPLEX_SHAPED,
  RS_SIDES,
  FIN_SIDE_R,
  FIN_SIDE_W,
  FIN_SIDE_RW,
} from "./stream.js";
import { SymBuilder } from "./symbols.js";
import { BigBuilder } from "./bigint.js";
import { UnionBuilder, type UnionArmRep } from "./unions.js";
import { UnionClasses, emitInInterval } from "./union-classes.js";
import { usesClassUnions } from "../../ir/class-unions.js";
import { UNDEF_BOOL, UNDEF_F64_BITS, UNDEF_UNION_TAG } from "./undef.js";
import { Code, addZeroTailType, resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "./code.js";
import { fencedGlobalIn } from "./engine.js";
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
  FOLD_DEPTH_CAP,
  NULL_PROTO_TOSTR_REFUSAL,
  ACCESSOR_READ_REFUSAL,
  PROTO_LINK_REFUSAL,
} from "./assembler/consts/limits.js";
import {
  OPEN_FLAG_CODES,
  OBJECT_STATICS,
  MATH_LIB_FNS,
  PROMISE_REACTION_METHODS,
  FLAT_STRING_EXPRS,
} from "./assembler/consts/surfaces.js";
import {
  type FnEvalValue,
  type FnEvalSub,
  type FnEvalKey,
  type FnEvalElem,
  type FnEvalPattern,
  type FnEvalPlan,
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
  isJsSourceLoc,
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
  FnEvalCtx,
  WalkerCtx,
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

  /** `this.nowFunc`, or a descriptive throw — the constructor's own
   * prescan (`timerSurfaceReachable(mod) || perfNowReachable(mod)`) and
   * the walk disagreeing can only mean the scan stopped seeing an IR
   * shape it must see (the timers builder's own `now` closure has the
   * identical check, for the identical reason). */
  nowFuncOrThrow(): number {
    if (this.nowFunc === null) {
      throw new Error("emitter bug: perf.now/a timer was reached but tsinter.now was never imported");
    }
    return this.nowFunc;
  }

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

  /** The emitter contract for exceptions (the native backends' rule,
   * ported): after EVERY call that can throw, test the pending tag and
   * unwind. Values already on the stack are simply abandoned by the
   * branch — wasm truncates the operand stack at a br. */
  /** Units U3 + U4: the `om.*` libCalls (objmodel.ts). */
  emitObjModelLibCall(e: Extract<WExpr, { kind: "libCall" }>): void {
    const code = this.fn.code;
    const om = this.dyn.om;
    const walk = (): void => {
      for (const a of e.args) this.walkExpr(a);
    };
    switch (e.fn) {
      case "om.defineProperty":
        walk();
        code.call(om.defineProperty());
        break;
      case "om.defineProperties":
        walk();
        code.call(om.defineProperties());
        break;
      case "om.getOwnPropertyDescriptor":
        walk();
        code.call(om.getOwnPropertyDescriptor());
        break;
      case "om.getOwnPropertyDescriptors":
        walk();
        code.call(om.getOwnPropertyDescriptors());
        break;
      case "om.getOwnPropertyNames":
        walk();
        code.call(om.ownNames());
        break;
      case "om.getPrototypeOf":
        walk();
        code.call(om.getProto());
        break;
      case "om.setPrototypeOf":
        walk();
        code.call(om.setProto());
        break;
      case "om.create":
        walk();
        code.call(om.create());
        break;
      case "om.integrity":
      case "om.isIntegrity": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32TruncF64S();
        code.call(e.fn === "om.integrity" ? om.integrity() : om.isIntegrity());
        break;
      }
      case "om.delete":
        walk();
        this.guardDynKeyTop(e.args[1]!, code);
        if ((e as { sloppy?: boolean }).sloppy === true) {
          code.i32Const(1);
          code.globalSet(om.sloppyGlobal());
        }
        code.call(om.deleteKey());
        code.i32Const(0);
        code.globalSet(om.sloppyGlobal());
        break;
      case "om.forInKeys":
        walk();
        code.call(om.forInKeys());
        break;
      case "om.objectProto":
        code.call(om.objectProto());
        return;
      case "om.codegenFn":
        code.call(this.codegenFnHelper());
        return;
      case "om.dynClass":
        walk();
        code.call(om.dynClass());
        break;
      case "om.builtinValue": {
        const a = e.args[0]!;
        const names = e.args[1];
        if (a.kind !== "strLit") throw new Error("emitter bug: om.builtinValue takes a literal name");
        code.call(this.builtinValueHelper(a.value, names !== undefined && names.kind === "strLit" ? names.value.split("\n").filter((x) => x !== "") : []));
        return;
      }
      case "om.instanceOf":
        walk();
        code.call(om.instanceOf());
        break;
      case "om.sloppy": {
        const a = e.args[0]!;
        code.i32Const(a.kind === "numLit" && a.value !== 0 ? 1 : 0);
        code.globalSet(om.sloppyGlobal());
        return;
      }
      default:
        this.refuse(`expr:libCall:${e.fn}`, e.loc);
        code.unreachable();
        return;
    }
    this.emitPendingCheck();
  }

  readonly builtinValueFns = new Map<string, number>();

  /** A thunk that builds its body into `c` (params: the closure as eq, the
   * argument vector; extra locals after them). */
  omThunk(name: string, locals: ValType[], body: (c: Code) => void): number {
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.om.${name}`);
    const c = new Code();
    body(c);
    this.mb.setBody(idx, locals, c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  }

  /** Units U3 + U4: the standard library's Error, Object and globalThis
   * taken as values — one interned dynamic value each.
   *  - Error: a FUNC whose call and construct build an Error (message
   *    only), with Node's own statics: captureStackTrace (defines a
   *    non-enumerable `stack`, SEMANTICS.md S114's U3+U4 amendment),
   *    prepareStackTrace (undefined), isError, stackTraceLimit (10).
   *  - Object: a FUNC answering its object argument or a fresh object,
   *    whose `prototype` is the Object.prototype stand-in.
   *  - globalThis: an object holding what the program puts on it; every
   *    global the standard library declares is a hidden accessor that
   *    stops by name when read through this value. */
  builtinValueHelper(name: string, globals: string[]): number {
    const hit = this.builtinValueFns.get(name);
    if (hit !== undefined) return hit;
    const dyn = this.dyn;
    const om = dyn.om;
    const dynT = dyn.dynT();
    const g = this.mb.addGlobal(dyn.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dyn.dynRef()]), `%w.om.builtin:${name}`);
    this.builtinValueFns.set(name, idx);
    const marker = (x: Code): void => { x.structNew(this.fnEvalClosMarkerType()); };
    const undef = (x: Code): void => { x.globalGet(dyn.undefinedGlobal()); };
    const define = (c: Code, key: string, value: (x: Code) => void, mask: number): void => {
      c.globalGet(g);
      this.pushStrLitInto(c, key);
      value(c);
      undef(c);
      undef(c);
      c.i32Const(mask);
      c.call(om.defineOn());
      c.drop();
    };
    const DATA = HAS_VALUE | HAS_WRITABLE | HAS_ENUM | HAS_CONF;
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    if (name === "Error") {
      const errThunk = this.omThunk("ErrorCtor", [this.strRef], (x) => {
        const M = 2;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(this.strRef);
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.structGet(dynT, DYN_KIND);
        x.i32Const(DK.UNDEF);
        x.i32Eq();
        x.ifResult(this.strRef);
        this.pushStrLitInto(x, "");
        x.else_();
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.call(dyn.toStrUser());
        x.end();
        x.else_();
        this.pushStrLitInto(x, "");
        x.end();
        x.localSet(M);
        x.globalGet(this.exc().kindG);
        x.ifVoid();
        x.refNull(dynT);
        x.return_();
        x.end();
        dyn.arrLen(x, (y) => y.localGet(1));
        x.i32Const(1);
        x.i32GtU();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "the Error constructor read as a dynamic value with an options argument is not supported yet"), null);
        x.end();
        x.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(x, "Error");
        x.localGet(M);
        x.refNull(this.strType);
        x.refNull(EQ_HEAP);
        x.structNew(this.exc().errT);
        x.call(dyn.fromError());
      });
      // the Error value's own prepareStackTrace, to tell a program's
      // replacement apart
      const prepG = this.mb.addGlobal(dyn.dynRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(dynT);
      });
      const capThunk = this.omThunk("captureStackTrace", [dyn.dynRef(), I32, this.strRef, this.strRef, dyn.dynRef()], (x) => {
        const T = 2;
        const K = 3;
        const N = 4;
        const M = 5;
        const V = 6;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(dyn.dynRef());
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.else_();
        undef(x);
        x.end();
        x.localTee(T);
        x.structGet(dynT, DYN_KIND);
        x.localSet(K);
        // a primitive: V8's TypeError
        x.i32Const(0);
        for (const k of [DK.NULL, DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.BIGINT]) {
          x.localGet(K);
          x.i32Const(k);
          x.i32Eq();
          x.i32Or();
        }
        x.ifVoid();
        this.emitSetCellError(x, "%TypeError", "TypeError", (y) => this.pushStrLitInto(y, "invalid_argument"), null);
        x.refNull(dynT);
        x.return_();
        x.end();
        // any other object but a plain object or a function (an array, a
        // typed array, a promise): Node gives it a stack too — stopped by
        // name here (no own-property table to hold it)
        x.localGet(K);
        x.i32Const(DK.OBJ);
        x.i32Ne();
        x.localGet(K);
        x.i32Const(DK.FUNC);
        x.i32Ne();
        x.i32And();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace on an array, typed array or other non-plain object held in a dynamic value is not supported yet"), null);
        x.end();
        // A program's own Error.prepareStackTrace would format this
        // stack: that stops by name (SEMANTICS.md S114).
        x.globalGet(g);
        this.pushStrLitInto(x, "prepareStackTrace");
        x.i32Const(0);
        x.call(dyn.keyGet());
        x.localTee(V);
        x.refIsNull();
        x.ifVoid();
        x.refNull(dynT);
        x.return_();
        x.end();
        x.localGet(V);
        x.structGet(dynT, DYN_KIND);
        x.i32Const(DK.UNDEF);
        x.i32Ne();
        x.localGet(V);
        x.globalGet(prepG);
        x.refEq();
        x.i32Eqz();
        x.i32And();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace after the program set its own Error.prepareStackTrace is not supported yet"), null);
        x.end();
        // The header V8 writes (ErrorUtils::ToString): `name` (undefined
        // is "Error") and `message` (undefined is ""), joined by ": "
        // when both are non-empty. An error answers its own toString.
        // An error target: Node rewrites its `stack`, which an error held
        // in a dynamic value does not carry here (redefining it is the
        // mirror's own stop) — stopped by name.
        x.localGet(T);
        x.call(dyn.isError());
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace on an error held in a dynamic value (Node rewrites its stack) is not supported yet"), null);
        x.end();
        x.localGet(T);
        x.call(dyn.isError());
        x.ifVoid();
        x.localGet(T);
        x.call(dyn.toStr());
        x.localSet(N);
        x.else_();
        const member = (key: string, dflt: string, into: number): void => {
          x.localGet(T);
          this.pushStrLitInto(x, key);
          x.i32Const(0);
          x.call(dyn.keyGet());
          x.localTee(V);
          x.refIsNull();
          x.ifVoid();
          x.refNull(dynT);
          x.return_();
          x.end();
          x.localGet(V);
          x.structGet(dynT, DYN_KIND);
          x.i32Const(DK.UNDEF);
          x.i32Eq();
          x.ifResult(this.strRef);
          this.pushStrLitInto(x, dflt);
          x.else_();
          x.localGet(V);
          x.call(dyn.toStrUser());
          x.end();
          x.localSet(into);
          x.globalGet(this.exc().kindG);
          x.ifVoid();
          x.refNull(dynT);
          x.return_();
          x.end();
        };
        member("name", "Error", N);
        member("message", "", M);
        x.localGet(N);
        emitFlatCast(x, this.strType);
        x.arrayLen();
        x.i32Eqz();
        x.ifVoid();
        x.localGet(M);
        x.localSet(N);
        x.else_();
        x.localGet(M);
        emitFlatCast(x, this.strType);
        x.arrayLen();
        x.ifVoid();
        x.localGet(N);
        this.pushStrLitInto(x, ": ");
        x.call(this.concatHelper());
        x.localGet(M);
        x.call(this.concatHelper());
        x.localSet(N);
        x.end();
        x.end();
        x.end();
        x.localGet(T);
        this.pushStrLitInto(x, "stack");
        dyn.boxStr(x, (y) => {
          y.localGet(N);
        });
        undef(x);
        undef(x);
        x.i32Const(DATA | A_W | A_C);
        x.call(om.defineOn());
        x.drop();
        undef(x);
      });
      const isErrThunk = this.omThunk("isError", [], (x) => {
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(I32);
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.call(dyn.isError());
        x.else_();
        x.i32Const(0);
        x.end();
        x.ifResult(dyn.dynRef());
        x.globalGet(dyn.boolGlobal(true));
        x.else_();
        x.globalGet(dyn.boolGlobal(false));
        x.end();
      });
      dyn.boxFn(c, marker, (x) => x.refFunc(errThunk), -6, (x) => this.pushStrLitInto(x, "Error"), 1, undefined, (x) => x.i32Const(2));
      c.globalSet(g);
      define(c, "captureStackTrace", (x) => dyn.boxFn(x, marker, (y) => y.refFunc(capThunk), -9, (y) => this.pushStrLitInto(y, "captureStackTrace"), 2, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      const prepThunk = this.omThunk("prepareStackTrace", [], (x) => {
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "calling Error.prepareStackTrace is not supported yet"), null);
        x.refNull(dynT);
      });
      define(c, "prepareStackTrace", (x) => {
        dyn.boxFn(x, marker, (y) => y.refFunc(prepThunk), -9, (y) => this.pushStrLitInto(y, "ErrorPrepareStackTrace"), 2, undefined, (y) => y.i32Const(2));
        x.globalSet(prepG);
        x.globalGet(prepG);
      }, DATA | A_W | A_C);
      define(c, "isError", (x) => dyn.boxFn(x, marker, (y) => y.refFunc(isErrThunk), -9, (y) => this.pushStrLitInto(y, "isError"), 1, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      define(c, "stackTraceLimit", (x) => dyn.boxNum(x, (y) => y.f64Const(10)), DATA | A_W | A_E | A_C);
      // (no own `prototype` entry: its read stops by name, om.fnPrototype)
    } else if (name === "Object") {
      const objThunk = this.omThunk("ObjectCtor", [dyn.dynRef(), I32], (x) => {
        const A = 2;
        const K = 3;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(dyn.dynRef());
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.else_();
        undef(x);
        x.end();
        x.localTee(A);
        x.structGet(dynT, DYN_KIND);
        x.localTee(K);
        x.i32Const(DK.OBJ);
        x.i32Eq();
        x.localGet(K);
        x.i32Const(DK.ARR);
        x.i32Eq();
        x.i32Or();
        x.localGet(K);
        x.i32Const(DK.FUNC);
        x.i32Eq();
        x.i32Or();
        x.ifResult(dyn.dynRef());
        x.localGet(A);
        x.else_();
        x.localGet(K);
        x.i32Const(DK.UNDEF);
        x.i32Eq();
        x.localGet(K);
        x.i32Const(DK.NULL);
        x.i32Eq();
        x.i32Or();
        x.i32Eqz();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Object(primitive) through the Object constructor read as a dynamic value is not supported yet"), null);
        x.end();
        dyn.boxObj(x, (y) => dyn.pushNewObj(y, false));
        x.end();
      });
      dyn.boxFn(c, marker, (x) => x.refFunc(objThunk), -7, (x) => this.pushStrLitInto(x, "Object"), 1, undefined, (x) => x.i32Const(2));
      c.globalSet(g);
      define(c, "prototype", (x) => x.call(om.objectProto()), HAS_VALUE | HAS_WRITABLE | HAS_ENUM | HAS_CONF);
      // Object's statics read through the value (`const O = Object;
      // O.keys(o)`): the static spelling lowers them; through the value
      // each is a non-enumerable function (typeof "function", its own
      // name) whose CALL stops by name.
      for (const st of OBJECT_STATICS) {
        const th = this.omThunk(`ObjectStatic:${st}`, [], (x) => {
          this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, `Object.${st} called through the Object constructor held as a dynamic value is not supported yet (call Object.${st} directly)`), null);
          x.refNull(dynT);
        });
        define(c, st, (x) => dyn.boxFn(x, marker, (y) => y.refFunc(th), -9, (y) => this.pushStrLitInto(y, st), 1, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      }
    } else {
      const fenceThunk = this.omThunk("globalFence", [], (x) => {
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "reading a standard global through globalThis as a dynamic value is not supported yet"), null);
        x.refNull(dynT);
      });
      dyn.boxObj(c, (x) => dyn.pushNewObj(x, false));
      c.globalSet(g);
      c.globalGet(g);
      c.globalSet(dyn.globalBoxG());
      const getterBox = (x: Code): void => dyn.boxFn(x, marker, (y) => y.refFunc(fenceThunk), -9, (y) => y.refNull(this.strType), 0, undefined, (y) => y.i32Const(2));
      for (const gname of globals) {
        if (gname === "console") {
          this.consoleSwap.defineOnBox(c, g, getterBox);
          continue;
        }
        c.globalGet(g);
        this.pushStrLitInto(c, gname);
        undef(c);
        getterBox(c);
        undef(c);
        c.i32Const(HAS_GET | HAS_ENUM | HAS_CONF | A_C);
        c.call(om.defineOn());
        c.drop();
      }
    }
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  codegenFnFunc: number | null = null;

  /** SEMANTICS.md S132: the `Function` constructor as a value — one FUNC
   * box whose call (or construct) converts its arguments to strings and
   * throws Node's --disallow-code-generation-from-strings EvalError. */
  codegenFnHelper(): number {
    if (this.codegenFnFunc !== null) return this.codegenFnFunc;
    const g = this.mb.addGlobal(this.dyn.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dyn.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dyn.dynRef()]), "%w.om.codegenFn");
    this.codegenFnFunc = idx;
    const thunk = this.mb.declareFunc(this.dyn.thunkSig(), "%w.om.codegenThunk");
    {
      const c = new Code();
      const I = 2;
      const vec = this.dyn.arrRef();
      void vec;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      this.dyn.arrLen(c, (x) => x.localGet(1));
      c.i32GeS();
      c.brIf(1);
      this.dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(this.dyn.toStrUser());
      c.drop();
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.refNull(this.dyn.dynT());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.emitSetCellError(c, "%Error", "EvalError", (x) => this.pushStrLitInto(x, "Code generation from strings disallowed for this context"), null);
      c.refNull(this.dyn.dynT());
      this.mb.setBody(thunk, [I32], c.bytes());
    }
    this.mb.declareFuncRef(thunk);
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.dyn.boxFn(
      c,
      (x) => x.structNew(this.fnEvalClosMarkerType()),
      (x) => x.refFunc(thunk),
      -4,
      (x) => this.pushStrLitInto(x, "Function"),
      1,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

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

  /** %w.path.args(parts) → parts: Node's validateString over a packed
   * path.join / path.resolve argument list holding a slot's undefined.
   * join walks forward and names "path"; resolve walks from the end, names
   * paths[i], and stops at an absolute path. */
  pathArgsCheckHelper(resolve: boolean): number {
    const hit = this.pathArgsCheck.get(resolve);
    if (hit !== undefined) return hit;
    const info = this.strVecInfo();
    const vr = this.vecs.vecRef(info);
    const idx = this.mb.declareFunc(this.mb.funcType([vr], [vr]), `%w.path.args:${resolve ? "resolve" : "join"}`);
    this.pathArgsCheck.set(resolve, idx);
    const c = new Code();
    const [I, N, S, B] = [1, 2, 3, 4];
    c.localGet(0);
    c.structGet(info.struct, 0); // VEC_LEN
    c.localSet(N);
    if (resolve) {
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
    }
    c.block();
    c.loop();
    c.localGet(I);
    if (resolve) {
      c.i32Const(0);
      c.i32LtS();
    } else {
      c.localGet(N);
      c.i32GeS();
    }
    c.brIf(1);
    c.localGet(0);
    c.structGet(info.struct, 1); // VEC_BUF
    c.localGet(I);
    c.arrayGet(info.bufType);
    c.localTee(S);
    c.refIsNull();
    c.ifVoid();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => {
      if (resolve) {
        this.pushStrLitInto(x, 'The "paths[');
        x.localGet(I);
        x.f64ConvertI32S();
        x.call(this.f64ToStrHelper());
        x.call(this.concatHelper());
        this.pushStrLitInto(x, ']" argument must be of type string. Received undefined');
        x.call(this.concatHelper());
      } else {
        this.pushStrLitInto(x, 'The "path" argument must be of type string. Received undefined');
      }
    }, "ERR_INVALID_ARG_TYPE");
    c.localGet(0);
    c.return_();
    c.end();
    if (resolve) {
      // an absolute path ends the walk: nothing before it is read
      c.localGet(S);
      emitFlatCast(c, this.strType);
      c.arrayLen();
      c.ifVoid();
      c.localGet(S);
      emitFlatCast(c, this.strType);
      c.i32Const(0);
      c.arrayGetU(this.strType);
      c.i32Const(47);
      c.i32Eq();
      c.ifVoid();
      // the arguments before it are never read: the tail alone resolves
      c.localGet(N);
      c.localGet(I);
      c.i32Sub();
      c.localTee(N);
      c.arrayNewDefault(info.bufType);
      c.localSet(B);
      c.localGet(B);
      c.i32Const(0);
      c.localGet(0);
      c.structGet(info.struct, 1); // VEC_BUF
      c.localGet(I);
      c.localGet(N);
      c.arrayCopy(info.bufType, info.bufType);
      c.localGet(N);
      c.localGet(B);
      c.refCast(info.bufType);
      c.structNew(info.struct);
      c.return_();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
    } else {
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
    }
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [I32, I32, info.elemVal, { kind: "ref", nullable: true, typeIndex: info.bufType }], c.bytes());
    return idx;
  }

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

  /** Push a settled promise's (kind, f64, ref) payload triple from a
   * value's STATIC type — emitThrowValue's dispatch, answering the same
   * three slots because a promise payload and a thrown payload share one
   * encoding. `null` is a VOID fulfilment (kind 0, no payload). The
   * unused slots still push their zero: the runtime takes all three.
   * The 4th slot is the OBJ payload's class interval, -1 otherwise —
   * the exception cell's encoding exactly, so a rejection re-entering as
   * an exception restores the class it was thrown with. */
  emitPayload(v: WExpr | null, what: string, loc: SrcLoc): void {
    const code = this.fn.code;
    if (v === null) {
      code.i32Const(0);
      code.f64Const(0);
      code.refNull(ANY_HEAP);
      code.i32Const(-1);
      return;
    }
    const t = v.type;
    switch (t.kind) {
      case "void":
        // A void-typed call in value position: run it, carry nothing.
        this.walkExpr(v);
        code.i32Const(0);
        code.f64Const(0);
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "f64":
        code.i32Const(EXC_F64);
        this.walkExpr(v);
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "bool":
        code.i32Const(EXC_BOOL);
        this.walkExpr(v);
        code.f64ConvertI32U();
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "string":
        code.i32Const(EXC_STR);
        code.f64Const(0);
        this.walkExpr(v);
        code.i32Const(-1);
        return;
      case "object": {
        // ANY class. The payload now carries the DYNAMIC interval beside
        // the reference, exactly as the exception cell does, so a
        // rejection that re-enters as an exception restores the class it
        // was thrown with — which is what used to force error-rooted
        // reasons and is why `rejecting` no longer gates anything here.
        const info = this.classInfo(t.className, v.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const ref = this.classes.ref(info);
        const o = this.acquireScratch(ref);
        this.walkExpr(v);
        code.localSet(o);
        code.i32Const(EXC_OBJ);
        code.f64Const(0);
        code.localGet(o);
        this.emitDynamicPre(o, info);
        this.releaseScratch(ref, o);
        return;
      }
      case "promise":
        // Settling WITH a promise is adoption (see promises.ts): the
        // payload would have to be subscribed to, not stored. The
        // lowering refuses these functions up front; this is the
        // backstop for any other route to the same shape.
        this.refuse(`${what}:adopt`, loc);
        code.unreachable();
        return;
      default: {
        const soft = this.mapType(t, v.loc);
        if (soft === null || soft.kind !== "ref") {
          this.refuse(`${what}:${t.kind}`, loc);
          code.unreachable();
          return;
        }
        code.i32Const(EXC_REF);
        code.f64Const(0);
        this.walkExpr(v);
        code.i32Const(-1);
        return;
      }
    }
  }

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

  /** `_status` (abi.ts): the module evaluation promise's verdict, read at
   * quiescence. 13 — Node's dedicated unsettled-top-level-await status,
   * minus its stderr warning (SEMANTICS.md S012) — while the root is
   * still pending, 0 once it settled. A REJECTED root never reaches here:
   * it trapped at the checkpoint that observed it. Emitted only for a
   * top-level-await program, so nothing else grows an export. */
  emitStatus(): void {
    const root = this.rootGlobal();
    if (root === null && !this.usesExitCode) return;
    const status = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.status");
    const c = new Code();
    // A set process.exitCode, else the root's verdict (0 when `_start`
    // never ran: nothing to report on).
    this.emitCurrentStatusCode(c);
    this.mb.setBody(status, [], c.bytes());
    this.mb.exportFunc(EXPORT_STATUS, status);
  }

  /** INC-26 P1 (design §4.3(b)): pushes the SAME 0/13 verdict `emitStatus`
   * exports as `_status`, inlined at a drain site instead of exported —
   * the quiescence drain (`_start`'s tail for a no-`_tick` module, and
   * `%w.tick`'s two -1 sites via `deps.drainAtQuiescence`) must consult
   * the identical state `_status` does, not a copy that can drift from it
   * (rev-26's own P4 pre-read finding: an unsettled top-level-await root
   * drains with code 13). Read verbatim from `emitStatus` above. */
  emitCurrentStatusCode(c: Code): void {
    if (this.usesExitCode) {
      // process.exitCode, when the program set one, is the status (Node's
      // run_main: `process.exitCode ??= kUnsettledTopLevelAwait`).
      const g = this.exitCodeGlobals();
      c.globalGet(g.set);
      c.ifResult(I32);
      c.globalGet(g.val);
      c.else_();
      this.emitRootStatusCode(c);
      c.end();
      return;
    }
    this.emitRootStatusCode(c);
  }

  /** process.exitCode's two globals, minted on first use. */
  exitCodeGlobals(): { set: number; val: number; captured: number } {
    if (this.exitCodeGlobalsField !== null) return this.exitCodeGlobalsField;
    const set = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    const val = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    const captured = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    this.exitCodeGlobalsField = { set, val, captured };
    return this.exitCodeGlobalsField;
  }

  /** The module root's own verdict: 13 while a top-level await is
   * unsettled, else 0. */
  emitRootStatusCode(c: Code): void {
    const root = this.rootGlobal();
    if (root === null) {
      c.i32Const(0);
      return;
    }
    c.globalGet(root);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.globalGet(root);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Eqz();
    c.ifResult(I32);
    c.i32Const(13);
    c.else_();
    c.i32Const(0);
    c.end();
    c.end();
  }

  /** INC-26 P1-R2: the shared body of drain sites 2/3/4 (the three
   * IMPLICIT-code exit-listener drains — `%w.tick`'s two quiescence
   * returns via `deps.drainAtQuiescence`, and `_start`'s own tail for a
   * no-`_tick` module) — push the current `_status` verdict, drain, then
   * check whether a listener left its OWN exception behind (process.ts's
   * exitDrainHelper: NOT WAS_FATAL means it does not restore "nothing
   * pending" over it). If so, route it through `reportUncaughtHelper`:
   * that helper's own top-of-function drain call is a no-op re-entry (the
   * guard already latched from the call just above), so it goes straight
   * to rendering whatever the cell now holds and traps — the host reads
   * that trap as status 1, which is exactly Node's measured rule for
   * these three sites (implicit 0 becomes 1; the listener's error is
   * printed as the uncaught reason). A no-op when `needsExitDrain` is
   * false — nothing was ever registered, so nothing can be pending. */
  emitImplicitDrainAndCheck(c: Code): void {
    if (!this.needsExitDrain) return;
    this.emitCurrentStatusCode(c);
    if (this.usesExitCode) {
      // Node captures the status BEFORE the 'exit' listeners run; the exit
      // status is then the exitCode a listener leaves set, else the
      // captured code (a listener clearing it does not make it 0). Nothing
      // runs after this drain, so the held code takes the captured one
      // when the listeners leave none.
      const g = this.exitCodeGlobals();
      c.globalSet(g.captured);
      c.globalGet(g.captured);
      c.call(this.proc.exitDrainHelper());
    } else {
      c.call(this.proc.exitDrainHelper());
    }
    const exc = this.exc();
    c.globalGet(exc.kindG);
    c.i32Const(0);
    c.i32Ne();
    c.ifVoid();
    // A listener threw: the uncaught report exits (with the held code in
    // an exitCode module, else 1) and never returns.
    c.call(this.reportUncaughtHelper());
    c.end();
    if (this.usesExitCode) {
      // No error: the listeners' exitCode, else the captured status.
      const g = this.exitCodeGlobals();
      c.globalGet(g.set);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(g.captured);
      c.globalSet(g.val);
      c.i32Const(1);
      c.globalSet(g.set);
      c.end();
    }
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

  /** `(eqref) -> eqref` — the universal unwrap's own function TYPE. */
  listenerUnwrapSig(): number {
    if (this.listenerUnwrapSigField === null) {
      this.listenerUnwrapSigField = this.mb.funcType([EQ_REF], [EQ_REF]);
    }
    return this.listenerUnwrapSigField;
  }

  /** The marker struct: a `sub` of `clos` (so a marker instance IS a
   * valid element of the event's own array type, no cast needed to push
   * it) adding one field — the funcref inherited exactly from `clos`'s
   * own field 0, then the captured original as `eqref`. Keyed by `clos`
   * alone (it 1:1-determines `fn`, `closPairFor`'s own invariant). Every
   * NEW marker grows `universalUnwrapBases` — the one place the cascade
   * list is populated. */
  listenerAdapterBase(clos: number, fn: number): number {
    const hit = this.listenerAdapterBases.get(clos);
    if (hit !== undefined) return hit;
    const made = this.mb.subStructType(
      `eeAdapterBase:${clos}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fn }, mutable: false },
        { storage: EQ_REF, mutable: false },
      ],
      clos,
    );
    this.listenerAdapterBases.set(clos, made);
    this.universalUnwrapBases.push({ base: made, field: 1, unbox: null });
    return made;
  }

  /** BOARD #89: registers an ORDINARY closure's env struct (built by the
   * general "closure" case below, UNCHANGED — see the case's own
   * comment for why nothing about construction or invocation moves)
   * into the SAME cascade `listenerAdapterBase` feeds, so the closure's
   * `identityOriginal` capture becomes what every func-identity site
   * answers for it. `envTypeFor` is cached per function name (verified:
   * called both here and at the callee's own captures prologue,
   * `walkFunction` below, and #75/#85 are known-correct today — only
   * possible if `mb.subStructType` dedupes by name), so this ALWAYS
   * reaches the exact struct type construction already built, never a
   * new one. Idempotent per (env, field) pair (`registeredIdentityBases`).
   *
   * FALSIFIED FIRST DESIGN, kept here because it is exactly why this
   * function looks the way it does: the obvious approach is "build the
   * closure literal as a #75-style marker (2-field: funcref + bare
   * eqref) instead of an ordinary env struct." That fails — a marker's
   * fields differ in BOTH count and TYPE from `envTypeFor`'s own shape
   * (env fields are BOX refs, one per real capture; a marker's field 1
   * is a bare eqref, no box). The callee (`impl`)'s own prologue
   * INDEPENDENTLY `refCast`s its arg0 down to `envTypeFor(callee)` to
   * unpack its captures (`walkFunction` below) — completely unaware of
   * whatever struct type the CALLER used to construct the value. Swap
   * only the construction site to a marker and that refCast traps: a
   * marker and an env struct are SIBLING subtypes of `clos`, neither a
   * subtype of the other, so `impl`'s own body can no longer read its
   * own capture. This function's actual approach — leave construction
   * AND invocation bytecode completely untouched, only REGISTER the
   * already-correct env struct into the cascade with an extra "unbox"
   * step — has zero risk to calling correctness by construction, which
   * a struct-type swap could never claim. */
  registerClosureIdentityOriginal(callee: WFunction, identityOriginal: string): void {
    const env = this.envTypeFor(callee);
    const captures = callee.captures ?? [];
    const captureIndex = captures.findIndex((c) => c.localId === identityOriginal);
    if (captureIndex < 0) {
      throw new Error(`wasm emitter bug: identityOriginal "${identityOriginal}" is not a capture of ${callee.name}`);
    }
    const field = 1 + captureIndex;
    const key = `${env}:${field}`;
    if (this.registeredIdentityBases.has(key)) return;
    this.registeredIdentityBases.add(key);
    const capture = captures[captureIndex]!;
    // Mirrors envTypeFor's OWN storage-type derivation exactly (the
    // local's tdz-aware box if the capture has a LOCAL twin, else the
    // capture's own declared type) — the field type I assume when
    // UNBOXING at the cascade must be what construction actually wrote.
    const local = callee.locals.find((l) => l.id === identityOriginal);
    const unbox = local !== undefined ? this.boxTypeForLocal(local) : this.boxTypeFor(this.mapTypeSoft(capture.type));
    this.universalUnwrapBases.push({ base: env, field, unbox });
  }

  /** The per-k adapter FUNCTION: a closure of the FULL elemType
   * signature (`fn`) whose body reads the marker's captured original
   * (refCast down to the k-ary prefix's own closure type — the ONLY
   * place that needs to know it), calls it via the ordinary closure-call
   * convention (self as arg0, then only the FIRST k of the incoming
   * args — `callValue`'s own idiom above), and returns whatever it
   * returns. Standalone helper body (own `Code`, hand-counted depths,
   * `this.fn` untouched) — the same convention `equalsHelper`/
   * `entryIdentity`/`dynFnAdapter` already use for self-contained
   * runtime functions with no unwind of their own. */
  listenerAdapterFn(
    clos: number,
    fn: number,
    fullParams: ValType[],
    results: ValType[],
    k: number,
  ): number {
    const key = `${clos}:${k}`;
    const hit = this.listenerAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const base = this.listenerAdapterBase(clos, fn);
    const prefix = this.closPairFor(fullParams.slice(0, k), results);
    const idx = this.mb.declareFunc(fn, `%w.ee.adapter:${clos}:${k}`);
    this.listenerAdapterFns.set(key, idx);
    const w = this.newWalker(1 + fullParams.length);
    const c = w.c;
    const origRef: ValType = { kind: "ref", nullable: false, typeIndex: prefix.clos };
    const orig = this.wlocal(w, origRef);
    c.localGet(0); // env, statically typed (ref null clos) by `fn`'s own signature
    c.refCast(base);
    c.structGet(base, 1);
    c.refCast(prefix.clos);
    c.localSet(orig);
    c.localGet(orig); // arg0: self (the original's own closure-call convention)
    for (let i = 0; i < k; i++) c.localGet(1 + i);
    c.localGet(orig);
    c.structGet(prefix.clos, 0);
    c.callRef(prefix.fn);
    this.mb.setBody(idx, w.locals, c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  }

  /** The universal unwrap's function INDEX — declared lazily on first
   * reference, from ANY identity site, in any order (this method is
   * idempotent and cheap to call repeatedly; only the FIRST call
   * actually reserves the index). Safe to reference before a single
   * `.listeners()` call site has run: the body isn't built yet, only
   * the index is reserved, exactly like any other forward-called
   * function in this backend (`funcIndexByName`'s own two-pass
   * discipline, `run()`'s own comment: "so bodies can call forward"). */
  universalUnwrapFn(): number {
    if (this.universalUnwrapFnField === null) {
      this.universalUnwrapFnField = this.mb.declareFunc(this.listenerUnwrapSig(), "%w.ee.unwrapAny");
    }
    return this.universalUnwrapFnField;
  }

  /** Builds the universal unwrap's BODY: `v` unchanged, unless it is an
   * instance of ANY marker base ever minted (cascaded, disjoint by
   * construction — see this section's own header), in which case the
   * cascade ITERATES TO FIXPOINT (board #85's F1 fix, rev-85's finding):
   * a v whose extracted capture is ITSELF a marker (a widening chained
   * on top of another widening — `narrow` -> `mid` -> `wide`, each step
   * a genuine pureArityDrop) re-enters the SAME cascade against the
   * newly-extracted value, repeating until a non-marker is reached. A
   * SINGLE PASS (the pre-fix shape) answered the intermediate marker
   * instead of the true original — sound only for board #75 alone,
   * whose adapters ever only captured real user closures; #85's
   * producer can capture ANOTHER marker (arityWiden's source expression
   * may itself be the runtime result of an earlier arityWiden), so
   * depth > 1 is a real, reachable shape once #85 exists in the marker
   * family, not a hypothetical.
   *
   * TERMINATION (falsifiable — read this before trusting the loop
   * terminates): a marker's captured field is ALWAYS a value that
   * EXISTED BEFORE the marker did — `listenerAdapterBase`/`arityWiden`'s
   * own emission both capture an ALREADY-EVALUATED operand into a
   * FRESHLY `struct.new`'d marker; nothing in this module ever mutates
   * a marker's captured field after construction (it is declared
   * immutable at the struct-type level, `mutable: false`, both fields).
   * So the chain `v -> v.captured -> v.captured.captured -> ...` is
   * STRICTLY MONOTONIC in construction order and therefore ACYCLIC BY
   * CONSTRUCTION — a value can never (directly or transitively) capture
   * itself, so the loop below cannot spin forever; it terminates the
   * first time it reaches a value that fails every `ref.test` (a real,
   * non-marker closure, which — per the DISJOINTNESS note below — is
   * the loop's own only exit condition on any finite input).
   *
   * NESTED-TRAMPOLINE CORRECTNESS (why CALLING a chained marker already
   * worked before this fix, and why only THIS unwrap needed changing):
   * `listenerAdapterBase(clos, fn)` declares the marker struct as a
   * `sub` of `clos` — the DESTINATION type of whichever widening minted
   * it. So a marker built for `mid` (`narrow` -> `mid`) is itself a
   * valid `mid`-typed value by ordinary WasmGC struct subtyping; a
   * SECOND widening's trampoline (`mid` -> `wide`) that `refCast`s its
   * captured field down to `mid`'s own clos type and `callRef`s it
   * therefore succeeds on a marker EXACTLY as it would on a real
   * `mid`-typed closure — dispatching into the marker's OWN trampoline,
   * which does its own extract-and-call one level further down. Nested
   * trampolines cascade correctly through ordinary subtyping with ZERO
   * extra work, at any depth, and never needed fixing — only IDENTITY
   * COMPARISON (this function) ever answered the wrong value, because
   * it is the one place a marker's presence is observed rather than
   * dispatched through.
   *
   * CROSS-FAMILY COMPOSITION (no pin exists for this — read before
   * lifting the fence that currently blocks it): a board #75 listener
   * adapter capturing a board #85 arityWiden marker (or the reverse) is
   * SC1090-unreachable today (rev-85 confirmed, base-identical) — no
   * corpus or hand-written program can currently construct that shape.
   * This loop is PROVENANCE-AGNOSTIC by construction (every `ref.test`
   * below runs against `universalUnwrapBases`, one list shared by every
   * marker-minting call site regardless of which board's code minted a
   * given base — see the DISJOINTNESS note), so it already covers the
   * composed shape correctly; if that SC1090 fence is ever lifted, this
   * loop needs NO change, but board #75/#85's own gates should still
   * confirm it with a real pin at that time, not just infer it from
   * this note.
   *
   * Called exactly once, from `Assembler.run()` right after the main
   * per-function walk loop — see this section's own DEFERRED
   * FINALIZATION note for why that point, and why finalization is
   * unconditional (once referenced) even with zero accumulated bases. A
   * no-op if `universalUnwrapFn` was never called by anything (no
   * identity site anywhere in the module needed it) — nothing to
   * finalize, and declaring the type/function eagerly for a module that
   * never uses it would be pure waste. */
  finalizeListenerUnwrap(): void {
    if (this.universalUnwrapFnField === null || this.universalUnwrapFinalized) return;
    this.universalUnwrapFinalized = true;
    const c = new Code();
    c.loop();
    this.emitUniversalUnwrapCascade(c, this.universalUnwrapBases, 0);
    c.end(); // closes the loop — no-match falls through to here, exiting it
    c.localGet(0); // the fixpoint: local 0 has been overwritten on every
    // match, so this is either the original param (zero matches ever, incl.
    // the zero-bases edge) or the last extracted, now-non-marker value.
    this.mb.setBody(this.universalUnwrapFnField, [], c.bytes());
  }

  /** `bases[i..]` tried in order (irrelevant which, per this section's
   * own DISJOINTNESS note) — the LAST arm (`i >= bases.length`) is the
   * cascade's own base case: NO match at this iteration, so the whole
   * nested void-`if`/`else` structure falls through with no instruction
   * emitted, which falls through the enclosing `loop` (a `loop` never
   * repeats on natural fallthrough — only an explicit `br` back to it
   * does, which is exactly what the MATCH arm below performs, and
   * exactly what the no-match arm does NOT), exiting to
   * `finalizeListenerUnwrap`'s trailing `local.get 0`. Reached always
   * when `bases` is empty (the zero-adapters-anywhere-in-the-module
   * edge the gate required pinned by execution, not just validation) —
   * an empty `loop` body still executes its zero iterations cleanly and
   * falls through immediately, so this edge needs no special case.
   *
   * The MATCH arm (bases[i] matched) OVERWRITES local 0 with the
   * captured field and `br`s back to the enclosing `loop` instead of
   * producing a stack value — depth `i + 1` because the branch sits
   * inside exactly `i + 1` nested `if` blocks (this level's own, plus
   * one per base already tried and not matched) with the `loop`
   * immediately outside all of them; re-entering the loop re-runs this
   * SAME cascade against the newly-extracted (possibly-still-a-marker)
   * value, which is the iterate-to-fixpoint step (see
   * `finalizeListenerUnwrap`'s own TERMINATION note for why this always
   * ends). Standalone helper body (own `Code`, hand-counted depths,
   * `this.fn` untouched — `equalsHelper`/`entryIdentity`/
   * `dynFnAdapter`'s own convention); VOID-typed throughout now (no
   * `ifResult`/stack-threaded value anywhere) since the loop
   * communicates purely through local 0 across iterations. */
  emitUniversalUnwrapCascade(
    c: Code,
    bases: readonly { base: number; field: number; unbox: number | null }[],
    i: number,
  ): void {
    if (i >= bases.length) {
      return;
    }
    const entry = bases[i]!;
    c.localGet(0);
    c.refTest(entry.base);
    c.ifVoid();
    c.localGet(0);
    c.refCast(entry.base);
    c.structGet(entry.base, entry.field);
    // BOARD #89: an env-struct base's field is a BOX ref (envTypeFor's
    // own capture convention), not a bare eqref — one extra unbox read
    // recovers the value, matching the box type construction actually
    // wrote (registerClosureIdentityOriginal's own derivation). `null`
    // (every board-#75/#85 marker) skips this — their field is already
    // the bare captured value.
    if (entry.unbox !== null) c.structGet(entry.unbox, 0);
    c.localSet(0);
    c.br(i + 1); // escapes this if + i enclosing ifs, reaching the loop
    c.else_();
    this.emitUniversalUnwrapCascade(c, bases, i + 1);
    c.end();
  }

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

  /** Every `%gen.*` seam op except `%gen.new` (which builds a GenInfo
   * from its own `type` field directly — there is no `gen` expression
   * yet at that point) reaches its generator's GenInfo the SAME way:
   * through the STATIC type of the `gen: WExpr` operand every one of
   * them carries (always `this.genRef()`'s own recordGet type at the
   * pass level — statemachine.ts never builds one any other way). A
   * non-generator type here is an emitter bug (the pass's own
   * contract), never a generator shape to refuse. */
  genInfoFor(t: IrType, loc: SrcLoc): GenInfo {
    if (t.kind !== "generator") throw new Error(`generator seam op with a non-generator type at ${loc.file}`);
    return this.gens.info(t);
  }

  /** Wrap a yieldT/retT-typed operand into $gen.out's V representation —
   * `%gen.suspend`'s suspend value and `%gen.complete`'s return value
   * share this exactly, both retagging the SAME field through the SAME
   * rules. `value` is the RAW, un-retagged operand (`null` for a bare
   * `yield;`/void return), normalized here to the undefined literal —
   * the same "no operand to evaluate" shape `unionWrap`'s own unit-arm
   * case documents. Leaves the wrapped value on the stack; never writes
   * `out` itself (the two callers differ on what ELSE they write
   * alongside it — suspend also sets state=SUSPENDED, complete also
   * sets state=DONE — so this stays a pure "compute the value" step).
   *
   * Three shapes, in order: (1) `out` is dyn (either channel is dyn) —
   * the operand rides through unchanged if it is already dyn-typed
   * itself (the frontend already boxed it, coercing into a dyn-typed
   * channel), otherwise a fresh `dynFrom` box, reusing the emitter's own
   * scalar-boxing machinery rather than a second one. (2) the operand's
   * own static type is ALREADY a union (a union-typed yieldT/retT, or a
   * value the frontend coerced into one) — `unions.retag` re-wraps it
   * from ITS tag scheme into V's, the one case that genuinely needs the
   * dispatch helper (2014-generators-values.ts's `mixed(): Generator<
   * number | string, void, unknown>` is the corpus witness). (3) a
   * concrete arm — a plain tag lookup and an `armStruct` wrap, exactly
   * `unionWrap`'s own shape, with `genKey` standing in for a `unionId`
   * that only needs to be a stable STRING (unions.ts's own doc: struct
   * types unify structurally, not nominally, so this never has to match
   * whatever unionId genResultRecord minted for V at frontend time). */
  emitGenOutValue(value: WExpr | null, info: GenInfo, genKey: string, loc: SrcLoc): void {
    const code = this.fn.code;
    const v: WExpr = value ?? { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
    const vt = v.type;

    if (info.outArms.kind === "dyn") {
      if (vt.kind === "dyn") {
        this.walkExpr(v);
      } else {
        // The yield/return operand is always ordinary frontend-emitted
        // IR (never one of this file's own %async./%gen. seam kinds) —
        // the cast matches statemachine.ts's own widenExpr exactly, just
        // inlined: this is the one place that node gets embedded inside
        // an ordinary IrExpr (dynFrom) rather than walked directly.
        this.walkExpr({ kind: "dynFrom", value: v as IrExpr, type: DYN, loc });
      }
      return;
    }

    const vArms: readonly IrType[] =
      info.outArms.kind === "arms" ? info.outArms.arms : [NULL_T, UNDEFINED_T].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));

    if (vt.kind === "union") {
      const fromArms = this.unionDef(vt.unionId).arms;
      const toTag = (t: IrType): number => vArms.findIndex((a) => typeEquals(a, t));
      const helper = this.unions.retag(vt.unionId, fromArms, genKey, toTag, (t) => this.mapTypeSoft(t), (tTag) => this.unionClasses.refine(genKey, vArms, tTag));
      this.walkExpr(v);
      code.call(helper);
      return;
    }

    const tag = vArms.findIndex((a) => typeEquals(a, vt));
    if (tag < 0) {
      throw new Error(
        `emitGenOutValue: no V arm for operand type ${vt.kind} (value kind ${v.kind}) at ${loc.file}`,
      );
    }
    if (isUnitType(vt)) {
      code.globalGet(this.unions.unitGlobal(tag));
      return;
    }
    const st = this.unions.armStruct(genKey, tag, this.mapTypeSoft(vt));
    // Unit U (SEMANTICS.md S119): a plain slot holding undefined yields
    // undefined — V's own arm, so `.next().value === undefined` holds.
    const undefTag = this.undefSlots ? vArms.findIndex((a) => a.kind === "undefinedT") : -1;
    if (undefTag >= 0 && vt.kind !== "dyn" && vt.kind !== "jsval") {
      const mt = this.mapType(vt, loc);
      if (mt !== null) {
        const x = this.acquireScratch(mt);
        this.walkExpr(v);
        code.localTee(x);
        this.emitIsUndefOnStack(vt);
        this.openIfResult(this.unions.baseRef());
        code.globalGet(this.unions.unitGlobal(undefTag));
        code.else_();
        code.i32Const(tag);
        code.localGet(x);
        this.emitArmBox(code, genKey, vArms, tag, st);
        this.close();
        this.releaseScratch(mt, x);
        return;
      }
    }
    code.i32Const(tag);
    this.walkExpr(v);
    // V always has undefined, so a class operand boxed above.
    code.structNew(st);
  }

  /** Build a genResume IteratorResult record `{value, done}` — recT's own
   * interned shape (genResultRecord, shared with mapType's IteratorResult
   * alias so a plain `const r = g.next()` binds and reads flow) — pushed
   * fully formed, both fields always real, never dropped. `pushValue`/
   * `pushDone` each push their OWN operand; this only SEQUENCES them into
   * the struct's actual field order (index-ascending — canonical name-
   * sorted storage, "done" < "value" today — read from `fieldIndex`
   * rather than assumed, the same discipline `recordLit`'s own emission
   * follows). */
  emitIterResult(recInfo: RecordInfo, pushValue: () => void, pushDone: () => void): void {
    const valueIdx = recInfo.fieldIndex.get("value");
    const doneIdx = recInfo.fieldIndex.get("done");
    if (valueIdx === undefined || doneIdx === undefined) {
      throw new Error("genResume: IteratorResult record missing a value/done field");
    }
    if (doneIdx < valueIdx) {
      pushDone();
      pushValue();
    } else {
      pushValue();
      pushDone();
    }
    this.fn.code.structNew(recInfo.struct);
  }

  /** Call through `$gen.resume` and build the resulting IteratorResult —
   * the ONE construction site genResume's "next" and "return" modes both
   * share for their resuming path (see the case's own header comment).
   * The call mirrors `callValue`'s protocol exactly (push the closure as
   * arg0/env, the ONE explicit param resume's signature takes — the frame
   * base, `resumeClosPair`'s own `(frameBase) -> void` — then the closure
   * again to fetch the fn pointer for `callRef`); resume is never
   * statically known here, so there is no direct-call shortcut the way
   * `buildWrapper`'s captureless kick gets. The pending check afterward is
   * UNCONDITIONAL — the design doc's own protocol, not gated on the
   * generic may-throw table (never built with catchArm's generator-only
   * "leave the cell set, return normally" exit in mind). `out` is read
   * back verbatim (already V-shaped by construction — `emitGenOutValue`'s
   * job, write side only); `done` reads the POST-resume state directly,
   * never a value cached before the call. */
  emitResumeCallAndResult(g: number, info: GenInfo, recInfo: RecordInfo): void {
    const code = this.fn.code;
    const pair = this.resumeClosPair();
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    const c = this.acquireScratch(closRef);
    // RUNNING is written HERE, nowhere else: `%gen.suspend`/`%gen.complete`
    // write SUSPENDED/DONE at their own points (the exit side), and this
    // call site is the ONE place resume is ever invoked (the entry side)
    // — symmetric with those two. Without this write the reentrancy check
    // above (case "genResume"'s own `state === RUNNING` test) can never
    // fire: nothing else in the module ever produces GEN_RUNNING, so a
    // generator resuming ITSELF from inside its own body would recurse
    // through `resume` unchecked instead of throwing — caught by this
    // slice's own reentrancy regression test (wasm-emitter.test.ts),
    // which stack-overflowed before this write was added.
    code.localGet(g);
    code.i32Const(GEN_RUNNING);
    code.structSet(info.struct, info.idx.state);
    code.localGet(g);
    code.structGet(info.struct, info.idx.resume);
    code.localSet(c);
    code.localGet(c); // arg0: the closure itself (selfRef, env)
    code.localGet(g);
    code.structGet(info.struct, info.idx.frame); // the ONE explicit arg: frame base
    code.localGet(c);
    code.structGet(pair.clos, 0);
    code.callRef(pair.fn);
    this.releaseScratch(closRef, c);
    this.emitPendingCheck();

    this.emitIterResult(
      recInfo,
      () => {
        code.localGet(g);
        code.structGet(info.struct, info.idx.out);
      },
      () => {
        code.localGet(g);
        code.structGet(info.struct, info.idx.state);
        code.i32Const(GEN_DONE);
        code.i32Eq();
      },
    );
  }

  /* ── the top-level-await root (abi.ts's `_status`, SEMANTICS.md S010) ──
   * A program whose ENTRY is an async module has a module evaluation
   * promise, and Node reports on it: rejected is exit 1 at the checkpoint
   * that saw it (before any later timer), still pending at quiescence is
   * exit 13. `_start` parks it in this global; the checkpoint and
   * `_status` are its two readers. Interned only for such a program, so
   * every other module is byte-identical to what it compiled to before. */

  rootField: number | null = null;

  rootGlobal(): number | null {
    if (!this.asyncEntry) return null;
    this.rootField ??= this.mb.addGlobal(this.proms.promRef(), true, (w) => {
      w.u8(0xd0); // ref.null $promise
      w.sleb(this.proms.promT);
    });
    return this.rootField;
  }

  /** One STEADY-STATE checkpoint — every later one: `_tick` after every
   * macrotask callback, and any nextTick or microtask job settled from
   * within one. `timers.ts`'s checkpoint dep routes here. See
   * emitCheckpointCore for the two-queue fixpoint; `_start`'s own first
   * checkpoint is emitFirstCheckpoint, below. */
  emitCheckpoint(c: Code): void {
    this.emitCheckpointCore(c, false);
    this.emitIslandCheckpoint(c);
  }

  /** The FIRST checkpoint only — `_start`, once, right after the entry
   * returns. See emitCheckpointCore's header for why this one differs. */
  emitFirstCheckpoint(c: Code): void {
    this.emitCheckpointCore(c, true);
    this.emitIslandCheckpoint(c);
  }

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

  invokedFlagGlobal(): number {
    this.invokedFlagField ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    return this.invokedFlagField;
  }

  emitCheckpointCore(c: Code, isFirst: boolean): void {
    const hasProms = this.promsField !== null;
    const hasTicks = this.nextTickField !== null;
    if (!hasProms && !hasTicks) return;
    // Board #139 call sites, cited by SYMBOL (this function's own two
    // branches), never by worktree line number (N-6): four total, two
    // per branch below — this IS the complete, closed set (grep-verified;
    // rootReport() is a separate function for the TLA module root, which
    // is marked observed at birth and never reaches report()'s walk).
    if (!hasTicks) {
      if (!this.needsListenerLoopTerm) {
        // UNCHANGED from before this pass — byte-identical for a
        // listener-free hasProms module (design-139-v2 §C).
        // That holds only without a module root: a top-level-await root
        // now checks right after the drain (board #196, the header above).
        c.call(this.proms.drain());
        this.emitRootCheck(c);
        if (this.needsRejectionHandledDispatch) c.call(this.proms.drainPendingHandled());
        c.call(this.proms.report());
        return;
      }
      // Board #139: the no-ticks branch becomes a fixed-point loop on
      // INVOKED alone — Node's `while (!queue.isEmpty() || (hasRejection
      // ToWarn() && processPromiseRejections()))` with the tick-queue
      // disjunct dropped (there is no tick queue in this branch) and the
      // guard dropped (sound — see nexttick.ts's header). ORDER unchanged:
      // microtasks → handled-dispatch → report (P1-R5).
      c.loop();
      c.call(this.proms.drain());
      this.emitRootCheck(c);
      c.i32Const(0);
      c.globalSet(this.invokedFlagGlobal());
      if (this.needsRejectionHandledDispatch) {
        c.call(this.proms.drainPendingHandledInvoked());
        c.globalGet(this.invokedFlagGlobal());
        c.i32Or();
        c.globalSet(this.invokedFlagGlobal());
      }
      c.call(this.proms.reportInvoked());
      c.globalGet(this.invokedFlagGlobal());
      c.i32Or();
      c.globalSet(this.invokedFlagGlobal());
      c.globalGet(this.invokedFlagGlobal());
      c.brIf(0);
      c.end();
      return;
    }
    if (isFirst && hasProms) {
      c.call(this.proms.drain());
      this.emitRootCheck(c);
    }
    if (!this.needsListenerLoopTerm) {
      // UNCHANGED from before this pass — byte-identical for a
      // listener-free module that only reaches nextTick directly
      // (design-139-v2 §C).
      // That holds only without a module root: a top-level-await root
      // now checks right after each drain (board #196, the header above).
      c.loop();
      c.call(this.nextTick.drain());
      if (hasProms) {
        c.call(this.proms.drain());
        this.emitRootCheck(c);
      }
      c.globalGet(this.nextTick.headGlobal());
      c.refIsNull();
      c.i32Eqz();
      c.brIf(0);
      c.end();
      if (hasProms) {
        if (this.needsRejectionHandledDispatch) c.call(this.proms.drainPendingHandled());
        c.call(this.proms.report());
      }
      return;
    }
    // Board #139: handled-dispatch + report move FROM AFTER this loop TO
    // INSIDE it (ORDER unchanged: ticks → microtasks → handled → report,
    // P1-R5), and the loop's own condition widens from "tick queue
    // non-empty" alone to "tick queue non-empty OR INVOKED" — Node's own
    // loop, verbatim (nexttick.ts's header).
    c.loop();
    c.call(this.nextTick.drain());
    if (hasProms) {
      c.call(this.proms.drain());
      this.emitRootCheck(c);
    }
    c.i32Const(0);
    c.globalSet(this.invokedFlagGlobal());
    if (hasProms) {
      if (this.needsRejectionHandledDispatch) {
        c.call(this.proms.drainPendingHandledInvoked());
        c.globalGet(this.invokedFlagGlobal());
        c.i32Or();
        c.globalSet(this.invokedFlagGlobal());
      }
      c.call(this.proms.reportInvoked());
      c.globalGet(this.invokedFlagGlobal());
      c.i32Or();
      c.globalSet(this.invokedFlagGlobal());
    }
    c.globalGet(this.nextTick.headGlobal());
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(this.invokedFlagGlobal());
    c.i32Or();
    c.brIf(0);
    c.end();
  }

  /** The top-level-await root's own stop, factored out of
   * emitCheckpointCore so both the single-queue and two-queue paths share
   * it verbatim. A no-op program with no module root (rootGlobal() null)
   * emits nothing at all, as before. */
  emitRootCheck(c: Code): void {
    const root = this.rootGlobal();
    if (root === null) return;
    c.globalGet(root);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.globalGet(root);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(root);
    c.call(this.proms.rootReport()); // renders, then traps
    c.end();
    c.end();
  }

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

  /** `%w.url.resolve1(str) -> str` — path.posix.resolve over one path
   * (path.ts's resolve takes the parts as a string[]). */
  urlResolve1Fn(): number {
    if (this.urlResolve1Idx !== null) return this.urlResolve1Idx;
    const info = this.strVecInfo();
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [this.strRef]), "%w.url.resolve1");
    this.urlResolve1Idx = idx;
    const c = new Code();
    c.i32Const(1);
    c.localGet(0);
    c.arrayNewFixed(info.bufType, 1);
    c.structNew(info.struct);
    c.call(this.path.resolveHelper());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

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

  /** `this.wallClockFunc`, or a descriptive throw — the constructor's own
   * `dateNowReachable` prescan and the walk disagreeing can only mean the
   * scan stopped seeing an IR shape it must see. */
  wallClockFuncOrThrow(): number {
    if (this.wallClockFunc === null) {
      throw new Error("emitter bug: date.now was reached but tsinter.wallClock was never imported");
    }
    return this.wallClockFunc;
  }

  /** `this.hostStrFunc`, or a descriptive throw (wallClockFuncOrThrow's
   * exact shape, INC-26 P1). */
  hostStrFuncOrThrow(): number {
    if (this.hostStrFunc === null) {
      throw new Error("emitter bug: a host-fact key was reached but tsinter.hostStr was never imported");
    }
    return this.hostStrFunc;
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

  /** `this.hostNumFunc`, or a descriptive throw. */
  hostNumFuncOrThrow(): number {
    if (this.hostNumFunc === null) {
      throw new Error("emitter bug: a host-fact key was reached but tsinter.hostNum was never imported");
    }
    return this.hostNumFunc;
  }

  /** `this.exitFunc`, or a descriptive throw. */
  exitFuncOrThrow(): number {
    if (this.exitFunc === null) {
      throw new Error("emitter bug: process.exit was reached but tsinter.exit was never imported");
    }
    return this.exitFunc;
  }

  /** `this.killFunc`, or a descriptive throw. */
  killFuncOrThrow(): number {
    if (this.killFunc === null) {
      throw new Error("emitter bug: process.kill/killNum was reached but tsinter.kill was never imported");
    }
    return this.killFunc;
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

  /** `this.chdirFunc`, or a descriptive throw. */
  chdirFuncOrThrow(): number {
    if (this.chdirFunc === null) {
      throw new Error("emitter bug: process.chdir was reached but tsinter.chdir was never imported");
    }
    return this.chdirFunc;
  }

  /** `this.umaskFunc`, or a descriptive throw. */
  umaskFuncOrThrow(): number {
    if (this.umaskFunc === null) {
      throw new Error("emitter bug: process.umask was reached but tsinter.umask was never imported");
    }
    return this.umaskFunc;
  }

  /** `this.fsCallFunc`, or a descriptive throw naming the OP — unlike
   * kill/chdir/umask's single-key message, `fsCall` is reached by any of 13
   * keys, so "fsCall was reached" alone would not say which one; the
   * caller passes the op number it was about to dispatch. */
  fsCallFuncOrThrow(op: number): number {
    if (this.fsCallFunc === null) {
      throw new Error(`emitter bug: an fs key (op ${op}) was reached but tsinter.fsCall was never imported`);
    }
    return this.fsCallFunc;
  }

  /** `this.cpCallFunc`, or a descriptive throw (fsCallFuncOrThrow's
   * shape). */
  cpCallFuncOrThrow(): number {
    if (this.cpCallFunc === null) {
      throw new Error("emitter bug: a child_process key was reached but tsinter.cpCall was never imported");
    }
    return this.cpCallFunc;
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

  /** `this.evPollFunc`, or a descriptive throw (cpCallFuncOrThrow's
   * shape). */
  evPollFuncOrThrow(): number {
    if (this.evPollFunc === null) {
      throw new Error("emitter bug: a child's event was polled but tsinter.evPoll was never imported");
    }
    return this.evPollFunc;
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

  /** node:crypto's keys (crypto.ts). The size check of randomBytes and the
   * X509Certificate parse's errors are set here, at the call site. */
  emitCryptoLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("crypto.")) return false;
    const code = this.fn.code;
    const cr = this.crypto;
    /** randomBytes' size, walked and checked: Node's ERR_OUT_OF_RANGE
     * (0 <= size <= 2^31 - 1, NaN out), then truncated to an i32. */
    const size = (): void => {
      this.walkExpr(e.args[0]!);
      const N = this.acquireScratch(F64);
      code.localTee(N);
      code.f64Const(0);
      code.f64Ge();
      code.localGet(N);
      code.f64Const(2147483647);
      code.f64Le();
      code.i32And();
      code.i32Eqz();
      this.openIf();
      this.emitSetCellError(code, "%RangeError", "RangeError", (c) => {
        this.pushStrLitInto(c, 'The value of "size" is out of range. It must be >= 0 && <= 2147483647. Received ');
        c.localGet(N);
        c.call(this.bytesB.numReceivedHelper());
        c.call(this.concatHelper());
      }, "ERR_OUT_OF_RANGE");
      this.emitUnwind();
      this.close();
      code.localGet(N);
      code.i32TruncF64U();
      this.releaseScratch(F64, N);
    };
    /** a bytes<u8> value and its length (validate.ts: the data is u8) */
    const withLen = (): void => {
      const D = this.acquireScratch(this.bytesB.bytesRef());
      code.localTee(D);
      code.localGet(D);
      code.structGet(this.bytesB.bytesType(), 2);
      this.releaseScratch(this.bytesB.bytesRef(), D);
    };
    switch (e.fn) {
      case "crypto.randomUUID":
        code.call(cr.randomUuidFn());
        return true;
      case "crypto.randomBytes":
        size();
        code.call(cr.randomBytesFn());
        return true;
      case "crypto.randomBytesToString":
        size();
        this.walkExpr(e.args[1]!);
        code.call(cr.randomStringFn());
        return true;
      case "crypto.hashDigestStr":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.bytesB.fromStrHelper("utf8"));
        withLen();
        this.walkExpr(e.args[2]!);
        code.call(cr.hashDigestFn());
        return true;
      case "crypto.hashDigestBytes":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        withLen();
        this.walkExpr(e.args[2]!);
        code.call(cr.hashDigestFn());
        return true;
      case "crypto.x509Fingerprint":
      case "crypto.x509FingerprintStr":
      case "crypto.x509ValidFrom":
      case "crypto.x509ValidFromStr":
      case "crypto.x509ValidTo":
      case "crypto.x509ValidToStr": {
        this.walkExpr(e.args[0]!);
        if (e.fn.endsWith("Str")) code.call(this.bytesB.fromStrHelper("utf8"));
        const which = e.fn.replace(/Str$/, "");
        code.call(which === "crypto.x509Fingerprint" ? cr.fingerprintFn() : cr.validityFn(which === "crypto.x509ValidTo"));
        const R = this.acquireScratch(this.strRef);
        code.localTee(R);
        code.refIsNull();
        this.openIf();
        this.emitX509Error();
        this.close();
        code.localGet(R);
        this.releaseScratch(this.strRef, R);
        return true;
      }
      default:
        return false;
    }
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

  /** node:zlib's two keys (zlib.ts): deflateSync at Node's default level
   * (-1, i.e. 6) and inflateSync, whose failure is Node's plain Error with
   * zlib's message and code (SEMANTICS.md S101: no errno), then the
   * unwind. */
  emitZlibLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (e.fn !== "zlib.deflateSync" && e.fn !== "zlib.inflateSync") return false;
    const code = this.fn.code;
    const z = this.zlib;
    this.walkExpr(e.args[0]!);
    if (e.fn === "zlib.deflateSync") {
      code.i32Const(-1);
      code.call(z.deflateSyncFn());
      return true;
    }
    code.call(z.inflateSyncFn());
    const R = this.acquireScratch(this.bytesB.bytesRef());
    code.localTee(R);
    code.refIsNull();
    this.openIf();
    {
      const E = this.acquireScratch(I32);
      code.globalGet(z.errGlobal());
      code.localSet(E);
      for (const [id, message, errCode] of ZLIB_ERRORS) {
        code.localGet(E);
        code.i32Const(id);
        code.i32Eq();
        this.openIf();
        this.emitSetCellErrorLit("%Error", "Error", message, errCode);
        this.emitUnwind();
        this.close();
      }
      this.releaseScratch(I32, E);
      code.unreachable();
    }
    this.close();
    code.localGet(R);
    this.releaseScratch(this.bytesB.bytesRef(), R);
    return true;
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

  exitAdapterFor(cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const key = `${user.clos}:${cbType.params.map((p) => (p.kind === "union" ? p.unionId : p.kind)).join(",")}`;
    const hit = this.exitAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const fixed = this.closPairFor([I32, F64, I32], []);
    const env = this.mb.subStructType(
      `cpaExitEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    // Each parameter: the union value builder, resolved BEFORE the body.
    const params: { unionVal: ValType; emptyTag: number; valueTag: number; armSt: number; isSignal: boolean }[] = [];
    for (const [i, p] of cbType.params.entries()) {
      if (p.kind !== "union") return null;
      const def = this.unionDef(p.unionId);
      const isSignal = i === 1;
      const emptyTag = def.arms.findIndex((a) => a.kind === "nullT");
      const valueTag = def.arms.findIndex((a) => a.kind === (isSignal ? "string" : "f64"));
      const armSt = this.unionArmStruct(p.unionId, valueTag, loc);
      const unionVal = this.mapType(p, loc);
      if (emptyTag < 0 || valueTag < 0 || armSt === null || unionVal === null) return null;
      params.push({ unionVal, emptyTag, valueTag, armSt, isSignal });
    }
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.exitAdapter.${this.exitAdapterFns.size}`);
    const made = { fn, env };
    this.exitAdapterFns.set(key, made);
    const c = new Code();
    const HAS = 1;
    const CODE = 2;
    const SIG = 3;
    const U = 4;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    for (const p of params) {
      c.localGet(p.isSignal ? SIG : HAS);
      c.ifResult(p.unionVal);
      c.i32Const(p.valueTag);
      if (p.isSignal) {
        c.localGet(SIG);
        c.call(this.cp.signalNameHelper());
      } else {
        c.localGet(CODE);
      }
      c.structNew(p.armSt);
      c.else_();
      c.globalGet(this.unions.unitGlobal(p.emptyTag));
      c.end();
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  }

  /** INC-28 U2: the error-listener ADAPTER for a user callback of type
   * `cbType` (no parameter, or the %Error one — validate.ts's shapes): a
   * function of the fixed error-listener closure type whose environment
   * holds the user's closure. Interned per callback type. */
  readonly errorAdapterFns = new Map<string, { fn: number; env: number }>();

  errorAdapterFor(cbType: IrType & { kind: "func" }, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const key = `${user.clos}:${cbType.params.length}`;
    const hit = this.errorAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const fixed = this.closPairFor([errRef], []);
    let paramVal: ValType | null = null;
    if (cbType.params.length === 1) {
      paramVal = this.mapType(cbType.params[0]!, loc);
      if (paramVal === null) return null;
    }
    const env = this.mb.subStructType(
      `cpaErrorEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.errorAdapter.${this.errorAdapterFns.size}`);
    const made = { fn, env };
    this.errorAdapterFns.set(key, made);
    const c = new Code();
    const ERR = 1;
    const U = 2;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (paramVal !== null) {
      c.localGet(ERR);
      if (paramVal.kind === "ref" && paramVal.typeIndex !== this.exc().errT) c.refCast(paramVal.typeIndex);
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  }

  /** INC-28 U3: the stream-listener ADAPTER for a user callback of type
   * `cbType` — a function of the fixed 'data' closure type (the chunk) or
   * the void closure type ('end') whose environment holds the user's
   * closure. A 'data' callback takes nothing, the Buffer, or a
   * Buffer-armed union (the chunk is wrapped at its bytes arm — the
   * stream never emits a string here: setEncoding has no lowering).
   * Interned per callback type. */
  readonly streamAdapterFns = new Map<string, { fn: number; env: number }>();

  streamAdapterFor(cbType: IrType & { kind: "func" }, data: boolean, loc: SrcLoc | undefined): { fn: number; env: number } | null {
    const user = this.closSigFor(cbType, loc);
    if (user === null) return null;
    const p = cbType.params[0];
    const key = `${data ? "d" : "e"}:${user.clos}:${p === undefined ? "-" : p.kind === "union" ? `u${p.unionId}` : p.kind}`;
    const hit = this.streamAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const bytesRef = this.bytesB.bytesRef();
    const fixed = data ? this.closPairFor([bytesRef], []) : this.closPairFor([], []);
    let wrap: { unionVal: ValType; tag: number; armSt: number } | null = null;
    if (p !== undefined) {
      if (!data) return null;
      if (p.kind === "union") {
        const def = this.unionDef(p.unionId);
        const tag = def.arms.findIndex((a) => a.kind === "bytes" && a.elem === "u8");
        const armSt = tag < 0 ? null : this.unionArmStruct(p.unionId, tag, loc);
        const unionVal = this.mapType(p, loc);
        if (armSt === null || unionVal === null) {
          this.refuse("libCall:stream.onData:unexpected-callback-shape", loc);
          return null;
        }
        wrap = { unionVal, tag, armSt };
      } else if (!(p.kind === "bytes" && p.elem === "u8")) {
        this.refuse("libCall:stream.onData:unexpected-callback-shape", loc);
        return null;
      }
    }
    const env = this.mb.subStructType(
      `cpaStreamEnv:${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: fixed.fn }, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: user.clos }, mutable: false },
      ],
      fixed.clos,
    );
    const fn = this.mb.declareFunc(fixed.fn, `%w.cpa.streamAdapter.${this.streamAdapterFns.size}`);
    const made = { fn, env };
    this.streamAdapterFns.set(key, made);
    const c = new Code();
    const CHUNK = 1;
    const U = data ? 2 : 1;
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(U);
    c.localGet(U);
    if (p !== undefined) {
      if (wrap !== null) {
        c.i32Const(wrap.tag);
        c.localGet(CHUNK);
        c.structNew(wrap.armSt);
      } else {
        c.localGet(CHUNK);
      }
    }
    c.localGet(U);
    c.structGet(user.clos, 0);
    c.callRef(user.fn);
    this.mb.setBody(fn, [{ kind: "ref", nullable: true, typeIndex: user.clos }], c.bytes());
    return made;
  }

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

  /** GH #300: the view in dyn local `d` (already known to be a view) to
   * whether it views an instance of `className`, subclasses included —
   * leaves an i32. The instance's RUN-TIME class decides, never its struct
   * type: `ref.test` answers for the canonicalized layout, so an instance
   * of another class with the same fields (or a record view of that
   * shape) would pass for this one (classes.ts's header). A hierarchy
   * class reads the instance's vt interval, the N2 checked-downcast test
   * (union-classes.ts emitInInterval) — the struct test in front of it
   * only makes the vt read legal, since every struct that passes is a
   * hierarchy struct of this layout and carries a vt. A standalone class
   * has no vt, but exactly one run-time class, whose views only its own
   * factory makes, under its own type key (class-views.ts): the view's
   * signature decides. False with the refusal recorded when the class has
   * no emitted shape. */
  emitViewOfClassTest(code: Code, d: number, className: string, loc: SrcLoc | undefined): boolean {
    const info = this.classInfo(className, loc);
    if (info === null) return false;
    if (!info.meta.hierarchy) {
      this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
      code.i32Const(this.viewSigId(typeKey({ kind: "object", className })));
      code.i32Eq();
      return true;
    }
    this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
    code.refTest(info.struct);
    this.openIfResult(I32);
    const pre = this.acquireScratch(I32);
    this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
    code.refCast(info.struct);
    emitInInterval(code, this.classes.ci(), info, info, pre);
    this.releaseScratch(I32, pre);
    code.else_();
    code.i32Const(0);
    this.close();
    return true;
  }

  /** Unit H: a view's static type key, interned (jsUnview's check). */
  viewSigId(key: string): number {
    const hit = this.viewSigIds.get(key);
    if (hit !== undefined) return hit;
    const id = this.viewSigIds.size;
    this.viewSigIds.set(key, id);
    return id;
  }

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

  /** INC-26 P1's own use of `caughtToDyn`'s exact kind-dispatch (case
   * "caughtToDyn" above) — a promise's rejection payload rides the SAME
   * (kind, f64, ref, pre) encoding a caught exception snapshot does
   * (promises.ts's own header comment: "the payload rides a (kind, f64,
   * ref) triple with the EXCEPTION CELL's encoding"), so boxing it into a
   * dyn value for `process.on('unhandledRejection', (reason, promise) =>
   * ...)` is the identical walk over PROM_KIND/PROM_F64/PROM_REF/PROM_PRE
   * instead of caughtT's fields 0/1/2/3. Leaves a dyn value on the stack.
   * `p` is a local already holding the rejected promise; `k` is a
   * CALLER-SUPPLIED i32 scratch local index — NOT `acquireScratch` (the
   * SAME "own Code buffer, own local numbering" hazard `mtResumeHelper`'s
   * own comment documents: this method is called while building a
   * hand-built standalone function via its own `new Code()`, never while
   * `this.fn` is the function actually being walked, so touching the
   * scratch pool here would silently corrupt whatever function IS
   * current). */
  boxPromiseReasonToDyn(c: Code, p: number, k: number): void {
    const dynRef = this.dyn.dynRef();
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_KIND);
    c.localSet(k);
    const kindIs = (tag: number): void => {
      c.localGet(k);
      c.i32Const(tag);
      c.i32Eq();
    };
    kindIs(EXC_F64);
    c.ifResult(dynRef);
    this.dyn.boxNum(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_F64);
    });
    c.else_();
    kindIs(EXC_BOOL);
    c.ifResult(dynRef);
    this.dyn.boxBool(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_F64);
      x.f64Const(0);
      x.f64Ne();
    });
    c.else_();
    kindIs(EXC_STR);
    c.ifResult(dynRef);
    this.dyn.boxStr(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_REF);
      emitFlatCast(x, this.strType);
    });
    c.else_();
    c.localGet(k);
    c.i32Const(EXC_OBJ);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_PRE);
    this.emitErrIntervalTest(c);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(dynRef);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refCast(this.exc().errT);
    c.call(this.dyn.fromError());
    c.else_();
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refTest(this.dyn.dynT());
    c.ifResult(dynRef);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refCast(this.dyn.dynT());
    c.else_();
    // Records, arrays, closures, unions and non-error classes are
    // type-erased in the promise payload too (the SAME S022 approximation
    // caughtToDyn falls back to) — the empty object.
    this.dyn.boxObj(c, (x) => this.dyn.pushNewObj(x, false));
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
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

  /** Statically flat: a string expression whose walkExprValue already
   * leaves a flat `$chars` (FLAT_STRING_EXPRS) — except, with slice views
   * live, a view producer, whose VALUE may be a view. */
  isFlatStringExpr(e: WExpr): boolean {
    if (!FLAT_STRING_EXPRS.has(e.kind)) return false;
    return !(this.strViewsLive && e.kind === "strIntrinsic" && VIEW_PRODUCER_METHODS.has(e.method));
  }

  /** A window reader's string operand (strings unit S3): "flat" when it
   * left a flat `$chars` (an eager binding's shadow, a statically flat
   * expression — the reader's flat helper takes it, no test), "value"
   * when it left the str VALUE (`(ref null eq)`: maybe a view, read in
   * place by the reader's window helper). Without views: always flat. */
  walkWindowOperand(e: WExpr): "flat" | "value" | "window" {
    const w = this.windowShadowOf(e);
    if (w !== undefined) {
      // A window shadow: the held (base, off, len) — no shape test, no
      // copy; an unfilled one (a rope was written) is filled first.
      this.emitWindowEnsure(e as WExpr & { kind: "varRef" }, w);
      this.fn.code.localGet(w.b);
      this.fn.code.localGet(w.off);
      this.fn.code.localGet(w.len);
      return "window";
    }
    if (this.windowOperandFlat(e)) {
      this.walkExpr(e);
      return "flat";
    }
    this.walkValue(e);
    return "value";
  }

  /** A window shadow about to be read: refilled from the binding's value
   * when a write left it unfilled (B null: a rope or a null was stored —
   * the rope is flattened here, once, and cached in the node; a null
   * stays null and the W reader traps on it). TSINTER_WASM_FLAT_CHECK=1
   * re-derives the window from the value and traps unless the two spell
   * the same code units. */
  emitWindowEnsure(e: WExpr & { kind: "varRef" }, w: { b: number; off: number; len: number }): void {
    const code = this.fn.code;
    const slot = this.localIndex(e.localId);
    code.localGet(w.b);
    code.refIsNull();
    code.ifVoid();
    this.slices.emitWindow(code, slot, w.b, w.off, w.len, true);
    code.end();
    if (FLAT_CHECK) this.emitWindowCheck(slot, w);
  }

  /** FLAT_CHECK for a window shadow: the value's window re-derived into
   * scratch must have the shadow's length and units (by content: a
   * view materialised since the write re-points at an equal copy). */
  emitWindowCheck(slot: number, w: { b: number; off: number; len: number }): void {
    const code = this.fn.code;
    const b2 = this.acquireScratch(this.strRef);
    const off2 = this.acquireScratch(I32);
    const len2 = this.acquireScratch(I32);
    const i = this.acquireScratch(I32);
    this.slices.emitWindow(code, slot, b2, off2, len2, true);
    code.localGet(len2);
    code.localGet(w.len);
    code.i32Ne();
    code.ifVoid();
    code.unreachable();
    code.end();
    // The same base and offset is the common answer (O(1)); only a view
    // materialised since the write (re-pointed at its copy) compares units.
    code.localGet(b2);
    code.refIsNull();
    code.i32Eqz();
    code.localGet(b2);
    code.localGet(w.b);
    code.refEq();
    code.localGet(off2);
    code.localGet(w.off);
    code.i32Eq();
    code.i32And();
    code.i32Eqz();
    code.i32And();
    code.ifVoid();
    code.i32Const(0);
    code.localSet(i);
    code.block();
    code.loop();
    code.localGet(i);
    code.localGet(len2);
    code.i32GeS();
    code.brIf(1);
    code.localGet(b2);
    code.localGet(off2);
    code.localGet(i);
    code.i32Add();
    code.arrayGetU(this.strType);
    code.localGet(w.b);
    code.localGet(w.off);
    code.localGet(i);
    code.i32Add();
    code.arrayGetU(this.strType);
    code.i32Ne();
    code.ifVoid();
    code.unreachable();
    code.end();
    code.localGet(i);
    code.i32Const(1);
    code.i32Add();
    code.localSet(i);
    code.br(0);
    code.end();
    code.end();
    code.end();
    this.releaseScratch(I32, i);
    this.releaseScratch(I32, len2);
    this.releaseScratch(I32, off2);
    this.releaseScratch(this.strRef, b2);
  }

  /** A bare local read with a window shadow (strings unit S3). */
  windowShadowOf(e: WExpr): { b: number; off: number; len: number } | undefined {
    if (!this.strViewsLive || e.kind !== "varRef" || this.globalById.has(e.localId)) return undefined;
    return this.fn.winShadow.get(e.localId);
  }

  /** walkWindowOperand's choice, without walking (false for a window
   * shadow too: callers test windowShadowOf first). */
  windowOperandFlat(e: WExpr): boolean {
    if (!this.strViewsLive) return true;
    if (this.windowShadowOf(e) !== undefined) return false;
    if (e.kind === "varRef" && this.bindingShadow(e.localId, e.loc) !== undefined && this.bindingEager(e.localId)) return true;
    return this.isFlatStringExpr(e) || e.kind === "strConcat";
  }

  /** slice / substring / trim* with views live: `asView` (value
   * position) builds a str value — a view at 13 units or more — else the
   * flat span; the receiver is read as a window either way (slices.ts). */
  emitSliceOp(e: WExpr & { kind: "strIntrinsic" }, asView: boolean): void {
    const code = this.fn.code;
    const m = e.method;
    const kind: SliceOpKind = m === "slice" ? "slice" : m === "substring" ? "substring" : m === "trim" ? "trim:both" : m === "trimStart" ? "trim:start" : "trim:end";
    // A window shadow's held window, else the receiver's value (any
    // shape: the V helper extracts the window).
    const form: WinForm = this.walkWindowOperand(e.receiver) === "window" ? "W" : "V";
    if (kind === "slice" || kind === "substring") {
      const a0 = e.args[0];
      if (a0 !== undefined) this.walkExpr(a0);
      else code.f64Const(0);
      const a1 = e.args[1];
      if (a1 !== undefined) this.walkExpr(a1);
      else code.f64Const(Number.POSITIVE_INFINITY);
    }
    code.call(this.slices.op(kind, asView, form));
  }

  /** A code-unit read of a string binding through its flat shadow (a
   * local's slot, a global's shadow global): the cached flat form, or —
   * the first read since a write — flatten the binding's value and cache
   * it. False when the binding has no shadow (a boxed local), leaving the
   * plain read + flatten. */
  readFlatShadow(localId: string, loc: SrcLoc): boolean {
    const code = this.fn.code;
    const global = this.globalById.get(localId);
    if (global !== undefined) {
      const index = this.globalIndex(global, loc);
      const gshadow = this.globalFlatShadow.get(global.id);
      if (gshadow === undefined) return false;
      if (this.globalEagerFlat().has(global.id)) {
        if (FLAT_CHECK) this.emitFlatCheck(gshadow, index, true);
        code.globalGet(gshadow);
        return true;
      }
      code.globalGet(gshadow);
      code.refIsNull();
      code.ifVoid();
      code.globalGet(index);
      this.emitFlat();
      code.globalSet(gshadow);
      code.end();
      code.globalGet(gshadow);
      return true;
    }
    const shadow = this.fn.flatShadow.get(localId);
    if (shadow === undefined) return false;
    if (this.fn.eagerFlat.has(localId)) {
      if (FLAT_CHECK) this.emitFlatCheck(shadow, this.localIndex(localId), false);
      code.localGet(shadow);
      return true;
    }
    code.localGet(shadow);
    code.refIsNull();
    code.ifResult(this.strRef);
    code.localGet(this.localIndex(localId));
    this.emitFlat();
    code.localTee(shadow);
    code.else_();
    code.localGet(shadow);
    code.end();
    return true;
  }

  /** FLAT_CHECK: trap unless an eager shadow equals the binding's value,
   * flattened now (identity today: flat strings flatten to themselves). */
  emitFlatCheck(shadow: number, slot: number, global: boolean): void {
    const code = this.fn.code;
    if (global) {
      code.globalGet(shadow);
      code.globalGet(slot);
    } else {
      code.localGet(shadow);
      code.localGet(slot);
    }
    this.emitFlat();
    code.refEq();
    code.i32Eqz();
    code.ifVoid();
    code.unreachable();
    code.end();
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

  /** `new RegExp(p, f)` over strings known only at run time: call
   * %w.rec.compile and, on a null result, throw what it left — V8's
   * SyntaxError — or end the program at the named fence (SEMANTICS.md
   * S102, GH #86). Leaves the (non-null) %w.re.Regex on the stack. */
  emitRuntimeRegexNew(pushPattern: () => void, pushFlags: () => void): void {
    const code = this.fn.code;
    const rc = this.regexCompiler;
    const reRef: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
    const r = this.acquireScratch(reRef);
    pushPattern();
    pushFlags();
    code.call(rc.compileFn());
    code.localTee(r);
    code.refIsNull();
    this.openIf();
    code.call(rc.errKindFn());
    code.i32Const(1);
    code.i32Eq();
    this.openIf();
    this.emitSetCellError(code, "%SyntaxError", "SyntaxError", (c) => c.call(rc.errMessageFn()), null);
    code.else_();
    // GH #86: S102's named fence ends the program — `<message> [<key>]`.
    this.emitFenceFatal(code, (c) => {
      c.call(rc.errMessageFn());
      this.pushStrLitInto(c, " [");
      c.call(this.concatHelper());
      c.call(rc.errCodeFn());
      c.call(this.concatHelper());
      this.pushStrLitInto(c, "]");
      c.call(this.concatHelper());
    }, "");
    this.close();
    this.emitUnwind();
    this.close();
    code.localGet(r);
    this.releaseScratch(reRef, r);
  }

  getSubstitutionField: number | null = null;

  /** GetSubstitution (ECMA-262 21.2.5.11), transcribed directly from
   * quickjs.c's own js_string___GetSubstitution (packages/runtime/
   * vendor/quickjs-ng/quickjs.c:46945-47051) — not reconstructed from
   * spec prose. Scans `template` for `$`-rules, pushing each literal
   * span or substituted piece onto a growable string[] (this.vecs' own
   * newLen/pushOne, the SAME infra split()'s own case already uses),
   * then join("")s them into one result. matchStart/matchEnd/
   * captureOut/captureCount/groupNames all come from ONE already-
   * completed exec() call — this function only READS them, never
   * calls exec() itself, so it is shared by both replace's per-match
   * loop and any other future caller with a completed match in hand.
   *
   * $<name> RESOLUTION, the one rule the C reference's flat captures-
   * array signature hides: a genuine ES2025 duplicate-named-group
   * pattern (`(?<n>x)|(?<n>y)`, exercised by 2609's own "14px 9em"
   * case) can have TWO capture indices sharing one name; Node's own
   * `groups` object resolves to whichever one PARTICIPATED (measured
   * directly against live Node: "14px 9em".replace(/(?<n>\d+)px|(?<n>
   * \d+)em/g, "[$<n>]") -> "[14] [9]", never blank) — the SAME "find
   * the SET candidate among n possible indices" search P1's own
   * backRefCompare already uses for \k<name> (its own doc comment),
   * mirrored here for $<name>. An UNDECLARED name (no groupNames entry
   * matches at all) substitutes EMPTY, not literal — measured directly
   * too ("a".replace(/(?<x>a)/, "[$<x>][$<nope>]") -> "[a][]"): the
   * pattern HAS named groups (so $< is not a blanket literal), the
   * name just isn't a key on the `groups` object, and JS property
   * lookup answers `undefined` -> empty, same as a real nonparticipating
   * group. Literal fallback for `$<...>` is ONLY for a pattern with NO
   * named groups at all (groupNames itself null) or an UNTERMINATED
   * $<name (no closing >) — never for a merely-unknown name. */
  /** Throws Node's TypeError (catchable) when the regex in `reLocal` is
   * not global — replaceAll's and matchAll's own check (board #301). */
  emitRegexGlobalTypeError(reLocal: number, message: string): void {
    const code = this.fn.code;
    code.localGet(reLocal);
    code.call(this.regexState.flags());
    code.i32Const(LRE_FLAG_GLOBAL);
    code.i32And();
    code.i32Eqz();
    this.openIf();
    this.emitSetCellErrorLit("%TypeError", "TypeError", message, null);
    this.emitUnwind();
    this.close();
  }

  /** Unit F1: foldRegexArg, plus `.source` / `.flags` of a regex literal
   * or of a const global holding one (the boundary's `new RegExp(re.source,
   * re.flags)` synthesis) — `.flags` in the canonical order the static
   * value reports. */
  foldRegexArgOrIntrinsic(expr: WExpr): { ok: true; value: string } | { ok: false } {
    if (expr.kind === "regexIntrinsic" && (expr.method === "source" || expr.method === "flags") && expr.args.length === 0) {
      let r: WExpr = expr.receiver;
      if (r.kind === "varRef" && r.localId.startsWith("%g.")) {
        const global = this.globalById.get(r.localId);
        if (global === undefined || global.mutable !== false) return { ok: false };
        if (!this.fn.fn.name.startsWith("%init.")) return { ok: false };
        const resolved = this.resolveGlobalInit(r.localId);
        if (resolved === null || resolved.fnName !== this.fn.fn.name || !(resolved.stmtIndex < this.fn.topStmtIndex)) return { ok: false };
        r = resolved.init;
      }
      if (r.kind !== "regexLit") return { ok: false };
      if (expr.method === "source") return { ok: true, value: r.pattern };
      return { ok: true, value: "dgimsuy".split("").filter((ch) => r.kind === "regexLit" && r.flags.includes(ch)).join("") };
    }
    return this.foldRegexArg(expr);
  }

  dynRegexTestFn: number | null = null;

  /** Unit F1: `%w.dyn.regexTest(eqref re, str s) -> i32` — one match of the
   * compiled regex from index 0, the static `.test` body (regexIntrinsic)
   * over a value whose receiver is the island RegExp's payload. The
   * global/sticky forms never reach it (dyn.ts fences them first). */
  /** %w.dyn.regexTest(re, s) -> i32: RegExp.prototype.test on an island
   * RegExp — the typed `re.test(s)` exactly (RegExpBuiltinExec: a global
   * or sticky regex reads and moves the value's own lastIndex). */
  dynRegexTestHelper(): number {
    if (this.dynRegexTestFn !== null) return this.dynRegexTestFn;
    const regexRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
    const idx = this.mb.declareFunc(this.mb.funcType([regexRefT, this.strRef], [I32]), "%w.dyn.regexTest");
    this.dynRegexTestFn = idx;
    const rs = this.regexState;
    const c = new Code();
    c.localGet(0);
    c.localGet(1);
    c.localGet(0);
    c.call(rs.capNew());
    c.call(rs.bexec());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** THE CONSTANT-FOLDER (design §7.6, ruled in; the varRef arm CORRECTED
   * by design-regex-v6-errata-1.txt item 3) — a CONSERVATIVE compile-time
   * resolver for regex.new's own pattern/flags arguments. Handles exactly
   * four shapes: strLit (trivially foldable already), strConcat
   * (recursive, both sides), varRef to a GLOBAL that is BOTH (a)
   * IrGlobal.mutable === false — never a local, never a parameter, never
   * a mutable global; 2448's own fn-param pattern is the canonical
   * witness for why locals/params never fold — AND (b) whose single
   * assign and this FOLD SITE are BOTH in the SAME module-init ("%init.")
   * function, with the assign PRECEDING the site in top-level statement
   * order, and libCall regexp.escape over an already-folded argument
   * (calls escapeRegExpText at FOLD TIME — the SAME algorithm the general
   * runtime regexp.escape libCall case emits as wasm code, not a second
   * algorithm, per §7.6's own requirement). Anything else — a genuinely
   * dynamic expression, a local, a mutable global, a fold site inside an
   * ordinary function body (errata item 3: proving order there needs a
   * call graph, which this design does not build), a global whose assign
   * is in a DIFFERENT module-init function, an unresolvable global, a
   * cycle, or a fold chain past the depth cap — returns {ok:false}: the
   * caller refuses BY NAME (dynamic-pattern / dynamic-flags), never
   * guesses.
   *
   * WHY (a) ALONE IS UNSOUND (errata item 3's own witness, measured):
   *   function early(): boolean { return new RegExp(pat).test("abc"); }
   *   const r = early();
   *   const pat = "b";
   * `pat` is mutable===false with exactly one assign, and is READ before
   * that assign runs — Node throws `ReferenceError: Cannot access 'pat'
   * before initialization` (TDZ). mutable===false proves "assigned AT
   * MOST once," never "assigned BEFORE THIS USE" — a folder gated on (a)
   * alone would resolve `pat`→"b" and construct a WORKING regex, a
   * silent wrong answer where the language specifies a throw. Condition
   * (b) is what rules this out: `early`'s own regex.new site is inside a
   * FUNCTION BODY, not module-init, so it refuses on (b) regardless of
   * (a) — and even a same-shaped TDZ case written directly at module
   * scope would refuse on (b)'s ordering half (the assign's own statement
   * index would not precede the site's).
   *
   * TERMINATION: `visited` is a set of global ids already entered on THIS
   * fold chain — re-entering one (a cyclic const chain, which cannot
   * happen from valid TS but must not be trusted blindly) refuses rather
   * than looping. `FOLD_DEPTH_CAP` bounds the chain length independently
   * (a belt-and-braces cap; a real program's own const chain, per 2284's
   * own two-level `head`-over-`label` shape, is a handful deep at most). */
  foldRegexArg(expr: WExpr, visited: ReadonlySet<string> = new Set()): { ok: true; value: string } | { ok: false } {
    switch (expr.kind) {
      case "strLit":
        return { ok: true, value: expr.value };
      case "strConcat": {
        const left = this.foldRegexArg(expr.left, visited);
        if (!left.ok) return { ok: false };
        const right = this.foldRegexArg(expr.right, visited);
        if (!right.ok) return { ok: false };
        return { ok: true, value: left.value + right.value };
      }
      case "varRef": {
        const id = expr.localId;
        // Globals live in the "%g." namespace (IrGlobal's own doc,
        // emitter.ts's own globalById construction) — anything else is a
        // local or a parameter, which is NEVER provably immutable at
        // this level (2448's own fn-param pattern is exactly this shape
        // and must refuse, not fold).
        if (!id.startsWith("%g.")) return { ok: false };
        const global = this.globalById.get(id);
        if (global === undefined || global.mutable !== false) return { ok: false };
        if (visited.has(id) || visited.size >= FOLD_DEPTH_CAP) return { ok: false };
        // errata item 3's ORDERING condition — this fold SITE must
        // itself be inside a module-init function (a fold site inside an
        // ordinary function body has no call-graph-free way to prove
        // ordering, so it refuses unconditionally here, before even
        // looking up the global).
        if (!this.fn.fn.name.startsWith("%init.")) return { ok: false };
        const resolved = this.resolveGlobalInit(id);
        if (resolved === null) return { ok: false };
        // Both halves of (b): SAME module-init function, and the
        // assign's own top-level statement index strictly precedes the
        // fold site's current one (this.fn.topStmtIndex — tracked ONLY
        // around the top-level walkBody(fn.body) call, never by the
        // generic nested-block walkBody helper).
        if (resolved.fnName !== this.fn.fn.name) return { ok: false };
        if (!(resolved.stmtIndex < this.fn.topStmtIndex)) return { ok: false };
        const nextVisited = new Set(visited);
        nextVisited.add(id);
        return this.foldRegexArg(resolved.init, nextVisited);
      }
      case "libCall": {
        if (expr.fn !== "regexp.escape") return { ok: false };
        const arg = this.foldRegexArg(expr.args[0]!, visited);
        if (!arg.ok) return { ok: false };
        return { ok: true, value: escapeRegExpText(arg.value) };
      }
      default:
        return { ok: false };
    }
  }

  /** The global's own initializing expression, its CONTAINING function's
   * name, and its TOP-LEVEL statement index within that function's body
   * — or null if none is found. Globals carry NO `init` field on
   * IrGlobal itself (checked directly — source/flags/bytecode/
   * captureCount/groupNames is %w.re.Regex's own struct, a different
   * thing entirely; IrGlobal is id/name/type/mutable only) — the actual
   * write is an ordinary `assign` or (non-boxed) `varDecl` statement
   * living inside whichever function's own body runs it (storeVar's own
   * doc comment: "Globals live in the '%g.' namespace... get their wasm
   * slot lazily, right here at first use"). Scanned at TOP LEVEL of
   * every function's own body only — a global initializer has never been
   * observed nested inside a conditional in any claim this pass measured
   * against; if a future program needs one, this returns null (refuse),
   * never a wrong guess. The fnName/stmtIndex pair is errata item 3's own
   * ORDERING evidence — foldRegexArg's varRef arm is the only caller,
   * and it is the one that turns "found" into "found AND provably
   * initialized before this use." */
  resolveGlobalInit(globalId: string): { init: WExpr; fnName: string; stmtIndex: number } | null {
    for (const fn of this.mod.functions) {
      for (let i = 0; i < fn.body.length; i++) {
        const s = fn.body[i]!;
        if (s.kind === "varDecl" && s.localId === globalId) {
          if (s.init === null) return null;
          return { init: s.init, fnName: fn.name, stmtIndex: i };
        }
        if (s.kind === "assign" && s.localId === globalId) return { init: s.value, fnName: fn.name, stmtIndex: i };
      }
    }
    return null;
  }

  /** Builds one honest match-slice row — [wholeMatch, cap1, cap2, ...],
   * nonparticipating captures Node's undefined under undefSlots ("" in
   * hand-built IR without it — S064's c/llvm reading) — shared by match's own
   * array arm and matchAll/matchAllInto's per-iteration rows: the same
   * shape from three call sites (regexIntrinsic:match, :matchAll,
   * :matchAllInto). Unlike split's own capture splice (scoped to LITERAL
   * receivers, so captureCount is compile-time known and the splice
   * unrolls as a TS-level `for`), match/matchAll/matchAllInto work over
   * ARBITRARY regex expressions — captureCount is a RUNTIME read (the
   * regex struct's own field) — so the capture half here is a REAL wasm
   * loop over captureCountLocal, mirroring getSubstitutionHelper's own
   * runtime-count iteration rather than split's unrolled one. Leaves the
   * built row (a rowVecInfo-typed vecRef) on the stack. */
  emitMatchRow(
    code: Code,
    rowVecInfo: VecInfo,
    strRefT: ValType,
    subjLocal: number,
    capLocal: number,
    captureCountLocal: number,
    matchStartLocal: number,
    matchEndLocal: number,
  ): void {
    const rowRefT = this.vecs.vecRef(rowVecInfo);
    const rowLocal = this.acquireScratch(rowRefT);
    code.f64Const(0);
    code.call(this.vecs.newLen(rowVecInfo));
    code.localSet(rowLocal);

    // Row element 0: the whole match slice.
    code.localGet(rowLocal);
    code.localGet(subjLocal);
    code.localGet(matchStartLocal);
    code.f64ConvertI32S();
    code.localGet(matchEndLocal);
    code.f64ConvertI32S();
    code.call(this.strs.slice());
    code.call(this.vecs.pushOne(rowVecInfo));

    // gi = 1; while (gi < captureCountLocal) { push cap[gi]; gi += 1 }
    const giLocal = this.acquireScratch(I32);
    code.i32Const(1);
    code.localSet(giLocal);
    code.block();
    code.loop();
    {
      code.localGet(giLocal);
      code.localGet(captureCountLocal);
      code.i32GeS();
      code.brIf(1);

      code.localGet(rowLocal);
      const startLocal = this.acquireScratch(I32);
      code.localGet(capLocal);
      code.localGet(giLocal);
      code.i32Const(2);
      code.i32Mul();
      code.arrayGet(this.regexInterp.capType);
      code.localSet(startLocal);
      code.localGet(startLocal);
      code.i32Const(-1);
      code.i32Eq();
      code.ifResult(strRefT);
      // Unit U: Node's undefined (the null string slot) under undefSlots.
      if (this.undefSlots && strRefT.kind === "ref") code.refNull(strRefT.typeIndex);
      else this.pushStrLitInto(code, "");
      code.else_();
      code.localGet(subjLocal);
      code.localGet(startLocal);
      code.f64ConvertI32S();
      code.localGet(capLocal);
      code.localGet(giLocal);
      code.i32Const(2);
      code.i32Mul();
      code.i32Const(1);
      code.i32Add();
      code.arrayGet(this.regexInterp.capType);
      code.f64ConvertI32S();
      code.call(this.strs.slice());
      code.end();
      code.call(this.vecs.pushOne(rowVecInfo));
      this.releaseScratch(I32, startLocal);

      code.localGet(giLocal);
      code.i32Const(1);
      code.i32Add();
      code.localSet(giLocal);
    }
    code.br(0);
    code.end(); // loop
    code.end(); // block
    this.releaseScratch(I32, giLocal);

    code.localGet(rowLocal);
    this.releaseScratch(rowRefT, rowLocal);
  }

  /** Resets every slot of the capture array in local `cap` to -1 —
   * newCaptureArray's own initial state — so one array can serve every
   * match of a drain loop (board #291). */
  emitCaptureReset(code: Code, cap: number): void {
    const iLocal = this.acquireScratch(I32);
    code.localGet(cap);
    code.arrayLen();
    code.localSet(iLocal);
    code.block();
    code.loop();
    code.localGet(iLocal);
    code.i32Eqz();
    code.brIf(1);
    code.localGet(iLocal);
    code.i32Const(1);
    code.i32Sub();
    code.localSet(iLocal);
    code.localGet(cap);
    code.localGet(iLocal);
    code.i32Const(-1);
    code.arraySet(this.regexInterp.capType);
    code.br(0);
    code.end();
    code.end();
    this.releaseScratch(I32, iLocal);
  }

  getSubstitutionHelper(): number {
    if (this.getSubstitutionField !== null) return this.getSubstitutionField;
    const strRefT = this.strRef;
    const capRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regexInterp.capType };
    const gnRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.strArrType };
    const vecInfo = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    const vecRefT = this.vecs.vecRef(vecInfo);
    const idx = this.mb.declareFunc(
      this.mb.funcType([strRefT, I32, I32, capRefT, I32, gnRefT, strRefT], [strRefT]),
      "%w.re.getSubstitution",
    );
    this.getSubstitutionField = idx;
    const SUBJECT = 0;
    const MATCH_START = 1;
    const MATCH_END = 2;
    const CAPTURE_OUT = 3;
    const CAPTURE_COUNT = 4;
    const GROUP_NAMES = 5;
    const TEMPLATE = 6;
    const PIECES = 7;
    const LEN = 8;
    const I = 9;
    const J = 10;
    const CH = 11;
    const CONSUMED = 12;
    const K = 13;
    const C1 = 14;
    const K1 = 15;
    const GI = 16;
    const NAME_END = 17;
    const NAME_STR = 18;
    const START = 19; // capture start (both digit- and name-rule resolution); the matching end offset is read inline where needed, never stashed in its own local
    const c = new Code();

    c.localGet(TEMPLATE);
    c.arrayLen();
    c.localSet(LEN);
    // Board #291 fast path: a template with no '$' before its last
    // character has no rule to dispatch (a trailing lone '$' is literal —
    // the main loop's own stop condition below), so the substitution IS
    // the template: answer it without building and joining a pieces
    // vector once per match. Strings are immutable; sharing is unobservable.
    c.i32Const(0);
    c.localSet(J);
    c.block();
    c.loop();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localGet(LEN);
    c.i32GeS();
    c.ifVoid();
    c.localGet(TEMPLATE);
    c.return_();
    c.end();
    c.localGet(TEMPLATE);
    c.localGet(J);
    c.arrayGetU(this.strType);
    c.i32Const(0x24); // '$'
    c.i32Eq();
    c.brIf(1);
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();

    c.f64Const(0);
    c.call(this.vecs.newLen(vecInfo));
    c.localSet(PIECES);
    c.i32Const(0);
    c.localSet(I);

    // Main scan loop: find the next '$', handle its rule, repeat.
    c.block();
    c.loop();
    {
      // J = indexOf('$', I) — a raw char scan (the SAME shape as the
      // reference's own string_indexof_char, not a general substring
      // search: this is a single-character probe).
      c.localGet(I);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1); // J >= LEN: stop, not found
      c.localGet(TEMPLATE);
      c.localGet(J);
      c.arrayGetU(this.strType);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.brIf(1); // found
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end(); // inner loop
      c.end(); // inner block

      // Not found, OR '$' is the LAST character (nothing to dispatch
      // on): stop the main loop — the trailing literal flush after it
      // handles both cases identically (concat(rp, i, rp.len)).
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localGet(LEN);
      c.i32GeS();
      c.i32Or();
      c.brIf(1);

      // Flush template[I, J) as a literal piece (may be empty — skip
      // the push when so, matching concat's own no-op on a zero span).
      c.localGet(J);
      c.localGet(I);
      c.i32GtS();
      c.ifVoid();
      c.localGet(PIECES);
      c.localGet(TEMPLATE);
      c.localGet(I);
      c.f64ConvertI32S();
      c.localGet(J);
      c.f64ConvertI32S();
      c.call(this.strs.slice());
      c.call(this.vecs.pushOne(vecInfo));
      c.end();

      // Read the rule character right after '$'; default CONSUMED is
      // past both '$' and this character — every rule below either
      // keeps that or extends it further.
      c.localGet(TEMPLATE);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(CH);
      c.localGet(J);
      c.i32Const(2);
      c.i32Add();
      c.localSet(CONSUMED);

      c.localGet(CH);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        this.pushStrLitInto(c, "$");
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x26); // '&'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.localGet(MATCH_START);
        c.f64ConvertI32S();
        c.localGet(MATCH_END);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x60); // '`'
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.f64Const(0);
        c.localGet(MATCH_START);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x27); // "'"
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(PIECES);
        c.localGet(SUBJECT);
        c.localGet(MATCH_END);
        c.f64ConvertI32S();
        c.localGet(SUBJECT);
        c.arrayLen();
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x30); // '0'
      c.i32GeU();
      c.localGet(CH);
      c.i32Const(0x3a); // '9'+1
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      {
        // Digit rule — one digit, with a validated two-digit lookahead.
        c.localGet(CH);
        c.i32Const(0x30);
        c.i32Sub();
        c.localSet(K);
        c.localGet(CONSUMED);
        c.localGet(LEN);
        c.i32LtS();
        c.ifVoid();
        c.localGet(TEMPLATE);
        c.localGet(CONSUMED);
        c.arrayGetU(this.strType);
        c.localSet(C1);
        c.localGet(C1);
        c.i32Const(0x30);
        c.i32GeU();
        c.localGet(C1);
        c.i32Const(0x3a);
        c.i32LtU();
        c.i32And();
        c.ifVoid();
        c.localGet(K);
        c.i32Const(10);
        c.i32Mul();
        c.localGet(C1);
        c.i32Const(0x30);
        c.i32Sub();
        c.i32Add();
        c.localSet(K1);
        c.localGet(K1);
        c.i32Const(1);
        c.i32GeS();
        c.localGet(K1);
        c.localGet(CAPTURE_COUNT);
        c.i32LtS();
        c.i32And();
        c.ifVoid();
        c.localGet(K1);
        c.localSet(K);
        c.localGet(CONSUMED);
        c.i32Const(1);
        c.i32Add();
        c.localSet(CONSUMED);
        c.end(); // k1 in-range
        c.end(); // c1 is a digit
        c.end(); // consumed < len

        c.localGet(K);
        c.i32Const(1);
        c.i32GeS();
        c.localGet(K);
        c.localGet(CAPTURE_COUNT);
        c.i32LtS();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(PIECES);
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.arrayGet(this.regexInterp.capType);
          c.localSet(START);
          c.localGet(START);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(SUBJECT);
          c.localGet(START);
          c.f64ConvertI32S();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.regexInterp.capType);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.end();
          c.call(this.vecs.pushOne(vecInfo));
        }
        c.else_();
        {
          // norep: out of range (or 0) — the '$' plus digit(s) literally.
          c.localGet(PIECES);
          c.localGet(TEMPLATE);
          c.localGet(J);
          c.f64ConvertI32S();
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.call(this.vecs.pushOne(vecInfo));
        }
        c.end();
        // Both the in-range and norep arms above consume exactly
        // through CONSUMED (the norep arm's own literal span ALSO ends
        // there — it only differs in what gets pushed, not how far the
        // scan advances).
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.else_();
      c.localGet(CH);
      c.i32Const(0x3c); // '<'
      c.i32Eq();
      c.localGet(GROUP_NAMES);
      c.refIsNull();
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      {
        // $<name> — find the closing '>' from CONSUMED (right after '<').
        c.localGet(CONSUMED);
        c.localSet(NAME_END);
        c.block();
        c.loop();
        c.localGet(NAME_END);
        c.localGet(LEN);
        c.i32GeS();
        c.brIf(1); // unterminated: NAME_END lands at LEN
        c.localGet(TEMPLATE);
        c.localGet(NAME_END);
        c.arrayGetU(this.strType);
        c.i32Const(0x3e); // '>'
        c.i32Eq();
        c.brIf(1); // found
        c.localGet(NAME_END);
        c.i32Const(1);
        c.i32Add();
        c.localSet(NAME_END);
        c.br(0);
        c.end();
        c.end();

        c.localGet(NAME_END);
        c.localGet(LEN);
        c.i32GeS();
        c.ifVoid();
        {
          // Unterminated $<name — norep: literal "$<".
          c.localGet(PIECES);
          c.localGet(TEMPLATE);
          c.localGet(J);
          c.f64ConvertI32S();
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.call(this.vecs.pushOne(vecInfo));
          c.localGet(CONSUMED);
          c.localSet(I);
        }
        c.else_();
        {
          c.localGet(TEMPLATE);
          c.localGet(CONSUMED);
          c.f64ConvertI32S();
          c.localGet(NAME_END);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.localSet(NAME_STR);
          // Scan groupNames (length CAPTURE_COUNT-1, entry k names
          // capture index k+1) for a match, preferring a PARTICIPATING
          // duplicate over a nonparticipating one — backRefCompare's
          // own "find the SET candidate" shape, mirrored per this
          // function's own doc comment.
          c.i32Const(-1);
          c.localSet(K); // -1: no matching name found at all
          c.i32Const(0);
          c.localSet(GI);
          c.block();
          c.loop();
          c.localGet(GI);
          c.localGet(CAPTURE_COUNT);
          c.i32Const(1);
          c.i32Sub();
          c.i32GeS();
          c.brIf(1); // GI >= captureCount-1: done scanning
          c.localGet(GROUP_NAMES);
          c.localGet(GI);
          c.arrayGet(this.regex.strArrType);
          c.localGet(NAME_STR);
          c.call(this.strEqHelper());
          c.ifVoid();
          {
            c.localGet(CAPTURE_OUT);
            c.localGet(GI);
            c.i32Const(1);
            c.i32Add();
            c.i32Const(2);
            c.i32Mul();
            c.arrayGet(this.regexInterp.capType);
            c.localSet(START);
            c.localGet(START);
            c.i32Const(-1);
            c.i32Eq();
            c.ifVoid();
            {
              // Nonparticipating candidate: remember only if nothing
              // else has been remembered yet (a LATER duplicate might
              // still be the participating one).
              c.localGet(K);
              c.i32Const(-1);
              c.i32Eq();
              c.ifVoid();
              c.localGet(GI);
              c.i32Const(1);
              c.i32Add();
              c.localSet(K);
              c.end();
            }
            c.else_();
            {
              // Participating: definitive, stop scanning.
              c.localGet(GI);
              c.i32Const(1);
              c.i32Add();
              c.localSet(K);
              c.br(3); // out of both the name-scan loop and its block
            }
            c.end();
          }
          c.end();
          c.localGet(GI);
          c.i32Const(1);
          c.i32Add();
          c.localSet(GI);
          c.br(0);
          c.end(); // name-scan loop
          c.end(); // name-scan block

          c.localGet(PIECES);
          c.localGet(K);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.arrayGet(this.regexInterp.capType);
          c.localSet(START);
          c.localGet(START);
          c.i32Const(-1);
          c.i32Eq();
          c.ifResult(strRefT);
          this.pushStrLitInto(c, "");
          c.else_();
          c.localGet(SUBJECT);
          c.localGet(START);
          c.f64ConvertI32S();
          c.localGet(CAPTURE_OUT);
          c.localGet(K);
          c.i32Const(2);
          c.i32Mul();
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.regexInterp.capType);
          c.f64ConvertI32S();
          c.call(this.strs.slice());
          c.end();
          c.end();
          c.call(this.vecs.pushOne(vecInfo));

          c.localGet(NAME_END);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        }
        c.end(); // unterminated / found
      }
      c.else_();
      {
        // norep: everything else ('$' followed by a char no rule
        // claims, or '<' with no named groups at all) — literal.
        c.localGet(PIECES);
        c.localGet(TEMPLATE);
        c.localGet(J);
        c.f64ConvertI32S();
        c.localGet(CONSUMED);
        c.f64ConvertI32S();
        c.call(this.strs.slice());
        c.call(this.vecs.pushOne(vecInfo));
        c.localGet(CONSUMED);
        c.localSet(I);
      }
      c.end(); // '<' dispatch
      c.end(); // digit dispatch
      c.end(); // "'" dispatch
      c.end(); // '`' dispatch
      c.end(); // '&' dispatch
      c.end(); // '$' dispatch

      // INVARIANT: every one of the seven branches above sets I on its
      // OWN exit path before falling out here — the four single-char
      // rules and the digit rule's own two arms all set I = CONSUMED;
      // the $<name> rule sets I = CONSUMED (unterminated) or I =
      // NAME_END + 1 (found, past the closing '>'); the final norep
      // sets I = CONSUMED too. Nothing further to do here.
    }
    c.br(0);
    c.end(); // main loop
    c.end(); // main block

    // Flush the remainder of the template literally.
    c.localGet(I);
    c.localGet(LEN);
    c.i32LtS();
    c.ifVoid();
    c.localGet(PIECES);
    c.localGet(TEMPLATE);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(LEN);
    c.f64ConvertI32S();
    c.call(this.strs.slice());
    c.call(this.vecs.pushOne(vecInfo));
    c.end();

    c.localGet(PIECES);
    this.pushStrLitInto(c, "");
    c.call(this.vecs.join(vecInfo, strRefT));

    this.mb.setBody(
      // Indices 7-19: PIECES(vecRefT), LEN/I/J/CH/CONSUMED/K/C1/K1/GI/
      // NAME_END(I32 x10), NAME_STR(strRefT), START(I32) — MUST match
      // the const declarations above position for position, since
      // setBody assigns this array to locals 7.. in order.
      idx,
      [vecRefT, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, strRefT, I32],
      c.bytes(),
    );
    return idx;
  }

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

  /** `process.chdir`'s OWN eight-code enumeration (design §0.5 W5,
   * DECISIONS.md delta A-4): the host answers -1..-8 for these, in this
   * order; the text is `util.getSystemErrorMessage`'s own NEGATIVE-errno
   * text (measured, rev-chdir-eloop-p3.out 2351e4b6, carried verbatim
   * from the sealed brief rather than re-measured this session). A
   * SEPARATE namespace from kill's -1/-2/-3 — never merged. */
  static readonly CHDIR_CODES: readonly (readonly [number, string, string])[] = [
    [-1, "ENOENT", "no such file or directory"],
    [-2, "ENOTDIR", "not a directory"],
    [-3, "EACCES", "permission denied"],
    [-4, "ENAMETOOLONG", "name too long"],
    [-5, "ELOOP", "too many symbolic links encountered"],
    [-6, "EIO", "i/o error"],
    [-7, "ENOMEM", "not enough memory"],
    [-8, "EPERM", "operation not permitted"],
  ];

  /** Renders `tsinter.chdir`'s i32 STATUS (already in `statusLocal`) as
   * Node's own two-path fs-shaped message: `"<CODE>: <text>, chdir
   * '<before>' -> '<dir>'"`, `.code` = the bare name. The UNKNOWN arm
   * (anything past -8) renders `E<n>` (n = -status-256) with a
   * non-Node-spelled text and, like `kill`'s own UNKNOWN arm, NO `.code`
   * — `emitSetCellError`'s `codeLit` parameter is compile-time-literal
   * only, and a RUNTIME-rendered code would need a new construction path
   * for one arm this pass measures as unreachable on Linux by
   * construction; the conservative choice is no `.code`, matching kill's
   * own precedent for its structurally identical fallback arm. */
  emitChdirErrorRender(code: Code, statusLocal: number, beforeLocal: number, dirLocal: number): void {
    for (const [value, name, text] of Assembler.CHDIR_CODES) {
      code.localGet(statusLocal);
      code.i32Const(value);
      code.i32Eq();
      this.openIf();
      this.emitSetCellError(
        code,
        "%Error",
        "Error",
        (c) => {
          this.pushStrLitInto(c, `${name}: ${text}, chdir '`);
          c.localGet(beforeLocal);
          c.call(this.concatHelper());
          this.pushStrLitInto(c, "' -> '");
          c.call(this.concatHelper());
          c.localGet(dirLocal);
          c.call(this.concatHelper());
          this.pushStrLitInto(c, "'");
          c.call(this.concatHelper());
        },
        name,
      );
      this.emitUnwind();
      this.close();
    }
    // UNKNOWN arm: n = -status - 256, code `E<n>`, text NOT a Node
    // spelling (S077's own limitation), no `.code`.
    const n = this.acquireScratch(I32);
    code.localGet(statusLocal);
    code.i32Const(-1);
    code.i32Mul();
    code.i32Const(256);
    code.i32Sub();
    code.localSet(n);
    this.emitSetCellError(
      code,
      "%Error",
      "Error",
      (c) => {
        this.pushStrLitInto(c, "E");
        c.localGet(n);
        c.f64ConvertI32S();
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
        this.pushStrLitInto(c, ": Unknown system error -");
        c.call(this.concatHelper());
        c.localGet(n);
        c.f64ConvertI32S();
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
        this.pushStrLitInto(c, ", chdir '");
        c.call(this.concatHelper());
        c.localGet(beforeLocal);
        c.call(this.concatHelper());
        this.pushStrLitInto(c, "' -> '");
        c.call(this.concatHelper());
        c.localGet(dirLocal);
        c.call(this.concatHelper());
        this.pushStrLitInto(c, "'");
        c.call(this.concatHelper());
      },
      null,
    );
    this.emitUnwind();
    this.releaseScratch(I32, n);
  }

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
  /** GH #135: `x.constructor` read off a dynamic value, `(d) -> dyn`. The
   * keyed read comes first (an own or chain member, a typed array's
   * constructor, a nullish receiver's TypeError — or, `optional`, its
   * undefined); when it answers `undefined`:
   * - an ERROR (the %error encoding, S021) answers its CLASS, read off the
   *   error's own vt interval — the builtin (`TypeError`) or the user
   *   class (`class Deep extends AppError`, NamedEvaluation's name), never
   *   its `name` member (an assigned `e.name` does not rename the class);
   * - a number, string, boolean or array answers Number, String, Boolean
   *   or Array (those kinds have no other prototype on this tier).
   * Each answer is ONE interned function value per class, so two errors
   * of one class read `===` constructors; it carries the class's `name`
   * and `length`, and calling it is a named fence (callFn's SIG -2). The
   * builtin itself is not a value here (`e.constructor === TypeError`
   * meets that named fence). Anything else keeps the read's `undefined`
   * (`keepUndefined`: SEMANTICS.md S015's body, a JavaScript source by its
   * U1b amendment) or ends at a named fence (a TypeScript source in the
   * one dynamic world, U1a's amendment), where Node answers the inherited
   * constructor. */
  /** Whether a `constructor` read at `loc` keeps S015's own-members
   * `undefined` on a miss (a JavaScript source, or a program that kept the
   * checked-dynamic world) rather than U1a's fence (a TypeScript source in
   * the one dynamic world). */
  ctorKeepsUndefined(loc: SrcLoc | undefined): boolean {
    return this.mod.sharedDynamic !== true || isJsSourceLoc(loc);
  }

  ctorGetHelper(keepUndefined: boolean, optional: boolean, loc: SrcLoc | undefined, callee = false): number {
    // A fence names its site, so a helper is per site.
    const at = this.fenceSiteTag(loc);
    const key = `${callee ? "call" : keepUndefined ? "undef" : "fence"}:${optional ? 1 : 0}${at}`;
    const hit = this.ctorGetFns.get(key);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [dynRef]), `%w.dyn.getConstructor:${this.ctorGetFns.size}`);
    this.ctorGetFns.set(key, idx);
    const w = this.newWalker(1);
    const c = w.c;
    const r = this.wlocal(w, dynRef);
    const k = this.wlocal(w, I32);
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const er = this.wlocal(w, errRef);
    const pre = this.wlocal(w, I32);
    const fence = (text: string): void => {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text), `SC1090${at}`);
      c.refNull(dynT);
      c.return_();
    };
    c.localGet(0);
    this.pushStrLitInto(c, "constructor");
    c.i32Const(optional ? 1 : 0);
    c.call(this.dyn.keyGet());
    c.localTee(r);
    // A null answer is a pending exception (the nullish receiver's
    // TypeError, a throwing getter): the caller's pending check owns it.
    c.refIsNull();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    c.localGet(r);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Ne();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localTee(k);
    // An object that HAS a `constructor` member holding undefined (own or
    // on its chain — `e.constructor = undefined`) answers it.
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.dyn.objPayload(c, (x) => x.localGet(0));
    this.pushStrLitInto(c, "constructor");
    c.call(this.accessorsLive || this.objCreateLive ? this.dyn.memberLookup() : this.dyn.objGet());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(r);
    c.return_();
    c.end();
    c.end();
    const answer = (kind: number, name: string): void => {
      c.localGet(k);
      c.i32Const(kind);
      c.i32Eq();
      c.ifVoid();
      c.call(this.ctorPlaceholderHelper(name, name, 1, false));
      c.return_();
      c.end();
    };
    answer(DK.NUM, "Number");
    answer(DK.STR, "String");
    answer(DK.BOOL, "Boolean");
    answer(DK.ARR, "Array");
    c.localGet(0);
    c.call(this.dyn.isError());
    c.ifVoid();
    c.localGet(0);
    c.call(this.dyn.toError());
    c.localTee(er);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(er);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.localSet(pre);
    for (const meta of this.classes.errorClasses()) {
      const rt = RUNTIME_ERROR_CLASSES.get(meta.def.name);
      const jsName = rt !== undefined ? rt.lib : meta.def.jsName;
      if (jsName === undefined) continue;
      c.localGet(pre);
      c.i32Const(meta.pre);
      c.i32Eq();
      c.ifVoid();
      if (meta.def.name === "%Error") {
        this.emitPlainErrorCtor(c, er, fence);
      } else if (meta.def.staticNameOrLength === true) {
        fence("reading 'constructor' of an error whose class declares a static 'name' or 'length' (Node answers the class with them; this tier does not model them — SEMANTICS.md S015)");
      } else {
        c.call(this.ctorPlaceholderHelper(meta.def.name, jsName, rt !== undefined ? (rt.lib === "DOMException" ? 0 : 1) : this.ctorLength(meta.def.name), rt === undefined));
        c.return_();
      }
      c.end();
    }
    c.end();
    // An error this tier cannot place (a marker-carrying object, S025).
    fence("reading 'constructor' of an error this tier cannot attribute to a class (SEMANTICS.md S015)");
    c.end();
    if (callee) {
      // The callee of `x.constructor(...)`: Node calls the inherited
      // constructor (`JSON.parse("{}").constructor()` builds an object),
      // where the miss would throw "is not a function".
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      fence("calling a constructor read from a dynamic value (`x.constructor(...)`) is not supported yet on the wasm lane");
      c.end();
    } else if (!keepUndefined) {
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      fence("reading 'constructor' of a dynamic value other than an error, a number, a string, a boolean or an array (Node answers the inherited constructor; this tier does not model it — SEMANTICS.md S015)");
      c.end();
    }
    c.localGet(r);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  }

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

  /** A user error class's constructor `length`: its declared parameter
   * count (SEMANTICS.md S020's approximation of a function's `length`). */
  ctorLength(className: string): number {
    if (this.classes.meta(className)?.def.implicitCtor === true) return 0;
    const fn = this.funcByName.get(`%${className}.constructor`) ?? this.mod.functions.find((f) => f.name === `%${className}.constructor`);
    return fn === undefined ? 0 : Math.max(0, fn.params.length - 1);
  }

  /** The interned function value `ctorGetHelper` answers for one class:
   * built once (a global), its own name string as FN_CLOS so strictEq's
   * FN_CLOS identity tells two classes apart (the placeholder discipline
   * above), SIG -2 so a call is callFn's named fence — SIG -3 for a class
   * Node defines in JavaScript (a user class, AssertionError), which
   * util.inspect renders `[class X extends Y]` in Node: inspecting one is
   * a named fence too. */
  ctorPlaceholderHelper(key: string, name: string, arity: number, isClass: boolean): number {
    const hit = this.ctorPlaceholderFns.get(key);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const g = this.mb.addGlobal(dynRef, true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dynRef]), `%w.dyn.ctorValue:${key}`);
    this.ctorPlaceholderFns.set(key, idx);
    const w = this.newWalker(0);
    const c = w.c;
    const nameLocal = this.wlocal(w, this.strRef);
    // String / Number / Boolean are CALLABLE (the conversion functions as
    // values): a real thunk with JS argument-count semantics. Every other
    // constructor stand-in keeps the null thunk (callFn's named fence).
    const conv = !isClass && (name === "String" || name === "Number" || name === "Boolean") ? this.convThunk(name) : null;
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.pushStrLitInto(c, name);
    c.localSet(nameLocal);
    this.dyn.boxFn(
      c,
      (x) => x.localGet(nameLocal),
      (x) => (conv !== null ? x.refFunc(conv) : x.refNull(this.dyn.thunkSig())),
      isClass ? -3 : -2,
      (x) => x.localGet(nameLocal),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  }

  convThunks = new Map<string, number>();

  /** The call glue of String / Number / Boolean as function values: JS
   * argument count decides (`String()` is "", `Number()` 0, `Boolean()`
   * false); otherwise the conversion of the first argument — String(v)
   * (dyn.toStrUser: the string hint, a symbol's description), Number(v)
   * (ToNumber, where a BigInt converts as the Number function converts
   * it), Boolean(v) (ToBoolean). Extra arguments are ignored, as in JS. A
   * throw inside leaves the cell pending and answers null (callFn's
   * contract). */
  convThunk(name: "String" | "Number" | "Boolean"): number {
    const hit = this.convThunks.get(name);
    if (hit !== undefined) return hit;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const thunk = this.mb.declareFunc(dyn.thunkSig(), `%w.dyn.conv:${name}`);
    this.convThunks.set(name, thunk);
    const c = new Code();
    const A = 2; // the first argument (dyn)
    const S = 3; // String's answer
    const N = 4; // Number's answer
    const pending = (): void => {
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
    };
    dyn.arrLen(c, (x) => x.localGet(1));
    c.i32Eqz();
    c.ifVoid();
    if (name === "String") dyn.boxStr(c, (x) => this.pushStrLitInto(x, ""));
    else if (name === "Number") dyn.boxNum(c, (x) => x.f64Const(0));
    else dyn.boxBool(c, (x) => x.i32Const(0));
    c.return_();
    c.end();
    dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
    c.localSet(A);
    if (name === "String") {
      c.localGet(A);
      c.call(dyn.toStrUser());
      c.localSet(S);
      pending();
      dyn.boxStr(c, (x) => x.localGet(S));
    } else if (name === "Number") {
      if (this.bigModule) {
        // Number(5n) is 5: the Number FUNCTION converts a BigInt (only
        // ToNumber itself — unary +, arithmetic — throws).
        c.localGet(A);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.BIGINT);
        c.i32Eq();
        c.ifVoid();
        dyn.boxNum(c, (x) => {
          x.localGet(A);
          x.structGet(dynT, DYN_REF);
          x.refCast(this.big.bigType);
          x.call(this.big.toF64());
        });
        c.return_();
        c.end();
      }
      c.localGet(A);
      c.call(this.dynToNumberFn());
      c.localSet(N);
      pending();
      dyn.boxNum(c, (x) => x.localGet(N));
    } else {
      dyn.boxBool(c, (x) => {
        x.localGet(A);
        x.call(dyn.truthy());
      });
    }
    this.mb.setBody(thunk, [dyn.dynRef(), this.strRef, F64], c.bytes());
    this.mb.declareFuncRef(thunk);
    return thunk;
  }

  nativeMethodPlaceholderHelper(name: string, arity: number): number {
    const hit = this.nativeMethodPlaceholderFns.get(name);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const g = this.mb.addGlobal(dynRef, true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dynRef]), `%w.jsval.nativeMethod:${name}`);
    this.nativeMethodPlaceholderFns.set(name, idx);
    const w = this.newWalker(0);
    const c = w.c;
    const nameLocal = this.wlocal(w, this.strRef);
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.pushStrLitInto(c, name);
    c.localSet(nameLocal);
    this.dyn.boxFn(
      c,
      (x) => x.localGet(nameLocal),
      (x) => x.refNull(this.dyn.thunkSig()),
      0,
      (x) => x.localGet(nameLocal),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  }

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
  fnEvalClosMarkerType(): number {
    this.fnEvalClosMarkerT ??= this.mb.openStructType("fnEval:clos", []);
    return this.fnEvalClosMarkerT;
  }

  fnEvalSeq = 0;

  /** Builds one synthetic thunk for a recognized plan. Returns the
   * thunk's function index, or null (a named refusal already fired;
   * the function is left as a published `unreachable` stub via
   * `walkerDead`, per this file's established mid-build-failure
   * convention — the caller must not reference the index further). */
  emitFnEvalThunk(plan: FnEvalPlan, loc: SrcLoc | undefined): number | null {
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.fnEval:${this.fnEvalSeq++}`);
    const w = this.newWalker(2);
    if (!this.emitFnEvalThunkBody(w, plan, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  }

  /** Param 0 (the boxed closure, `eq`) is unused — this thunk captures
   * nothing, everything it needs rides the args vector. Param 1 is the
   * args vector itself: `[v, extra0, extra1, ...]`, exactly the
   * parameter list `parseFnEvalConstruct` already validated. */
  emitFnEvalThunkBody(w: WalkerCtx, plan: FnEvalPlan, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    if (plan.kind === "trap") {
      // islandTrapFnValue's shape: unconditionally throw the compiler's
      // own message (an abstract-class construction attempt, etc.) —
      // the caller's `dyn.callFn()`/`invoke()` checks pending and never
      // reads this value.
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, plan.message), null);
      c.refNull(dyn.dynT());
      return true;
    }
    const ARGS = 1;
    const v = this.wlocal(w, dynRef);
    dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(0), "arg");
    c.localSet(v);
    const extraLocals: number[] = [];
    if (plan.numExtras > 0) {
      const n = this.wlocal(w, I32);
      dyn.arrLen(c, (x) => x.localGet(ARGS));
      c.localSet(n);
      for (let i = 0; i < plan.numExtras; i++) {
        const slot = this.wlocal(w, dynRef);
        c.i32Const(1 + i);
        c.localGet(n);
        c.i32LtU();
        c.ifResult(dynRef);
        dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(1 + i), "arg");
        c.else_();
        c.globalGet(dyn.undefinedGlobal());
        c.end();
        c.localSet(slot);
        extraLocals.push(slot);
      }
    }
    const tempLocals: number[] = [];
    for (let i = 0; i < plan.numTemps; i++) tempLocals.push(this.wlocal(w, dynRef));
    const ctx: FnEvalCtx = { w, extraLocals, tempLocals };
    if (!this.emitFnEvalTopLevel(ctx, plan.pattern, v, loc)) return false;
    // `return [__0, __1, ...]` — the temps, in bind order.
    const out = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(out);
    for (const t of tempLocals) {
      c.localGet(out);
      c.localGet(t);
      c.call(dyn.arrPush());
    }
    dyn.boxArr(c, (x) => x.localGet(out));
    return true;
  }

  /** The top-level pattern gets its OWN entry check ahead of
   * `emitFnEvalPattern`'s (shared, recursive) walk: an object pattern's
   * RequireObjectCoercible carries V8's exact destructuring wording —
   * oracle-measured (`new Function("v", body)(null/undefined)` against
   * every observed body shape): ALWAYS `"Cannot destructure 'v' as it is
   * null/undefined."`, the bare form, regardless of whether the pattern
   * has properties (the "property 'x' of" variant dynDestrCheck's
   * generic case carries never appears here — 'v' is always a bare
   * parameter reference, never a member-expression RHS). An array
   * pattern's iterability check has NO such special-casing (`dyn.iterN`
   * throws the identical "not iterable" wording at any nesting depth,
   * confirmed against Node), so array patterns route straight through
   * to the shared walk with no separate top-level step. */
  emitFnEvalTopLevel(ctx: FnEvalCtx, pattern: FnEvalPattern, srcLocal: number, loc: SrcLoc | undefined): boolean {
    if (pattern.kind === "object") {
      const { w } = ctx;
      const c = w.c;
      const dyn = this.dyn;
      const k = this.wlocal(w, I32);
      c.localGet(srcLocal);
      c.structGet(dyn.dynT(), DYN_KIND);
      c.localTee(k);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(k);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(k);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.strRef);
      this.pushStrLitInto(c, "Cannot destructure 'v' as it is undefined.");
      c.else_();
      this.pushStrLitInto(c, "Cannot destructure 'v' as it is null.");
      c.end();
      const msg = this.wlocal(w, this.strRef);
      c.localSet(msg);
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => x.localGet(msg), null);
      c.refNull(dyn.dynT());
      c.return_();
      c.end();
    }
    return this.emitFnEvalPattern(ctx, pattern, srcLocal, loc);
  }

  /** The shared, recursive pattern walk — every NESTED sub-pattern
   * re-enters here directly (no RequireObjectCoercible re-check: a
   * nested object sub-pattern reading from a null/undefined value gets
   * whatever `keyGet`'s own nullish-receiver TypeError says, which IS
   * Node's real answer for a non-empty nested pattern — oracle-measured
   * — and an array sub-pattern gets `dyn.iterN`'s uniform wording either
   * way). Rest (object or array) refuses named — unimplemented this
   * gate. */
  emitFnEvalPattern(ctx: FnEvalCtx, pattern: FnEvalPattern, srcLocal: number, loc: SrcLoc | undefined): boolean {
    if (pattern.kind === "object") return this.emitFnEvalObjectPattern(ctx, pattern, srcLocal, loc);
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    // JS's own grammar admits a rest element only in the LAST position
    // (a syntax error anywhere else) — the frontend's synthesis never
    // produces anything else, so the leading (non-rest) count is simply
    // "all of them" unless the LAST slot is rest.
    const lastElem = pattern.elems[pattern.elems.length - 1];
    const hasRest = lastElem !== undefined && lastElem !== null && lastElem.rest;
    const leadingCount = hasRest ? pattern.elems.length - 1 : pattern.elems.length;
    // dyn.iterN(v, n): GetIterator plus n steps, ARRAY-DESTRUCTURING
    // semantics (index/codepoint stepping, past-the-end undefined, the
    // engine's own not-iterable wording) — no hand-rolled iterator
    // protocol needed, this primitive already IS it.
    const boxed = this.wlocal(w, dyn.dynRef());
    c.localGet(srcLocal);
    c.i32Const(leadingCount);
    c.call(dyn.iterN());
    this.emitWalkerPending(c, dyn.dynRef());
    c.localSet(boxed);
    const payload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(boxed));
    c.localSet(payload);
    if (!this.emitFnEvalArrayElems(ctx, pattern.elems.slice(0, leadingCount), payload, loc)) return false;
    if (hasRest) return this.emitFnEvalArrayRest(ctx, lastElem!.sub, srcLocal, leadingCount, loc);
    return true;
  }

  /** `[..., ...rest] = v`: `dyn.iterPack` is the SAME per-kind (ARR
   * index / STR code point) drain `iterN` uses, unbounded — it answers
   * the WHOLE source as a fresh array. The preceding `iterN` call (in
   * `emitFnEvalPattern`, always run first) already proved `v` iterable
   * (ARR or STR — the only two kinds either primitive supports), so
   * `iterPack`'s own not-iterable check can never actually fire here;
   * the empty message matches `iterN`'s own generic "not iterable"
   * wording, consistent with the fact this recognizer's `v` never
   * carries a distinguishable source spelling (the top-level check's
   * own oracle-measured finding). `leadingCount` is where the rest
   * slice starts — the elements ALREADY bound above are simply skipped
   * here, no double-read (arrays/strings are index-stable, not one-shot
   * iterators, so re-draining the same source twice is idempotent). */
  emitFnEvalArrayRest(
    ctx: FnEvalCtx,
    sub: FnEvalSub,
    srcLocal: number,
    leadingCount: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const full = this.wlocal(w, dynRef);
    c.localGet(srcLocal);
    this.pushStrLitInto(c, "");
    c.call(dyn.iterPack());
    this.emitWalkerPending(c, dynRef);
    c.localSet(full);
    const fullPayload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(full));
    c.localSet(fullPayload);
    const n = this.wlocal(w, I32);
    dyn.arrLen(c, (x) => x.localGet(fullPayload));
    c.localSet(n);
    const restArr = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(restArr);
    const i = this.wlocal(w, I32);
    c.i32Const(leadingCount);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    c.localGet(restArr);
    dyn.arrOwn(c, (x) => x.localGet(fullPayload), (x) => x.localGet(i), "built");
    c.call(dyn.arrPush());
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    dyn.boxArr(c, (x) => x.localGet(restArr));
    const restVal = this.wlocal(w, dynRef);
    c.localSet(restVal);
    return this.emitFnEvalBindSub(ctx, sub, restVal, loc);
  }

  emitFnEvalObjectPattern(
    ctx: FnEvalCtx,
    pattern: FnEvalPattern & { kind: "object" },
    srcLocal: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    // Every NON-rest key this prop reads — literal AND computed alike —
    // is recorded as a strRef local so a trailing rest (JS's grammar:
    // only the LAST prop may be rest) can exclude exactly these from
    // its own-keys walk, whether the key's actual runtime string was
    // known at compile time or not.
    const consumedKeys: number[] = [];
    let restSub: FnEvalSub | null = null;
    for (const prop of pattern.props) {
      if (prop.rest) {
        restSub = prop.sub;
        continue;
      }
      const val = this.wlocal(w, dynRef);
      const keyLocal = this.wlocal(w, this.strRef);
      if (prop.key.kind === "lit") {
        this.pushStrLitInto(c, prop.key.value);
        c.localSet(keyLocal);
        consumedKeys.push(keyLocal);
        c.localGet(srcLocal);
        // A LITERAL key keeps the getProp proto-fence dispatch (the same
        // one jsOp:getProp itself uses) — a real prototype method (e.g.
        // `const {toString} = v`) must read the real function, not
        // `keyGet`'s own-properties-only undefined.
        this.emitDynGetProp(c, prop.key.value, this.ctorKeepsUndefined(loc), loc, { get: (t) => this.wlocal(w, t) });
      } else {
        // A COMPUTED key (extra or call-shaped): ToPropertyKey reduces
        // to ToString here — this representation has no Symbol kind, so
        // `dyn.toStr()` (String(v)) is exactly it. Known, narrow gap:
        // this path does NOT route through the proto-fence tables (they
        // are keyed by a COMPILE-TIME name, not a runtime string), so a
        // computed key that happens to equal an unmodeled prototype
        // member name on a receiver missing an OWN property of that
        // name reads `keyGet`'s own-properties-only undefined rather
        // than the real prototype function — not observed in any
        // measured corpus shape (documented, not registered as an
        // S-entry: a scoped limitation, not a deliberate divergence).
        if (!this.emitFnEvalKeyString(ctx, prop.key, loc)) return false;
        c.localSet(keyLocal);
        consumedKeys.push(keyLocal);
        c.localGet(srcLocal);
        c.localGet(keyLocal);
        c.i32Const(0); // opt=false
        c.call(dyn.keyGet());
      }
      this.emitWalkerPending(c, dynRef);
      c.localSet(val);
      if (!this.emitFnEvalApplyDefault(ctx, val, prop.default, loc)) return false;
      if (!this.emitFnEvalBindSub(ctx, prop.sub, val, loc)) return false;
    }
    if (restSub !== null) return this.emitFnEvalObjectRest(ctx, restSub, srcLocal, consumedKeys, loc);
    return true;
  }

  /** `{...rest} = v` (or a trailing rest after other props): a fresh
   * object holding every OWN enumerable key of `srcLocal` NOT in
   * `consumedKeys` — `dyn.objWalk(v, KEYS)` is the SAME own-key
   * enumeration `Object.keys` uses (index keys first, then insertion
   * order), which is CopyDataProperties' own source-key order (the
   * spec algorithm real destructuring rest uses); this tier's `objPut`
   * preserves insertion order, so the rest object's OWN later
   * `Object.keys` answers the same order. The preceding prop loop
   * already proved `v` non-nullish (or this call is unreachable — a
   * throw already unwound), so `keyGet` below cannot itself throw. */
  emitFnEvalObjectRest(
    ctx: FnEvalCtx,
    sub: FnEvalSub,
    srcLocal: number,
    consumedKeys: number[],
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const restObj = this.wlocal(w, dyn.objRef());
    dyn.pushNewObj(c, false);
    c.localSet(restObj);
    const keysBoxed = this.wlocal(w, dynRef);
    c.localGet(srcLocal);
    c.i32Const(dyn.symLive ? 8 : 0); // objWalk mode 0: KEYS (symbol keys too: CopyDataProperties)
    c.call(dyn.objWalkUser());
    this.emitWalkerPending(c, dynRef);
    c.localSet(keysBoxed);
    const keysPayload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(keysBoxed));
    c.localSet(keysPayload);
    const n = this.wlocal(w, I32);
    dyn.arrLen(c, (x) => x.localGet(keysPayload));
    c.localSet(n);
    const i = this.wlocal(w, I32);
    c.i32Const(0);
    c.localSet(i);
    const k = this.wlocal(w, this.strRef);
    const strEq = this.strEqHelper();
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    dyn.arrOwn(c, (x) => x.localGet(keysPayload), (x) => x.localGet(i), "keys");
    c.structGet(dyn.dynT(), DYN_REF);
    emitFlatCast(c, this.strType);
    c.localSet(k);
    if (consumedKeys.length === 0) {
      c.i32Const(0);
    } else {
      for (let ci = 0; ci < consumedKeys.length; ci++) {
        c.localGet(k);
        c.localGet(consumedKeys[ci]!);
        c.call(strEq);
        if (ci > 0) c.i32Or();
      }
    }
    c.ifVoid();
    // excluded — an already-consumed key, skip.
    c.else_();
    c.localGet(restObj);
    c.localGet(k);
    c.localGet(srcLocal);
    c.localGet(k);
    c.i32Const(0);
    c.call(dyn.keyGet());
    c.call(dyn.objPut());
    c.end();
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    dyn.boxObj(c, (x) => x.localGet(restObj));
    const restVal = this.wlocal(w, dynRef);
    c.localSet(restVal);
    return this.emitFnEvalBindSub(ctx, sub, restVal, loc);
  }

  /** `payload` is the RAW arr vector `dyn.iterN` already sized to
   * exactly `elems.length` — every index in range is safe to read
   * UNCHECKED (past-the-source-end slots are `iterN`'s own undefined
   * padding, holes just never get read at all). Never sees a `rest`
   * element — `emitFnEvalPattern` slices one off (JS's grammar: rest is
   * always last) before calling this. */
  emitFnEvalArrayElems(
    ctx: FnEvalCtx,
    elems: (FnEvalElem | null)[],
    payload: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    for (let i = 0; i < elems.length; i++) {
      const elem = elems[i];
      if (!elem) continue; // a hole (or an absent index): iterN already accounted for the slot, nothing binds
      const val = this.wlocal(w, dyn.dynRef());
      dyn.arrOwn(c, (x) => x.localGet(payload), (x) => x.i32Const(i), "built");
      c.localSet(val);
      if (!this.emitFnEvalApplyDefault(ctx, val, elem.default, loc)) return false;
      if (!this.emitFnEvalBindSub(ctx, elem.sub, val, loc)) return false;
    }
    return true;
  }

  /** `val === undefined` (STRICTLY — JS's default-value trigger, never a
   * general falsy test) evaluates `def` and overwrites `val`'s local. */
  emitFnEvalApplyDefault(ctx: FnEvalCtx, val: number, def: FnEvalValue | null, loc: SrcLoc | undefined): boolean {
    if (def === null) return true;
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    c.localGet(val);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    if (!this.emitFnEvalValue(ctx, def, loc)) return false;
    c.localSet(val);
    c.end();
    return true;
  }

  emitFnEvalBindSub(ctx: FnEvalCtx, sub: FnEvalSub, val: number, loc: SrcLoc | undefined): boolean {
    if (sub.kind === "temp") {
      ctx.w.c.localGet(val);
      ctx.w.c.localSet(ctx.tempLocals[sub.n]!);
      return true;
    }
    return this.emitFnEvalPattern(ctx, sub.pattern, val, loc);
  }

  /** Evaluates a `call` FnEvalValue — the grammar's own CallText rule
   * (`parseCallableAsValue`): the callee is ALWAYS a bare temp/extra
   * reference, never a nested call or a literal, so `emitFnEvalValue` on
   * it can only ever recurse into the "temp"/"extra" leaves (no risk of
   * an unbounded/refusing recursion here). Dispatches through
   * `dyn.callFn()` — the SAME call machinery gate 2's callFn jsOp uses —
   * leaving the raw dyn result on the stack (a default-VALUE caller
   * keeps it as-is; a computed-KEY caller ToString's it on top). The
   * `what` spelling is a placeholder, like callFn's jsOp arm: every
   * callee this grammar can produce is a compiler-synthesized extra
   * built to BE callable, so the not-a-function path is not expected to
   * be reachable by any measured corpus shape. */
  emitFnEvalCall(ctx: FnEvalCtx, callee: FnEvalValue, args: FnEvalValue[], loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    if (!this.emitFnEvalValue(ctx, callee, loc)) return false;
    const fn = this.wlocal(w, dynRef);
    c.localSet(fn);
    const argsVec = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(argsVec);
    for (const a of args) {
      c.localGet(argsVec);
      if (!this.emitFnEvalValue(ctx, a, loc)) return false;
      c.call(dyn.arrPush());
    }
    c.localGet(fn);
    c.localGet(argsVec);
    this.pushStrLitInto(c, "value");
    c.call(dyn.callFn());
    this.emitWalkerPending(c, dynRef);
    return true;
  }

  /** Pushes ONE strRef for a Key position (an object pattern's computed
   * property name). `lit` keys never reach here (the object-pattern
   * walker keeps them on the proto-fence-dispatch path instead); `extra`
   * ToString's the captured value directly, `call` evaluates through
   * `emitFnEvalCall` first — both routes are ToPropertyKey exactly
   * (`dyn.toStr()` IS ToString, and this representation has no Symbol
   * kind for ToPropertyKey to special-case away from it). May throw (a
   * `call` key's callee dispatch). */
  emitFnEvalKeyString(ctx: FnEvalCtx, key: FnEvalKey & { kind: "extra" | "call" }, loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    if (key.kind === "extra") {
      c.localGet(ctx.extraLocals[key.n]!);
      c.call(dyn.toStr());
      return true;
    }
    if (!this.emitFnEvalCall(ctx, key.callee, key.args, loc)) return false;
    c.call(dyn.toStr());
    return true;
  }

  /** Pushes ONE dyn value for a Default/Key value-position leaf. Never
   * throws EXCEPT the `call` arm (a compiled-scope extra's own
   * dispatch — see `emitFnEvalCall`). */
  emitFnEvalValue(ctx: FnEvalCtx, v: FnEvalValue, loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    switch (v.kind) {
      case "num":
        dyn.boxNum(c, (x) => x.f64Const(v.value));
        return true;
      case "str":
        dyn.boxStr(c, (x) => this.pushStrLitInto(x, v.value));
        return true;
      case "bool":
        c.globalGet(dyn.boolGlobal(v.value));
        return true;
      case "null":
        c.globalGet(dyn.nullGlobal());
        return true;
      case "undefined":
        c.globalGet(dyn.undefinedGlobal());
        return true;
      case "temp":
        c.localGet(ctx.tempLocals[v.n]!);
        return true;
      case "extra":
        c.localGet(ctx.extraLocals[v.n]!);
        return true;
      case "arrayLit": {
        const a = this.wlocal(w, dyn.arrRef());
        dyn.pushNewArr(c);
        c.localSet(a);
        for (const item of v.items) {
          c.localGet(a);
          if (item === null) {
            // A hole in an array-literal DEFAULT: `[,]`'s absent slot
            // reads as `undefined` once boxed (this value is only ever
            // consumed through the SAME `arrGet` read path an ordinary
            // element uses, which cannot distinguish a hole from an
            // explicit undefined — JS itself only tells them apart via
            // `in`/enumeration, unreachable through this recognizer's
            // own consumers).
            c.globalGet(dyn.undefinedGlobal());
          } else if (!this.emitFnEvalValue(ctx, item, loc)) {
            return false;
          }
          c.call(dyn.arrPush());
        }
        dyn.boxArr(c, (x) => x.localGet(a));
        return true;
      }
      case "objectLit": {
        const o = this.wlocal(w, dyn.objRef());
        dyn.pushNewObj(c, false);
        c.localSet(o);
        for (const prop of v.props) {
          c.localGet(o);
          this.pushStrLitInto(c, prop.key);
          if (!this.emitFnEvalValue(ctx, prop.value, loc)) return false;
          c.call(dyn.objPut());
        }
        dyn.boxObj(c, (x) => x.localGet(o));
        return true;
      }
      case "call":
        return this.emitFnEvalCall(ctx, v.callee, v.args, loc);
    }
  }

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

  /* ── console ────────────────────────────────────────────────────────── */

  /** console.log / console.error: args evaluate left-to-right into scratch
   * locals FIRST, then the staged bytes flush as ONE write. The split
   * matters because an argument can itself print (a `call` arg whose body
   * logs): staging while evaluating would flush the half-built line into
   * the callee's output. Formatting is Node's: args joined with one space,
   * newline, booleans as true/false. f64 args wait on number→string
   * (Ryū shortest-roundtrip) and refuse with their own tag. */
  emitConsole(name: string, fd: number, args: IrExpr[]): void {
    const code = this.fn.code;
    const staged: ({ kind: "str" | "bool"; local: number } | null)[] = [];
    for (const a of args) {
      const t = a.type.kind;
      if (t === "string" && this.undefSlots && mayBeSlotUndef(a as WExpr)) {
        // Unit U (SEMANTICS.md S119): a string slot's undefined prints as
        // `undefined`.
        this.walkValue(a);
        this.emitStrUndefAsText();
        this.emitFlat();
      } else {
        this.walkExpr(a);
      }
      if (t === "string" || t === "f64") {
        // Numbers format eagerly and stage as strings — via inspect's one
        // number-ism, exactly scr_console.c: console.log distinguishes -0
        // (String(-0) is "0", console.log(-0) prints "-0").
        if (t === "f64") code.call(this.inspF64Helper());
        const local = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: this.strType });
        code.localSet(local);
        staged.push({ kind: "str", local });
      } else if (t === "bool") {
        const local = this.acquireScratch(I32);
        code.localSet(local);
        staged.push({ kind: "bool", local });
      } else {
        // The argument's own constructs are already in the census (walked
        // above); what's missing is the FORMATTING of this type.
        this.refuse(`intrinsic:${name}:${t}`, a.loc);
        code.drop();
        staged.push(null);
      }
    }
    const helpers = this.ensureHelpers();
    staged.forEach((s, i) => {
      if (i > 0) {
        code.i32Const(0x20);
        code.call(helpers.putc);
      }
      if (s === null) return; // refused arg — survey path only
      if (s.kind === "str") {
        code.localGet(s.local);
        code.call(helpers.stage);
      } else {
        if (this.undefSlots) {
          // Unit U: the bool undefined (2) prints as `undefined`.
          code.localGet(s.local);
          code.i32Const(UNDEF_BOOL);
          code.i32Eq();
          this.openIf();
          this.pushStrLit("undefined");
          code.call(helpers.stage);
          code.else_();
        }
        code.localGet(s.local);
        this.openIf();
        this.pushStrLit("true");
        code.call(helpers.stage);
        code.else_();
        this.pushStrLit("false");
        code.call(helpers.stage);
        this.close();
        if (this.undefSlots) this.close();
      }
    });
    code.i32Const(0x0a);
    code.call(helpers.putc);
    code.i32Const(fd);
    code.call(helpers.flush);
    for (const s of staged) {
      if (s !== null) this.releaseScratch(s.kind === "str" ? { kind: "ref", nullable: true, typeIndex: this.strType } : I32, s.local);
    }
  }

  readonly tailFns = new Map<string, number>();

  /** STAGE C PASS 2, shape-mode: each stream class's OWN canonical
   * reserved `eventNames()` order, measured directly against Node
   * (reverse-registration probes, p2-shapemode-measure.ts/-measure2.ts) —
   * construction pre-creates these keys (invisible until a real listener
   * lands, surviving a later removeListener at their own rank —
   * BUCKET_RESERVED/BUCKETERR_RESERVED's own headers in events.ts).
   * `err: true` marks 'error' specifically, which rides the DEDICATED
   * err-bucket (errBucketEnsure), never the main chain — every other
   * name here goes through the ordinary bucketEnsure(reg, name, true). */
  static readonly READABLE_RESERVED: ReadonlyArray<{ name: string; err: boolean }> = [
    { name: "close", err: false },
    { name: "error", err: true },
    { name: "data", err: false },
    { name: "end", err: false },
    { name: "readable", err: false },
  ];
  static readonly WRITABLE_RESERVED: ReadonlyArray<{ name: string; err: boolean }> = [
    { name: "close", err: false },
    { name: "error", err: true },
    { name: "prefinish", err: false },
    { name: "finish", err: false },
    { name: "drain", err: false },
  ];
  /** The union — writable trio before the readable trio (2626's own
   * comment), i.e. Writable's full reserved list first, then Readable's
   * OWN four non-'error' names (its 'error' slot is shared, already
   * created by the writable-side pass). Transform/PassThrough are
   * ASSUMED to share this same list (both construct atop the identical
   * duplex-shaped state per stream.ts's header) but this is UNMEASURED
   * against Node directly — named per the standing sibling-shapes rule,
   * not yet built (Transform/PassThrough construction itself is later
   * in this pass). */
  static readonly DUPLEX_RESERVED: ReadonlyArray<{ name: string; err: boolean }> =
    Assembler.WRITABLE_RESERVED.concat(Assembler.READABLE_RESERVED.filter((r) => !r.err));

  /** node:stream's Readable and Writable construction, static and dyn
   * options, a segment of emitStreamLibCall. Returns false, emitting
   * nothing, for any other libCall. */
  emitStreamSimplexCtorCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "readable.new":
      case "readable.init": {
        const isInit = e.fn === "readable.init";
        const base = isInit ? 1 : 0;
        const flagsArg = e.args[base + 3]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasRead = (flags & 1) !== 0;
        const hasDestroy = (flags & 2) !== 0;
        // Construct-WITHOUT-read (2312/2313's underscore-assign shape,
        // 1810's bare `new Readable(undefined)`): `_read`/`stream.
        // setRead` binds it later, or it's never bound at all — Node's
        // OWN default `_read` throws ERR_METHOD_NOT_IMPLEMENTED, but
        // `callRead`'s existing null-RS_READ_CLOS guard is a silent
        // no-op instead (a NAMED divergence, unexercised by any claim:
        // every claim this stage either binds `_read` before the stream
        // could ever need one, or never triggers a real read cycle at
        // all — `push(null)` before any `.read()`/'data' consumption).
        let readCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let readThunkIdx: number | null = null;
        if (hasRead) {
          readCbExpr = e.args[base + 4]!;
          if (readCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-read`, e.loc);
            code.unreachable();
            return true;
          }
          readThunkIdx = this.readThunkFor(readCbExpr.type, e.loc);
          if (readThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(readThunkIdx);
        }
        // streamCtorShape("%Readable").accepted = ["read", "destroy"] —
        // destroy trails read in the cbs tail when both are present; its
        // index shifts left by one when `read` itself is absent.
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[base + 4 + (hasRead ? 1 : 0)]!;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo("%Readable", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Readable", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        code.localGet(st);
        // hwm: lower-stream.ts's OWN "no explicit highWaterMark" sentinel
        // is -1 (measured: the head's hwm slot carries -1 when the
        // options record omits the field) — this file resolves it to
        // Node's real default (65536 on non-Windows since node#52037,
        // v24's own runtime default — measured directly:
        // `new Readable({read(){}}).readableHighWaterMark === 65536`;
        // objectMode is always-false per the frontend's own fence, so the
        // object-mode default of 16 never applies) rather than storing
        // the sentinel verbatim, which would otherwise poison every
        // `length < hwm` comparison downstream. Windows' 16384 is a
        // platform split this tier does not model (no win32 target).
        const hwmLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmLocal);
        code.localGet(hwmLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmLocal);
        this.close();
        this.releaseScratch(F64, hwmLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 1]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // STAGE D: RS_SIDES — a %Readable-rooted construction (new OR a
        // subclass's init) is readable-only, unconditionally (RS_SIDES's
        // own header: construction-time stamp, tracks the RUNTIME
        // object like Node's isReadableNodeStream/isWritableNodeStream
        // do, not any call-site's declared type).
        code.localGet(st);
        code.i32Const(FIN_SIDE_R);
        code.structSet(this.stream.stateT(), RS_SIDES);
        if (readCbExpr !== null && readThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(readCbExpr);
          code.structSet(this.stream.stateT(), RS_READ_CLOS);
          code.localGet(st);
          code.refFunc(readThunkIdx);
          code.structSet(this.stream.stateT(), RS_READ_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Readable's own reserved
        // eventNames() keys, canonical order (Assembler.READABLE_RESERVED's
        // own header).
        this.emitReservedShapeCreate(code, recv, Assembler.READABLE_RESERVED);
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      /* ── DYN-ADAPTER PHASE (1812) ─────────────────────────────────────
       * `super(options)` where `options` is checked-dynamic (a subclass
       * constructor parameter forwarded, not an inline literal) —
       * lowerStreamSuperCall's `.initDyn` twin. Args: [thisRef, dynOpts,
       * flagsLit, ...fallbackCbs] — `flags`/the cbs tail carry ONLY the
       * class's OWN declared fallback overrides (streamCtorShape's
       * `accepted` order), never the options record's own values, which
       * are runtime data read via `dyn.objGet` below. emitInitDynSlot's
       * own header has the full per-slot dispatch story. Scalars (hwm/
       * encoding/autoDestroy) measured directly against Node
       * (m-initdyn-scalars.cjs): hwm undefined/null defaults to 65536
       * (matching readable.new's own resolved sentinel), a valid
       * non-negative integer is used as-is, anything else (string/bool/
       * negative/non-integer/object) THROWS in real Node — scoped OUT
       * here (1812's own three constructions never pass an invalid
       * value) to a named runtime trap, not Node's own catchable
       * TypeError+util.inspect-rendered message, which has zero corpus
       * payoff to replicate exactly right now. encoding: undefined
       * skips; an unrecognized name ALSO throws in real Node — same
       * scope cut, same reasoning (1812 only ever passes 'utf8').
       * autoDestroy: built to the FULL measured rule despite zero
       * exercise (`!== false`, not truthiness — a literal `false` is
       * the only value that flips it) since it is cheap, reusing the
       * exact DK-check shape the err-truthiness work already needed.
       * emitClose is never read from the record at all — no claim
       * touches it, defaulted true unconditionally, matching
       * parseStreamOptions' own STATIC default. */
      case "readable.initDyn": {
        const flagsArg = e.args[2]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse("libCall:readable.initDyn:dynamic-flags", e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        // streamCtorShape("%Readable").accepted = ["read", "destroy"].
        const hasReadFallback = (flags & 1) !== 0;
        const hasDestroyFallback = (flags & 2) !== 0;
        let cbIdx = 3;
        let readFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasReadFallback) {
          readFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let destroyFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasDestroyFallback) {
          destroyFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let readFallbackThunkIdx: number | null = null;
        if (readFallbackExpr !== null) {
          if (readFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:readable.initDyn:non-func-read", e.loc);
            code.unreachable();
            return true;
          }
          readFallbackThunkIdx = this.readThunkFor(readFallbackExpr.type, e.loc);
          if (readFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(readFallbackThunkIdx);
        }
        let destroyFallbackThunkIdx: number | null = null;
        if (destroyFallbackExpr !== null) {
          if (destroyFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:readable.initDyn:non-func-destroy", e.loc);
            code.unreachable();
            return true;
          }
          destroyFallbackThunkIdx = this.destroyThunkFor(destroyFallbackExpr.type, e.loc);
          if (destroyFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyFallbackThunkIdx);
        }
        const readAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const readAdapterThunkIdx = this.readThunkFor(readAdapterT, e.loc);
        if (readAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(readAdapterThunkIdx);
        const readAdapter = this.dynFnAdapter(readAdapterT, e.loc);
        if (readAdapter === null) {
          code.unreachable();
          return true;
        }
        const destroyAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const destroyAdapterThunkIdx = this.destroyThunkFor(destroyAdapterT, e.loc);
        if (destroyAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(destroyAdapterThunkIdx);
        const destroyAdapter = this.dynFnAdapter(destroyAdapterT, e.loc);
        if (destroyAdapter === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        const dynRefT = this.dyn.dynRef();
        const dynOpts = this.acquireScratch(dynRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(dynOpts);
        const hasOpts = this.acquireScratch(I32);
        code.localGet(dynOpts);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        code.localSet(hasOpts);
        this.emitInitDynScalars(code, recv, st, hasOpts, dynOpts, RS_HWM, FIN_SIDE_R);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "read", readFallbackExpr, RS_READ_CLOS, RS_READ_THUNK, readAdapterThunkIdx, readAdapter.fn, readAdapter.env, readFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "destroy", destroyFallbackExpr, RS_DESTROY_CLOS, RS_DESTROY_THUNK, destroyAdapterThunkIdx, destroyAdapter.fn, destroyAdapter.env, destroyFallbackThunkIdx);
        this.releaseScratch(I32, hasOpts);
        this.releaseScratch(dynRefT, dynOpts);
        this.emitReservedShapeCreate(code, recv, Assembler.READABLE_RESERVED);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true; // void
      }
      /* ── STAGE C ────────────────────────────────────────────────────── */
      case "writable.new":
      case "writable.init": {
        const isInit = e.fn === "writable.init";
        const base = isInit ? 1 : 0;
        const flagsArg = e.args[base + 3]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        // streamCtorShape("%Writable").accepted = ["write", "final", "destroy"].
        const hasWrite = (flags & 1) !== 0;
        const hasFinal = (flags & 2) !== 0;
        const hasDestroy = (flags & 4) !== 0;
        // Construct-WITHOUT-write (2313's underscore-assign shape,
        // readable.new's `no-read` precedent exactly): `stream.setWrite`
        // binds it later, always BEFORE any claimed program's first real
        // `write()` call — `doWriteCore`'s `callRef` against a still-null
        // WS_WRITE_THUNK would trap otherwise, unexercised by any claim.
        let cbIdx = base + 4;
        let writeCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let writeThunkIdx: number | null = null;
        if (hasWrite) {
          writeCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (writeCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-write`, e.loc);
            code.unreachable();
            return true;
          }
          writeThunkIdx = this.writeThunkFor(writeCbExpr.type, e.loc);
          if (writeThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(writeThunkIdx);
        }
        let finalCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let finalThunkIdx: number | null = null;
        if (hasFinal) {
          finalCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (finalCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-final`, e.loc);
            code.unreachable();
            return true;
          }
          finalThunkIdx = this.finalThunkFor(finalCbExpr.type, e.loc);
          if (finalThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(finalThunkIdx);
        }
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo("%Writable", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Writable", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        code.localGet(st);
        // hwm: the readable.new/init precedent exactly, WS_HWM's own slot.
        const hwmLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmLocal);
        code.localGet(hwmLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmLocal);
        this.close();
        this.releaseScratch(F64, hwmLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 1]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // STAGE D: RS_SIDES — a %Writable-rooted construction (new OR a
        // subclass's init) is writable-only, unconditionally (readable.
        // new/init's own RS_SIDES stamp, mirror-imaged).
        code.localGet(st);
        code.i32Const(FIN_SIDE_W);
        code.structSet(this.stream.stateT(), RS_SIDES);
        if (writeCbExpr !== null && writeThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(writeCbExpr);
          code.structSet(this.stream.stateT(), WS_WRITE_CLOS);
          code.localGet(st);
          code.refFunc(writeThunkIdx);
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        }
        if (finalCbExpr !== null && finalThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(finalCbExpr);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(finalThunkIdx);
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Writable's own reserved
        // eventNames() keys, canonical order (Assembler.WRITABLE_RESERVED's
        // own header).
        this.emitReservedShapeCreate(code, recv, Assembler.WRITABLE_RESERVED);
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      /* ── DYN-ADAPTER PHASE (1812) ─────────────────────────────────────
       * `writable.initDyn` — readable.initDyn's own header has the full
       * mechanism story (emitInitDynSlot's per-slot dispatch,
       * emitInitDynScalars' measured scalar rules). Three slots this
       * time (streamCtorShape("%Writable").accepted = ["write", "final",
       * "destroy"]) instead of two; `destroyAdapterT` is the SAME
       * `funcOf([DYN, DYN], VOID)` shape readable.initDyn already
       * builds — destroy's own tuple arity does not vary by class, so
       * this is a guaranteed cache hit against that SAME thunk, not a
       * second build. */
      case "writable.initDyn": {
        const flagsArg = e.args[2]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse("libCall:writable.initDyn:dynamic-flags", e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasWriteFallback = (flags & 1) !== 0;
        const hasFinalFallback = (flags & 2) !== 0;
        const hasDestroyFallback = (flags & 4) !== 0;
        let cbIdx = 3;
        let writeFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasWriteFallback) {
          writeFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let finalFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasFinalFallback) {
          finalFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let destroyFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasDestroyFallback) {
          destroyFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let writeFallbackThunkIdx: number | null = null;
        if (writeFallbackExpr !== null) {
          if (writeFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-write", e.loc);
            code.unreachable();
            return true;
          }
          writeFallbackThunkIdx = this.writeThunkFor(writeFallbackExpr.type, e.loc);
          if (writeFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(writeFallbackThunkIdx);
        }
        let finalFallbackThunkIdx: number | null = null;
        if (finalFallbackExpr !== null) {
          if (finalFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-final", e.loc);
            code.unreachable();
            return true;
          }
          finalFallbackThunkIdx = this.finalThunkFor(finalFallbackExpr.type, e.loc);
          if (finalFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(finalFallbackThunkIdx);
        }
        let destroyFallbackThunkIdx: number | null = null;
        if (destroyFallbackExpr !== null) {
          if (destroyFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-destroy", e.loc);
            code.unreachable();
            return true;
          }
          destroyFallbackThunkIdx = this.destroyThunkFor(destroyFallbackExpr.type, e.loc);
          if (destroyFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyFallbackThunkIdx);
        }
        const writeAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN, DYN], ret: VOID };
        const writeAdapterThunkIdx = this.writeThunkFor(writeAdapterT, e.loc);
        if (writeAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(writeAdapterThunkIdx);
        const writeAdapter = this.dynFnAdapter(writeAdapterT, e.loc);
        if (writeAdapter === null) {
          code.unreachable();
          return true;
        }
        const finalAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const finalAdapterThunkIdx = this.finalThunkFor(finalAdapterT, e.loc);
        if (finalAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(finalAdapterThunkIdx);
        const finalAdapter = this.dynFnAdapter(finalAdapterT, e.loc);
        if (finalAdapter === null) {
          code.unreachable();
          return true;
        }
        const destroyAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const destroyAdapterThunkIdx = this.destroyThunkFor(destroyAdapterT, e.loc);
        if (destroyAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(destroyAdapterThunkIdx);
        const destroyAdapter = this.dynFnAdapter(destroyAdapterT, e.loc);
        if (destroyAdapter === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        const dynRefT = this.dyn.dynRef();
        const dynOpts = this.acquireScratch(dynRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(dynOpts);
        const hasOpts = this.acquireScratch(I32);
        code.localGet(dynOpts);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        code.localSet(hasOpts);
        this.emitInitDynScalars(code, recv, st, hasOpts, dynOpts, WS_HWM, FIN_SIDE_W);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "write", writeFallbackExpr, WS_WRITE_CLOS, WS_WRITE_THUNK, writeAdapterThunkIdx, writeAdapter.fn, writeAdapter.env, writeFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "final", finalFallbackExpr, WS_FINAL_CLOS, WS_FINAL_THUNK, finalAdapterThunkIdx, finalAdapter.fn, finalAdapter.env, finalFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "destroy", destroyFallbackExpr, RS_DESTROY_CLOS, RS_DESTROY_THUNK, destroyAdapterThunkIdx, destroyAdapter.fn, destroyAdapter.env, destroyFallbackThunkIdx);
        this.releaseScratch(I32, hasOpts);
        this.releaseScratch(dynRefT, dynOpts);
        this.emitReservedShapeCreate(code, recv, Assembler.WRITABLE_RESERVED);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true; // void
      }
      default:
        return false;
    }
  }

  /** node:stream's Duplex, Transform and PassThrough construction, a
   * segment of emitStreamLibCall. Returns false, emitting nothing, for
   * any other libCall. */
  emitStreamDuplexCtorCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "duplex.new":
      case "duplex.init": {
        // STAGE C PASS 2: the combined-sides construction — Duplex needs
        // BOTH readable-side (RS_*) and writable-side (WS_*) state
        // initialized together (readable.new/writable.new precedents,
        // fused), not the single-sided cases pass 1 built. Args
        // (streamCtorArgs's own duplexShape head): [hwmR, hwmW,
        // autoDestroy, emitClose, allowHalfOpen, readableSide,
        // writableSide, flags, ...cbs] — streamCtorShape("%Duplex").
        // accepted = ["read", "write", "final", "destroy"].
        const isInit = e.fn === "duplex.init";
        const base = isInit ? 1 : 0;
        const readableSideArg = e.args[base + 5]!;
        const writableSideArg = e.args[base + 6]!;
        // readableSide/writableSide are ALWAYS compile-time literals
        // (lower-stream.ts's own `boolean`-typed parse, never a general
        // expression — only Duplex even parses these, the frontend's own
        // "Duplex option toggles: compile-time literals only" gate).
        // `{readable: false}`/`{writable: false}` (a one-sided Duplex) is
        // real Node machinery this round never measured — refuse by name
        // rather than silently build a normal two-sided instance a
        // one-sided caller never asked for.
        if (
          readableSideArg.kind !== "boolLit" || !readableSideArg.value ||
          writableSideArg.kind !== "boolLit" || !writableSideArg.value
        ) {
          this.refuse(`libCall:${e.fn}:one-sided`, e.loc);
          code.unreachable();
          return true;
        }
        // GATE FIX (C2S-1, remedy iteration 3 — built, not refused): a
        // literal OR non-literal `allowHalfOpen: false` is fully
        // supported now — stored truthfully and wired to a real auto-end
        // mechanism (opEnd/OP_AUTO_END's own header has the full story).
        // No compile-time gate on this value at all any more.
        const allowHalfOpenArg = e.args[base + 4]!;
        const flagsArg = e.args[base + 7]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasRead = (flags & 1) !== 0;
        const hasWrite = (flags & 2) !== 0;
        const hasFinal = (flags & 4) !== 0;
        const hasDestroy = (flags & 8) !== 0;
        let cbIdx = base + 8;
        let readCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let readThunkIdx: number | null = null;
        if (hasRead) {
          readCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (readCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-read`, e.loc);
            code.unreachable();
            return true;
          }
          readThunkIdx = this.readThunkFor(readCbExpr.type, e.loc);
          if (readThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(readThunkIdx);
        }
        let writeCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let writeThunkIdx: number | null = null;
        if (hasWrite) {
          writeCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (writeCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-write`, e.loc);
            code.unreachable();
            return true;
          }
          writeThunkIdx = this.writeThunkFor(writeCbExpr.type, e.loc);
          if (writeThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(writeThunkIdx);
        }
        let finalCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let finalThunkIdx: number | null = null;
        if (hasFinal) {
          finalCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (finalCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-final`, e.loc);
            code.unreachable();
            return true;
          }
          finalThunkIdx = this.finalThunkFor(finalCbExpr.type, e.loc);
          if (finalThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(finalThunkIdx);
        }
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo("%Duplex", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Duplex", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        // RS_HWM (readable.new/init's own -1-sentinel resolution).
        code.localGet(st);
        const hwmRLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmRLocal);
        code.localGet(hwmRLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmRLocal);
        this.close();
        this.releaseScratch(F64, hwmRLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        // WS_HWM — the SAME resolution, the second hwm slot.
        code.localGet(st);
        const hwmWLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 1]!);
        code.localSet(hwmWLocal);
        code.localGet(hwmWLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmWLocal);
        this.close();
        this.releaseScratch(F64, hwmWLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 3]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // allowHalfOpen: STORED (WS_ALLOW_HALF_OPEN) so `stream.prop:
        // allowHalfOpen` answers truthfully, AND fully wired — a `false`
        // value (literal or runtime) auto-ends the writable side once the
        // readable side ends, matching Node (opEnd/OP_AUTO_END's own
        // header has the full mechanism story; GATE FIX C2S-1, remedy
        // iteration 3 — refuse/trap came out once measurement showed the
        // wiring itself was cheap, the pipe()-onend-shaped machinery this
        // pass already built and proved).
        code.localGet(st);
        this.walkExpr(allowHalfOpenArg);
        code.structSet(this.stream.stateT(), WS_ALLOW_HALF_OPEN);
        // CORRECTION (1690, both-sides autoDestroy): duplex-shaped —
        // WS_DUPLEX_SHAPED's own header.
        code.localGet(st);
        code.i32Const(1);
        code.structSet(this.stream.stateT(), WS_DUPLEX_SHAPED);
        // STAGE D: RS_SIDES — a Duplex watches BOTH sides, unconditionally
        // (the upcast probe in RS_SIDES's own header pins this exactly:
        // Node waits for both even when the call site's static type only
        // exposes one).
        code.localGet(st);
        code.i32Const(FIN_SIDE_RW);
        code.structSet(this.stream.stateT(), RS_SIDES);
        if (readCbExpr !== null && readThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(readCbExpr);
          code.structSet(this.stream.stateT(), RS_READ_CLOS);
          code.localGet(st);
          code.refFunc(readThunkIdx);
          code.structSet(this.stream.stateT(), RS_READ_THUNK);
        }
        if (writeCbExpr !== null && writeThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(writeCbExpr);
          code.structSet(this.stream.stateT(), WS_WRITE_CLOS);
          code.localGet(st);
          code.refFunc(writeThunkIdx);
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        }
        if (finalCbExpr !== null && finalThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(finalCbExpr);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(finalThunkIdx);
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Duplex's own reserved
        // eventNames() keys — the union, writable trio before readable
        // trio (Assembler.DUPLEX_RESERVED's own header; UNMEASURED for
        // Transform/PassThrough, named there and deferred).
        this.emitReservedShapeCreate(code, recv, Assembler.DUPLEX_RESERVED);
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "transform.new":
      case "transform.init":
      case "passthrough.new":
      case "passthrough.init": {
        // STAGE C PASS 2, Transform: duplex.new's own combined-sides
        // construction, fused with the write-bridge-to-_transform and
        // final-bridge-to-_flush (this file's design paragraph — measured
        // against Node directly, p3a-p3k). Args (streamCtorArgs's own
        // duplexShape head, unchanged): [hwmR, hwmW, autoDestroy,
        // emitClose, allowHalfOpen, readableSide, writableSide, flags,
        // ...cbs] — readableSide/writableSide are ALWAYS true for these
        // two classes (only Duplex's own options ever set them false;
        // parseStreamOptions's default), so unlike duplex.new this never
        // reads or validates them. streamCtorShape("%Transform"/
        // "%PassThrough").accepted = ["transform", "flush", "destroy"].
        const isInit = e.fn === "transform.init" || e.fn === "passthrough.init";
        const isPassThrough = e.fn.startsWith("passthrough");
        const clsName = isPassThrough ? "%PassThrough" : "%Transform";
        const base = isInit ? 1 : 0;
        // GATE FIX (C2S-1, remedy iteration 3): duplex.new's own header —
        // fully supported, no compile-time gate.
        const allowHalfOpenArg = e.args[base + 4]!;
        const flagsArg = e.args[base + 7]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasTransform = (flags & 1) !== 0;
        const hasFlush = (flags & 2) !== 0;
        const hasDestroy = (flags & 4) !== 0;
        // A bare `%Transform` with NEITHER an override NOR an option
        // callback has no `_transform` at all — Node's real one THROWS
        // ERR_METHOD_NOT_IMPLEMENTED lazily, on the first write (machinery
        // this tier does not have); refuse loudly at compile time instead
        // of an unverified silent path (BUILD RULING: the standard
        // conservative treatment — "constructs but never writes" is a
        // corner no claim occupies, named in the report). `%PassThrough`
        // is DIFFERENT: Node's own class always has a working identity
        // `_transform` (checked against @types/node's structural shape
        // and measured, p3d/p3e), so it never needs this refusal.
        if (!hasTransform && !isPassThrough) {
          this.refuse(`libCall:transform.new:missing-transform`, e.loc);
          code.unreachable();
          return true;
        }
        let cbIdx = base + 8;
        let transformCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let transformThunkIdx: number | null = null;
        if (hasTransform) {
          transformCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (transformCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-transform`, e.loc);
            code.unreachable();
            return true;
          }
          transformThunkIdx = this.writeThunkFor(transformCbExpr.type, e.loc, "transform");
          if (transformThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(transformThunkIdx);
        }
        let flushCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let flushThunkIdx: number | null = null;
        if (hasFlush) {
          flushCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (flushCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-flush`, e.loc);
            code.unreachable();
            return true;
          }
          flushThunkIdx = this.finalThunkFor(flushCbExpr.type, e.loc, "flush");
          if (flushThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(flushThunkIdx);
        }
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo(clsName, e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, clsName, info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        // RS_SYNC: Node's real Transform constructor (fetched directly,
        // v24.18.1's lib/internal/streams/transform.js) explicitly clears
        // this EARLY — "We have implemented the _read method, and done
        // the other things that Readable wants before the first _read
        // call, so unset the sync guard flag" (`this._readableState.sync
        // = false`) — RIGHT after `Duplex.call(this, options)`, well
        // before any real `_read()` ever runs. A plain Readable/Duplex
        // only clears RS_SYNC inside its OWN first `callRead()` (this
        // file's existing behavior, unchanged there) — Transform/
        // PassThrough is the one class that does it at CONSTRUCTION,
        // enabling pushCore's direct-emit fast path (RS_SYNC's own gate)
        // on the very FIRST push from the very first write, not just
        // subsequent ones. Found by execution (p3a/p3e/p3f/p3g all
        // showed 'data' deferred past its correct synchronous position
        // until this landed), not anticipated by the design paragraph.
        code.localGet(st);
        code.i32Const(0);
        code.structSet(this.stream.stateT(), RS_SYNC);
        // RS_HWM (readable.new/init's own -1-sentinel resolution).
        code.localGet(st);
        const hwmRLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmRLocal);
        code.localGet(hwmRLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmRLocal);
        this.close();
        this.releaseScratch(F64, hwmRLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        // WS_HWM — the SAME resolution, the second hwm slot.
        code.localGet(st);
        const hwmWLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 1]!);
        code.localSet(hwmWLocal);
        code.localGet(hwmWLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmWLocal);
        this.close();
        this.releaseScratch(F64, hwmWLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 3]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // allowHalfOpen: STORED (duplex.new's own header — ruling C),
        // fully supported and wired (opEnd/OP_AUTO_END).
        code.localGet(st);
        this.walkExpr(allowHalfOpenArg);
        code.structSet(this.stream.stateT(), WS_ALLOW_HALF_OPEN);
        // CORRECTION (1690, both-sides autoDestroy): duplex-shaped —
        // WS_DUPLEX_SHAPED's own header (stream.ts).
        code.localGet(st);
        code.i32Const(1);
        code.structSet(this.stream.stateT(), WS_DUPLEX_SHAPED);
        // STAGE D: RS_SIDES — Transform/PassThrough are duplex-shaped too
        // (duplex.new/init's own RS_SIDES stamp, same reasoning).
        code.localGet(st);
        code.i32Const(FIN_SIDE_RW);
        code.structSet(this.stream.stateT(), RS_SIDES);
        // WS_WRITE_CLOS/THUNK: the write-bridge-to-_transform. hasTransform
        // ⇒ the user's own override/option (writeThunkFor's "transform"
        // kind, doneClosFor's new 2-param arm). !hasTransform ⇒ only
        // reachable for PassThrough (the refusal above already excluded
        // bare Transform) — the canned identity bridge; WS_WRITE_CLOS is
        // left at stateEnsure's own default null (identityTransformThunk's
        // own body never reads its CLOS param at all, so there is nothing
        // for it to point at).
        if (transformCbExpr !== null && transformThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(transformCbExpr);
          code.structSet(this.stream.stateT(), WS_WRITE_CLOS);
          code.localGet(st);
          code.refFunc(transformThunkIdx);
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        } else {
          this.mb.declareFuncRef(this.stream.identityTransformThunk());
          code.localGet(st);
          code.refFunc(this.stream.identityTransformThunk());
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        }
        // WS_FINAL_CLOS/THUNK: the final-bridge-to-_flush — ALWAYS
        // populated (unlike a plain Writable/Duplex's optional `_final`):
        // Node's own internal `_final` (`final` in transform.js) always
        // runs the push(null)-then-finish sequence, with or without a
        // user `_flush` (p3e's own pin). hasFlush ⇒ the user's bridge
        // (finalThunkFor's "flush" kind); !hasFlush ⇒ the canned identity
        // bridge (flushDoneCore with null data — pushes nothing extra,
        // still ends the readable side and finishes).
        //
        // CORRECTION (A), root-caused via instrumentation: WS_FINAL_CLOS
        // must be NON-NULL here too, unlike the write side — maybeFinishCore
        // (this file's OWN shared dispatch, unchanged, used by every
        // Writable/Duplex/Transform/PassThrough) branches on WS_FINAL_CLOS
        // being null to decide "is there a _final AT ALL", calling
        // finalDoneCore(root,null) DIRECTLY and skipping WS_FINAL_THUNK
        // entirely when it's null (the correct, EXISTING behavior for a
        // plain Writable/Duplex with no user _final at all). Leaving it
        // null here (matching the write side's own "CLOS unused" pattern,
        // which has NO such fast-path check — doWriteCore always calls
        // through WS_WRITE_THUNK unconditionally) silently routed EVERY
        // Transform/PassThrough's own end() around identityFlushThunk/
        // flushDoneCore/pushNullCore entirely — 'prefinish'/'finish' still
        // fired (finalDoneCore ran either way), but the readable side's
        // 'end' never did (p3o/p3t/p3u/p3w's own shared symptom — none of
        // them ever reached pushNullCore's synchronous branch, confirmed
        // by instrumentation, not the RS_SYNC-consumed-flag hypothesis).
        // `recv` (the instance itself) is a harmless non-null placeholder
        // — identityFlushThunk's own body never reads its CLOS param.
        if (flushCbExpr !== null && flushThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(flushCbExpr);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(flushThunkIdx);
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        } else {
          this.mb.declareFuncRef(this.stream.identityFlushThunk());
          code.localGet(st);
          code.localGet(recv);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(this.stream.identityFlushThunk());
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Transform/PassThrough's
        // own reserved eventNames() keys — MEASURED (not assumed) against
        // Node directly (p3i, the reverse-registration technique): IDENTICAL
        // order to Duplex's, close/error/prefinish/finish/drain/data/end/
        // readable.
        this.emitReservedShapeCreate(code, recv, Assembler.DUPLEX_RESERVED);
        // BUILD RULING: the genuine no-op 'prefinish' listener Node's own
        // construction registers (internal/streams/transform.js's own
        // backward-compat shim — stream.ts's `prefinishShimThunk` header
        // has the full story, PROVABLY dead code in this tier, built
        // anyway so eventNames()/listenerCount/removeAllListeners('prefinish')
        // all agree with Node for free). Registered AFTER the reserved-
        // shape creation so it lands in the pre-created bucket at its
        // reserved rank, not a fresh one.
        this.mb.declareFuncRef(this.stream.prefinishShimThunk());
        code.localGet(recv);
        this.pushStrLitInto(code, "prefinish");
        code.refNull(EQ_HEAP);
        code.refFunc(this.stream.prefinishShimThunk());
        code.refNull(EQ_HEAP);
        code.i32Const(0); // once
        code.i32Const(0); // prepend
        code.call(this.events.entryAppend());
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      default:
        return false;
    }
  }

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
  static readonly MT_FRAME_SHAPE_ID = "%frame.mtResume";

  /** The user's zero-arg, void-returning closure type — the ONE shape
   * `adaptZeroArgTimerCallback` (lower-calls.ts) ever hands `timers.
   * queueMicrotask`, and the ONE shape `timers.queueMicrotaskDyn`'s own
   * FUNC-kind unwrap produces too (dyn.ts's own closure-unwrap idiom
   * for a boxed function value never carries parameters). */
  static readonly MT_CLOS_TYPE: IrType & { kind: "func" } = { kind: "func", params: [], ret: VOID };

  /** `mtFrame`'s own `RecordInfo` — registered lazily (this shape is
   * synthesized entirely by this backend; nothing in the frontend's own
   * IR ever mentions it, so `mod.records`' own startup registration
   * loop never sees it — the SAME reason `this.recordShapes` is a plain
   * mutable `Map`, not a frozen snapshot: a late `.set()` here, BEFORE
   * the shape is ever looked up, is exactly as valid as an early one). */
  mtFrameInfoCache: RecordInfo | null = null;
  mtFrameInfo(): RecordInfo {
    if (this.mtFrameInfoCache !== null) return this.mtFrameInfoCache;
    const id = Assembler.MT_FRAME_SHAPE_ID;
    if (!this.recordShapes.has(id)) {
      this.recordShapes.set(id, { id, fields: [{ name: "clos", type: Assembler.MT_CLOS_TYPE }] });
    }
    const info = this.recordInfo(id, undefined, false);
    if (info === null) throw new Error("wasm emitter bug: mtFrame's own synthesized shape failed to resolve");
    this.mtFrameInfoCache = info;
    return info;
  }

  mtResumeFunc: number | null = null;

  /** `%w.async.mtResume(self, frame)` — `resumeClosPair()`'s own
   * signature exactly (drain()'s own call convention, promises.ts:571-
   * 581: `self` is the closure's own env, arg0; `frame` the parked
   * frame). Zero captures: `self` is never read. Frame-casts, unwraps
   * `clos`, calls it; a throw is drain's OWN invariant violation
   * ("a resume never returns with the exception cell set") answered
   * exactly like S007/S010's own uncaught report — a queued
   * microtask's throw IS genuinely Node's uncaughtException, not an
   * internal refusal, so this reuses `reportUncaughtHelper` directly
   * (NOT `emitPendingCheck`/`emitUnwind` — the SAME "own Code buffer,
   * own local numbering" hazard url.ts's own `throwTypeError` dep
   * comment documents: `reportUncaughtHelper` has no `this.fn`
   * dependency at all, safe to call from here; `emitUnwind` does). */
  mtResumeHelper(): number {
    if (this.mtResumeFunc !== null) return this.mtResumeFunc;
    const resumePair = this.resumeClosPair();
    const frameInfo = this.mtFrameInfo();
    const userPair = this.closSigFor(Assembler.MT_CLOS_TYPE, undefined);
    if (userPair === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no closure representation");
    // `resumePair.fn`'s OWN type index — NOT a fresh `funcType([selfRef,
    // frameRef], [])`: `closPairFor` builds `clos`/`fn` as a mutually-
    // recursive pair via `recGroup2`, a DIFFERENT interning table than
    // `funcType`'s own, so a structurally-identical-looking fresh type
    // is NOT the same type-section entry `struct.new`'s field-0 check
    // (a NOMINAL match, not structural) actually needs.
    const idx = this.mb.declareFunc(resumePair.fn, "%w.async.mtResume");
    this.mtResumeFunc = idx;
    const c = new Code();
    // arg0 ("self", the resume closure's own env) is never read — the
    // resume closure has zero captures, so its own env carries nothing
    // this function needs (unlike doneClos:*'s SELF at ~3747, which IS
    // read to unwrap real captured state). No local constant for it
    // (F-2: this file's lint config has no unused-var ignore pattern —
    // `_SELF` still flags — so slot 0 is just a comment, not a name).
    const FRAME = 1;
    const USERCLOS = 2;
    const userClosRef: ValType = { kind: "ref", nullable: true, typeIndex: userPair.clos };
    c.localGet(FRAME);
    c.refCast(frameInfo.struct);
    const closField = frameInfo.fieldIndex.get("clos");
    if (closField === undefined) throw new Error("wasm emitter bug: mtFrame has no 'clos' field");
    c.structGet(frameInfo.struct, closField);
    c.localSet(USERCLOS);
    c.localGet(USERCLOS); // arg0: the user closure itself
    c.localGet(USERCLOS);
    c.structGet(userPair.clos, 0);
    c.callRef(userPair.fn);
    // drain's invariant: never return with the cell set. Print + trap
    // (S007's own reporter) instead of the normal catchable unwind. NOT
    // `this.openIf()`/`this.close()` (the SAME "own Code buffer" hazard
    // url.ts's own throwTypeError dep comment documents — those helpers
    // emit into `this.fn.code`, whatever function is "current" at
    // module-build time, never this hand-built function's own `c`):
    // plain, direct calls on `c` instead.
    c.globalGet(this.exc().kindG);
    c.ifVoid();
    c.call(this.reportUncaughtHelper());
    c.end();
    this.mb.setBody(idx, [userClosRef], c.bytes());
    return idx;
  }

  /** `%w.async.mtEnqueue(clos: <the user's zero-arg closure>) -> void`
   * — wraps `clos` in a fresh `mtFrame`, mints the ONE shared resume
   * closure (zero-capture, so a fresh `struct.new` per call is as cheap
   * as an interned global would be — no captures to distinguish one
   * call site's resume from another's), and calls `%w.async.hop`
   * (promises.ts) exactly like the bare `await <non-thenable>` turn
   * already does. */
  mtEnqueueFunc: number | null = null;
  mtEnqueueHelper(): number {
    if (this.mtEnqueueFunc !== null) return this.mtEnqueueFunc;
    const userPair = this.closSigFor(Assembler.MT_CLOS_TYPE, undefined);
    if (userPair === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no closure representation");
    const userClosRef: ValType = { kind: "ref", nullable: true, typeIndex: userPair.clos };
    const resumePair = this.resumeClosPair();
    const frameInfo = this.mtFrameInfo();
    const idx = this.mb.declareFunc(this.mb.funcType([userClosRef], []), "%w.async.mtEnqueue");
    this.mtEnqueueFunc = idx;
    const c = new Code();
    const CLOS = 0;
    const resumeIdx = this.mtResumeHelper();
    this.mb.declareFuncRef(resumeIdx); // a ref.func target must be pre-declared (the "closure" IR case's own precedent)
    c.refFunc(resumeIdx);
    c.structNew(resumePair.clos);
    c.localGet(CLOS);
    c.structNew(frameInfo.struct);
    c.call(this.proms.hop());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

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
  mtEnqueueDynHelper(): number {
    if (this.mtEnqueueDynFunc !== null) return this.mtEnqueueDynFunc;
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], []), "%w.async.mtEnqueueDyn");
    this.mtEnqueueDynFunc = idx;
    const c = new Code();
    const V = 0;
    c.localGet(V);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Ne();
    c.ifVoid();
    this.emitSetCellError(
      c,
      "%TypeError",
      "TypeError",
      (cc) => {
        this.pushStrLitInto(cc, 'The "callback" argument must be of type function. Received ');
        cc.localGet(V);
        cc.call(this.dyn.specificType());
        cc.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    c.return_();
    c.end();
    const check = this.dynCheckHelper(Assembler.MT_CLOS_TYPE, undefined);
    if (check === null) throw new Error("wasm emitter bug: mtFrame's own clos field type has no dynCheck representation");
    c.localGet(V);
    c.refNull(this.dyn.pathT());
    c.call(check);
    c.call(this.mtEnqueueHelper());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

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
